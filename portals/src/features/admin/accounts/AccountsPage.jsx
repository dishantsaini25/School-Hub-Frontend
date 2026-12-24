import { useCallback, useEffect, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { Button, DataTable, Modal, Pagination, Select } from '../../../shared/components/ui/index.js'
import AccountForm from './AccountForm.jsx'
import { accountScopes, listAccounts, readAccount } from './api.js'

const scopeOptions = Object.entries(accountScopes).map(([value, { label }]) => ({ value, label }))
const columns = [
  { key: 'name', header: 'Name', rowHeader: true },
  { key: 'email', header: 'Email' },
  { key: 'role', header: 'Role' },
  { key: 'code', header: 'Code', render: ({ code }) => code ?? '—' },
]
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const cancellationCodes = ['CANCELLED', 'STALE_SESSION', 'DISPLACED']

function useAccountRead(load) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller

    async function run() {
      await Promise.resolve()
      if (signal.aborted) return
      try {
        const data = await load(signal)
        if (!signal.aborted) setResult({ load, attempt, data })
      } catch (error) {
        if (!signal.aborted && !cancellationCodes.includes(error?.code)) setResult({ load, attempt, error })
      }
    }

    void run()
    return () => controller.abort()
  }, [load, attempt])

  const isCurrent = result?.load === load && result.attempt === attempt
  return {
    data: isCurrent ? result.data : undefined,
    error: isCurrent ? result.error : undefined,
    retry: () => setAttempt((value) => value + 1),
  }
}

function DetailsDialog({ mode, scope, id, page, limit, onClose, unresolved, onUncertain }) {
  const load = useCallback((signal) => readAccount(scope, id, signal), [scope, id])
  const { data, error, retry } = useAccountRead(load)
  const dismiss = () => onClose(false)
  if (mode === 'edit' && data) {
    return <AccountForm mode={mode} scope={scope} account={data} page={page} limit={limit} onClose={onClose}
      unresolved={unresolved} onUncertain={onUncertain} />
  }

  return (
    <Modal open title={mode === 'edit' ? 'Edit account' : 'Account details'} onClose={dismiss}>
      {error ? (
        <ErrorState title={error.status === 404 ? 'Account unavailable' : 'Unable to load account'}
          message={error.message} onRetry={retry} />
      ) : data ? (
        <dl className="grid gap-3 [overflow-wrap:anywhere] sm:grid-cols-2">
          {[
            ['Name', data.name], ['Email', data.email], ['Role', data.role], ['Code', data.code],
            ['Phone', data.phone], ['Created', date.format(new Date(data.createdAt))],
            ['Updated', date.format(new Date(data.updatedAt))],
          ].map(([label, value]) => (
            <div key={label}><dt className="text-sm text-accessible-muted">{label}</dt><dd>{value ?? '—'}</dd></div>
          ))}
        </dl>
      ) : <LoadingState label="Loading account details…" />}
    </Modal>
  )
}

function AccountsContent() {
  const [scope, setScope] = useState('users')
  const [query, setQuery] = useState({ page: 1, limit: 25 })
  const [dialog, setDialog] = useState(null)
  const [unresolved, setUnresolved] = useState([])
  const opener = useRef(null)
  const addButton = useRef(null)
  const { page, limit } = query
  const load = useCallback(async (signal) => {
    const result = await listAccounts(scope, { page, limit, signal })
    const lastPage = Math.max(1, result.pagination.totalPages)
    return page > lastPage ? listAccounts(scope, { page: lastPage, limit, signal }) : result
  }, [scope, page, limit])
  const { data, error, retry } = useAccountRead(load)
  const currentPage = data?.pagination.page ?? page

  useEffect(() => {
    if (dialog || !opener.current) return
    const target = opener.current.isConnected ? opener.current : addButton.current
    opener.current = null
    target?.focus()
  }, [dialog])

  function open(event, selection) {
    opener.current = event.currentTarget
    setDialog(selection)
  }

  function close(refresh) {
    setDialog(null)
    if (refresh) {
      if (currentPage !== page) setQuery({ page: currentPage, limit })
      else retry()
    }
  }

  function remember(operation) {
    setUnresolved((current) => [...current, operation])
  }

  return (
    <section className="min-w-0 max-w-6xl space-y-6">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold">Accounts</h1>
        <p className="text-accessible-muted">Manage active administrator, student, teacher, and parent accounts.</p>
        {unresolved.length > 0 && (
          <p role="status">Some account changes remain unconfirmed. You can check the previous outcome when you reopen a matching form.</p>
        )}
      </header>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <Select label="Account collection" options={scopeOptions} value={scope} onChange={(event) => {
          setDialog(null)
          setScope(event.target.value)
          setQuery({ page: 1, limit })
        }} />
        <Button ref={addButton} onClick={(event) => open(event, { mode: 'create' })}>Add account</Button>
      </div>
      {error ? <ErrorState title="Unable to load accounts" message={error.message} onRetry={retry} /> : (
        <DataTable caption="Active accounts" columns={columns} getRowId={(row) => row._id}
          rows={data?.rows ?? []} loading={!data} emptyTitle="No active accounts"
          renderActions={(account) => (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" aria-label={'View details for ' + account.name}
                onClick={(event) => open(event, { mode: 'details', account })}>View details</Button>
              <Button variant="outline" size="sm" aria-label={'Edit ' + account.name}
                onClick={(event) => open(event, { mode: 'edit', account })}>Edit</Button>
              <Button variant="outline" size="sm" aria-label={'Archive ' + account.name}
                onClick={(event) => open(event, { mode: 'archive', account })}>Archive</Button>
            </div>
          )} />
      )}
      {data && (
        <Pagination pagination={{ ...data.pagination, totalPages: Math.min(10000, data.pagination.totalPages) }}
          label="Account pages" pageSizes={[10, 25, 50, 100]}
          onPageChange={(nextPage) => {
            setQuery({ page: nextPage, limit })
            if (nextPage === page) retry()
          }}
          onPageSizeChange={(nextLimit) => setQuery({ page: 1, limit: nextLimit })} />
      )}
      {dialog && (dialog.mode === 'details' || dialog.mode === 'edit' ? (
        <DetailsDialog mode={dialog.mode} scope={scope} id={dialog.account._id}
          page={currentPage} limit={limit} onClose={close} unresolved={unresolved} onUncertain={remember} />
      ) : (
        <AccountForm mode={dialog.mode} scope={scope} account={dialog.account}
          page={currentPage} limit={limit} onClose={close} unresolved={unresolved} onUncertain={remember} />
      ))}
    </section>
  )
}

export default function AccountsPage() {
  const id = useSelector((state) => state.auth.user.id)
  return <AccountsContent key={id} />
}
