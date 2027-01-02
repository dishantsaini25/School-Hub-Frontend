import { Archive, ArchiveRestore, Eye, KeyRound, Pencil } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { Button, DataTable, Input, Modal, Pagination, RoutePills, RowActions, Select } from '../../../shared/components/ui/index.js'
import AccountForm, { AccountInvitationForm } from './AccountForm.jsx'
import { accountRoles, accountScopes, accountSearchLimit, invitationsEnabled, listAccounts, readAccount } from './api.js'

const accountLinks = [
  { to: '/admin/users', label: 'Accounts' },
  { to: '/admin/parent-links', label: 'Parent links' },
  { to: '/admin/audit-logs', label: 'Audit logs' },
]
const scopeOptions = Object.entries(accountScopes).map(([value, { label }]) => ({ value, label }))
const statusOptions = [
  { value: 'active', label: 'Active' },
  { value: 'archived', label: 'Archived' },
  { value: 'all', label: 'All' },
]
const roleOptions = accountRoles.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }))
const sortOptions = [
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'nameAsc', label: 'Name A–Z' },
  { value: 'nameDesc', label: 'Name Z–A' },
]
const columns = [
  { key: 'name', header: 'Name', rowHeader: true },
  { key: 'email', header: 'Email' },
  { key: 'role', header: 'Role' },
  { key: 'code', header: 'Code', render: ({ code }) => code ?? '—' },
  { key: 'archived', header: 'Status', render: ({ archived, activationState }) =>
    archived ? 'Archived' : activationState === 'pending' ? 'Pending activation' : 'Active' },
]
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const cancellationCodes = ['CANCELLED', 'STALE_SESSION', 'DISPLACED']

function useAccountRead(load) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)

  useEffect(() => {
    if (!load) return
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

function DetailsDialog({ mode, scope, account, onClose, unresolved, onUncertain }) {
  const { _id, role, archived } = account
  const status = archived ? 'archived' : 'active'
  const load = useCallback((signal) => readAccount(scope, _id, signal, { status, role }), [scope, _id, status, role])
  const { data, error, retry } = useAccountRead(load)
  const dismiss = () => onClose(false)
  if (mode === 'edit' && data) {
    return <AccountForm mode={mode} scope={scope} account={data} onClose={onClose}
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
            ['Status', data.archived ? 'Archived' : 'Active'],
            ...(data.archived ? [['Archive reason', data.archiveReason]] : []),
          ].map(([label, value]) => (
            <div key={label}><dt className="text-sm text-accessible-muted">{label}</dt><dd>{value ?? '—'}</dd></div>
          ))}
        </dl>
      ) : <LoadingState label="Loading account details…" />}
    </Modal>
  )
}

function AccountsContent({ adminId }) {
  const [scope, setScope] = useState('users')
  const [query, setQuery] = useState({ page: 1, limit: 25, status: 'active', sort: 'newest', role: '', q: '' })
  const [searchInput, setSearchInput] = useState('')
  const [dialog, setDialog] = useState(null)
  const [message, setMessage] = useState('')
  const [unresolved, setUnresolved] = useState([])
  const opener = useRef(null)
  const addButton = useRef(null)
  const { page, status } = query
  const search = searchInput.trim()
  const searchInvalid = search.length > accountSearchLimit
  const searchPending = search !== query.q

  useEffect(() => {
    if (searchInvalid || !searchPending) return
    const timer = globalThis.setTimeout(() => {
      setQuery((current) => ({ ...current, page: 1, q: search }))
    }, 300)
    return () => globalThis.clearTimeout(timer)
  }, [search, searchInvalid, searchPending])

  const load = useCallback(async (signal) => {
    const options = { ...query, role: scope === 'users' ? query.role || undefined : undefined, signal }
    const result = await listAccounts(scope, options)
    const lastPage = Math.max(1, result.pagination.totalPages)
    return query.page > lastPage && !signal.aborted ? listAccounts(scope, { ...options, page: lastPage }) : result
  }, [scope, query])
  const { data, error, retry } = useAccountRead(searchPending || searchInvalid ? null : load)
  const currentPage = data?.pagination.page ?? page
  const caption = status === 'active' ? 'Active accounts' : status === 'archived' ? 'Archived accounts' : 'All accounts'

  useEffect(() => {
    if (dialog || !opener.current) return
    const target = opener.current.isConnected ? opener.current : addButton.current
    opener.current = null
    target?.focus()
  }, [dialog])

  function open(trigger, selection) {
    opener.current = trigger
    setDialog(selection)
    setMessage('')
  }

  function close(refresh, confirmation = '') {
    setDialog(null)
    setMessage(confirmation)
    if (refresh) {
      if (currentPage !== page) setQuery((current) => ({ ...current, page: currentPage }))
      else retry()
    }
  }

  function remember(operation) {
    setUnresolved((current) => [...current, operation])
  }

  function changeFilters(changes) {
    setQuery((current) => ({ ...current, ...changes, page: 1 }))
  }

  return (
    <section className="min-w-0 max-w-7xl space-y-4">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold sm:text-3xl">Accounts</h1>
          <Button ref={addButton} onClick={(event) => open(event.currentTarget, { mode: invitationsEnabled ? 'invite' : 'create' })}>
            {invitationsEnabled ? 'Invite account' : 'Add account'}
          </Button>
        </div>
        {message && <p role="status">{message}</p>}
        {unresolved.length > 0 && (
          <p role="status">Some account changes remain unconfirmed. Review the previous outcome before making another change.</p>
        )}
      </header>
      <RoutePills label="Account management" links={accountLinks} />
      <div className="grid items-start gap-3 rounded-card border border-silver-linen bg-porcelain p-3 sm:grid-cols-2 xl:grid-cols-5">
        <Select label="Account collection" options={scopeOptions} value={scope} onChange={(event) => {
          setDialog(null)
          setScope(event.target.value)
          changeFilters({ role: '' })
        }} />
        <Input label="Search accounts" type="search" value={searchInput} autoComplete="off"
          placeholder="Name, email or code" error={searchInvalid ? 'Enter at most 180 characters.' : undefined}
          onChange={(event) => setSearchInput(event.target.value)} />
        <Select label="Account status" options={statusOptions} value={status}
          onChange={(event) => changeFilters({ status: event.target.value })} />
        {scope === 'users' && (
          <Select label="Filter by role" options={[{ value: '', label: 'All roles' }, ...roleOptions]} value={query.role}
            onChange={(event) => changeFilters({ role: event.target.value })} />
        )}
        <Select label="Sort accounts" options={sortOptions} value={query.sort}
          onChange={(event) => changeFilters({ sort: event.target.value })} />
      </div>
      {error && <ErrorState title="Unable to load accounts" message={error.message} onRetry={retry} />}
      {!error && !searchInvalid && (
        <DataTable caption={caption} columns={columns} getRowId={(row) => row._id}
          rows={data?.rows ?? []} loading={!data}
          emptyTitle={query.q || query.role || status === 'all' ? 'No matching accounts' : 'No ' + status + ' accounts'}
          renderActions={(account) => {
            const action = (mode, label, ariaLabel, icon) => ({
              label, ariaLabel, icon, destructive: mode === 'archive',
              onAction: (trigger) => open(trigger, { mode, account }),
            })
            const { name, archived, role, _id } = account
            const primary = [action('details', 'View details', 'View details for ' + name, Eye)]
            const secondary = []
            if (archived) primary.push(action('restore', 'Restore', 'Restore ' + name, ArchiveRestore))
            else {
              primary.push(action('edit', 'Edit', 'Edit ' + name, Pencil))
              if (account.activationState === 'pending') {
                primary.push(action('resend', 'Resend invitation', 'Resend invitation for ' + name, KeyRound))
              } else if (role !== 'admin') {
                primary.push(action('reset', 'Reset password', 'Reset password for ' + name, KeyRound))
              }
              if (_id !== adminId) secondary.push(action('archive', 'Archive', 'Archive ' + name, Archive))
            }
            return <RowActions subject={name} primary={primary} secondary={secondary} />
          }} />
      )}
      {data && (
        <Pagination pagination={{ ...data.pagination, totalPages: Math.min(10000, data.pagination.totalPages) }}
          label="Account pages" showPageJump pageSizes={[10, 25, 50, 100]}
          onPageChange={(nextPage) => {
            if (nextPage === page) retry()
            else setQuery((current) => ({ ...current, page: nextPage }))
          }}
          onPageSizeChange={(limit) => changeFilters({ limit })} />
      )}
      {dialog && (['invite', 'resend'].includes(dialog.mode) ? (
        <AccountInvitationForm scope={scope} account={dialog.account} onClose={close} />
      ) : dialog.mode === 'details' || dialog.mode === 'edit' ? (
        <DetailsDialog mode={dialog.mode} scope={scope} account={dialog.account}
          onClose={close} unresolved={unresolved} onUncertain={remember} />
      ) : (
        <AccountForm mode={dialog.mode} scope={scope} account={dialog.account}
          onClose={close} unresolved={unresolved} onUncertain={remember} />
      ))}
    </section>
  )
}

export default function AccountsPage() {
  const id = useSelector((state) => state.auth.user.id)
  return <AccountsContent key={id} adminId={id} />
}
