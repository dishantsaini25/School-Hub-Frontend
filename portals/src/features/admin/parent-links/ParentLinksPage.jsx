import { Archive, ArchiveRestore, Eye, Pencil } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { Button, DataTable, Input, Modal, Pagination, RoutePills, RowActions, SearchableSelect, Select } from '../../../shared/components/ui/index.js'
import {
  browseParentLinks, changeParentLink, createParentLink, linkChangePayload, linkedAccountLabel,
  matchesUnresolvedLink, parentLinkPayload, readLinkedAccounts, reconcileParentLink, searchLinkAccounts,
} from './api.js'
import { accountSearchLimit } from '../accounts/api.js'
import { isManagementId } from '../cms/api.js'

const sessionEnded = (error) => ['STALE_SESSION', 'DISPLACED'].includes(error?.code)

function useLinkRead(load) {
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
        if (!signal.aborted) setResult({ attempt, load, data })
      } catch (error) {
        if (!signal.aborted && !sessionEnded(error) && error.code !== 'CANCELLED') setResult({ attempt, load, error })
      }
    }

    void run()
    return () => controller.abort()
  }, [load, attempt])

  return {
    ...(result?.attempt === attempt && result.load === load ? result : {}),
    retry: () => setAttempt((value) => value + 1),
  }
}

function AccountPicker({ scope, label, selected, onSelect, error, disabled, filter }) {
  const [search, setSearch] = useState('')
  const q = search.trim()
  const load = useCallback(async (signal) => {
    if (q) await new Promise((resolve) => {
      const timer = globalThis.setTimeout(resolve, 250)
      signal.addEventListener('abort', () => { globalThis.clearTimeout(timer); resolve() }, { once: true })
    })
    if (signal.aborted) return []
    return searchLinkAccounts(scope, q, signal)
  }, [scope, q])
  const oversized = q.length > accountSearchLimit
  const result = useLinkRead(oversized || disabled ? null : load)
  const options = filter && !q ? [{ value: '', label: 'Any account' }, ...(result.data ?? [])] : result.data ?? []
  return <div className="min-w-0">
    <SearchableSelect label={label} value={selected?.value} selectedOption={selected}
      search={search} onSearchChange={setSearch} options={options} disabled={disabled}
      loading={!oversized && !disabled && !result.error && !result.data}
      error={oversized ? 'Enter at most 180 characters.' : result.error?.message}
      validationError={error}
      emptyMessage="No matching active accounts"
      onChange={(_, option) => {
        setSearch('')
        onSelect(option.value ? option : null)
      }} />
    {result.error && <Button variant="ghost" size="sm" onClick={result.retry}>Retry {label.toLowerCase()} search</Button>}
  </div>
}

function LinkDetails({ link, parents, students, onClose }) {
  const fields = [
    ['Parent', linkedAccountLabel(parents, link.parentId, 'parent')], ['Parent ID', link.parentId],
    ['Student', linkedAccountLabel(students, link.studentId, 'student')], ['Student ID', link.studentId],
    ['Relationship', link.relation], ['Record ID', link._id],
    ['Visibility', link.archived ? 'Archived' : 'Active'],
    ...(link.archived ? [['Archive reason', link.archiveReason]] : []),
  ]
  return <Modal open title="Relationship details" onClose={onClose}>
    <dl className="grid gap-3 [overflow-wrap:anywhere] sm:grid-cols-2">
      {fields.map(([label, value]) => <div key={label}><dt className="text-sm font-semibold">{label}</dt><dd>{value}</dd></div>)}
    </dl>
  </Modal>
}

function LinkDialog({ link, mode = 'create', parents, students, unresolved, onUncertain, onClose }) {
  const [values, setValues] = useState({ parentId: '', studentId: '', relation: link?.relation ?? '', reason: '' })
  const [selected, setSelected] = useState({})
  const [errors, setErrors] = useState({})
  const [pending, setPending] = useState(false)
  const [uncertain, setUncertain] = useState(null)
  const [findings, setFindings] = useState(() => new Map())
  const [acknowledged, setAcknowledged] = useState(false)
  const request = useRef(null)
  const firstField = useRef(null)
  const related = unresolved.filter((operation) => matchesUnresolvedLink(operation, link ?? values))
  const needsAcknowledgement = related.length > 0 && !acknowledged
  const verb = { create: 'Add', edit: 'Edit', archive: 'Archive', restore: 'Restore' }[mode]

  useEffect(() => () => request.current?.abort(), [])

  async function checkOutcome(operation, signal) {
    let message
    try {
      message = await reconcileParentLink(operation, signal)
    } catch (error) {
      if (sessionEnded(error)) return
      message = 'The active list could not be checked. The outcome remains unconfirmed.'
    }
    if (!signal.aborted) setFindings((current) => new Map(current).set(operation, message))
  }

  async function runRequest(work) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setPending(true)
    try {
      await work(controller.signal)
    } finally {
      if (!controller.signal.aborted) {
        request.current = null
        setPending(false)
      }
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (request.current || uncertain || needsAcknowledgement) return
    const { data, errors: invalid } = link ? linkChangePayload(mode, values, link) : parentLinkPayload(values,
      new Map([[selected.parentId?.value, selected.parentId]]), new Map([[selected.studentId?.value, selected.studentId]]))
    if (Object.keys(invalid).length) {
      setErrors(invalid)
      return
    }

    setErrors({})
    setAcknowledged(false)
    await runRequest(async (signal) => {
      try {
        if (link) await changeParentLink(mode, link, data, signal)
        else await createParentLink(data, signal)
        if (!signal.aborted) onClose(true)
      } catch (error) {
        if (signal.aborted || sessionEnded(error)) return
        if (error.definitive && [400, 401, 403, 404, 409, 429].includes(error.status)) {
          let message = error.message
          if (error.status === 409 && !link) message = 'This parent and student already have an active link.'
          if (error.status === 409 && mode === 'edit') message = 'This relationship has changed. Close and refresh before editing again.'
          if (error.status === 409 && mode === 'restore') message = 'This relationship or another link for the same pair is already active.'
          if (error.status === 404 && link) message = mode === 'archive'
            ? 'This relationship is no longer available. Refresh the active list.'
            : 'This relationship or one of its accounts is unavailable. Refresh the list.'
          if (error.status === 400 && !link) message = 'Check that both accounts are active and have the required roles, and review the relationship text.'
          const refresh = Boolean(link) && (error.status === 404 || (error.status === 409 && mode === 'edit'))
          setErrors({ ...error.fieldErrors, form: message, refresh })
          return
        }
        const operation = link
          ? { mode, id: link._id, parentId: link.parentId, studentId: link.studentId, relation: data.relation }
          : { mode: 'create', ...data }
        onUncertain(operation)
        setUncertain(operation)
        await checkOutcome(operation, signal)
      }
    })
  }

  function dismiss() {
    if (!request.current) onClose(Boolean(uncertain || errors.refresh))
  }

  function field(name) {
    return {
      value: values[name],
      error: errors[name] ?? errors['body.' + name],
      disabled: pending || Boolean(uncertain),
      required: true,
      onChange: (event) => {
        const value = event.target.value
        if (name === 'parentId' || name === 'studentId') setAcknowledged(false)
        setValues((current) => ({ ...current, [name]: value }))
        setErrors((current) => current.refresh ? current : {})
      },
    }
  }

  function choose(name, option) {
    setSelected((current) => ({ ...current, [name]: option }))
    field(name).onChange({ target: { value: option?.value ?? '' } })
  }

  return (
    <Modal open title={verb + ' parent link'} onClose={dismiss} initialFocusRef={firstField}
      dismissOnEscape={!pending} dismissOnBackdrop={!pending}
      description={mode === 'archive' ? 'Archiving removes the parent’s access through this relationship.'
        : mode === 'restore' ? 'Confirm restoration to give the parent access through this relationship again.' : undefined}>
      <form className="space-y-4" noValidate onSubmit={submit}>
        {link ? (
          <>
            <p className="[overflow-wrap:anywhere]">{linkedAccountLabel(parents, link.parentId, 'parent')}
              {' → '}{linkedAccountLabel(students, link.studentId, 'student')}</p>
            {mode === 'edit' ? <Input {...field('relation')} label="Relationship" maxLength={180} />
              : <p className="[overflow-wrap:anywhere]">{link.relation}</p>}
            <Input {...field('reason')} ref={firstField} label={verb + ' reason'} maxLength={180} />
          </>
        ) : (
          <>
            <AccountPicker scope="parents" label="Parent" selected={selected.parentId}
              error={field('parentId').error} disabled={field('parentId').disabled} onSelect={(option) => choose('parentId', option)} />
            <AccountPicker scope="students" label="Student" selected={selected.studentId}
              error={field('studentId').error} disabled={field('studentId').disabled} onSelect={(option) => choose('studentId', option)} />
            <Input {...field('relation')} label="Relationship" />
          </>
        )}
        {errors.form && <p role="alert" className="break-words text-error">{errors.form}</p>}
        {uncertain && (
          <div className="space-y-2 rounded-card border border-silver-linen p-3">
            <p role="alert" className="font-semibold">Outcome unconfirmed. The change may already have been saved.</p>
            <p aria-live="polite">{pending ? 'Checking the active list…' : findings.get(uncertain)}</p>
            <Button variant="outline" disabled={pending} onClick={() => runRequest((signal) => checkOutcome(uncertain, signal))}>
              Check outcome again
            </Button>
          </div>
        )}
        {!uncertain && related.length > 0 && (
          <div className="space-y-3 rounded-card border border-silver-linen p-3">
            <p role="alert" className="font-semibold">A previous change for this relationship has an unconfirmed outcome.</p>
            {related.map((operation, index) => (
              <div key={index} className="space-y-1">
                <p>{({ create: 'Previous creation', archive: 'Previous archive', edit: 'Previous edit', restore: 'Previous restoration' })[operation.mode]}</p>
                <p aria-live="polite">{findings.get(operation)}</p>
                <Button variant="outline" disabled={pending} onClick={() => runRequest((signal) => checkOutcome(operation, signal))}>
                  Check previous outcome
                </Button>
              </div>
            ))}
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={acknowledged} disabled={pending}
                onChange={(event) => setAcknowledged(event.target.checked)} />
              <span>I acknowledge the unconfirmed outcome and want to submit a new attempt.</span>
            </label>
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={pending} onClick={dismiss}>
            {uncertain || errors.refresh ? 'Close and refresh links' : 'Cancel'}
          </Button>
          {!uncertain && (
            <Button type="submit" variant={mode === 'archive' ? 'destructive' : 'primary'} loading={pending}
              disabled={needsAcknowledgement || errors.refresh}>
              {({ create: 'Create link', edit: 'Save relationship', archive: 'Archive relationship', restore: 'Restore relationship' })[mode]}
            </Button>
          )}
        </div>
      </form>
    </Modal>
  )
}

function ParentLinksContent() {
  const [query, setQuery] = useState({ page: 1 })
  const [recordId, setRecordId] = useState('')
  const [idError, setIdError] = useState('')
  const loadLinks = useCallback(async (signal) => {
    const result = await browseParentLinks(query, signal)
    const lastPage = Math.max(1, result.pagination.totalPages)
    if (query.page <= lastPage) return result

    // Let the controlled query fetch the corrected page and preserve any newer filters.
    if (!signal.aborted) {
      setQuery((current) => current === query ? { ...current, page: lastPage } : current)
    }
    return null
  }, [query])
  const links = useLinkRead(loadLinks)
  const rows = links.data?.rows
  const loadNames = useCallback((signal) => readLinkedAccounts(rows, signal), [rows])
  const { data: names } = useLinkRead(rows?.length ? loadNames : null)
  const { parents, students } = names ?? {}
  const [filters, setFilters] = useState({})
  const [dialog, setDialog] = useState(null)
  const [unresolved, setUnresolved] = useState([])
  const opener = useRef(null)
  const addButton = useRef(null)
  const columns = [
    { key: 'parent', header: 'Parent', rowHeader: true, render: (link) => linkedAccountLabel(parents, link.parentId, 'parent') },
    { key: 'student', header: 'Student', render: (link) => linkedAccountLabel(students, link.studentId, 'student') },
    { key: 'relation', header: 'Relationship' },
    { key: 'archived', header: 'Visibility', render: (link) => link.archived ? 'Archived' : 'Active' },
  ]
  function selectFilter(field, option) {
    setFilters((current) => ({ ...current, [field]: option }))
    filter(field, option?.value)
  }
  function filter(field, value) {
    setQuery((current) => ({ ...current, [field]: value || undefined, page: 1 }))
  }

  useEffect(() => {
    if (dialog || !opener.current) return
    const target = opener.current.isConnected ? opener.current : addButton.current
    opener.current = null
    target?.focus()
  }, [dialog])

  function open(trigger, selection) {
    opener.current = trigger
    setDialog(selection)
  }

  return (
    <section className="min-w-0 max-w-7xl space-y-4">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold">Parent links</h1>
        <p className="text-accessible-muted">Manage the relationships that give parents access to linked students.</p>
        {unresolved.length > 0 && (
          <p role="status">Some link changes remain unconfirmed. Reopen a matching form to check the previous outcome.</p>
        )}
      </header>
      <RoutePills label="Account management" links={[
        { to: '/admin/users', label: 'Accounts' }, { to: '/admin/parent-links', label: 'Parent links' },
      ]} />
      <Button ref={addButton} onClick={(event) => open(event.currentTarget, {})}>Add link</Button>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
        event.preventDefault()
        const id = recordId.trim()
        if (id && !isManagementId(id)) {
          setIdError('Use a 24-character hexadecimal ID.')
          return
        }
        setIdError('')
        filter('id', id)
      }}>
        <Input label="Record ID" type="search" value={recordId} error={idError}
          onChange={(event) => { setRecordId(event.target.value); setIdError('') }} />
        <Button type="submit" variant="outline">Apply ID filter</Button>
      </form>
      <div className="grid items-start gap-3 rounded-card border border-silver-linen bg-porcelain p-3 sm:grid-cols-2 lg:grid-cols-4">
        <Select label="Visibility" value={query.status ?? 'active'} onChange={(event) => filter('status', event.target.value)}
          options={[{ value: 'active', label: 'Active' }, { value: 'archived', label: 'Archived' }, { value: 'all', label: 'All' }]} />
        <Select label="Sort" value={query.sort ?? 'newest'} onChange={(event) => filter('sort', event.target.value)}
          options={[{ value: 'newest', label: 'Newest' }, { value: 'oldest', label: 'Oldest' }]} />
        <AccountPicker scope="parents" label="Filter by parent" selected={filters.parentId} filter
          onSelect={(option) => selectFilter('parentId', option)} />
        <AccountPicker scope="students" label="Filter by student" selected={filters.studentId} filter
          onSelect={(option) => selectFilter('studentId', option)} />
      </div>
      {links.error ? <ErrorState title="Unable to load parent links" message={links.error.message} onRetry={links.retry} /> : (
        <>
        <DataTable caption={query.status === 'archived' ? 'Archived parent links' : query.status === 'all' ? 'All parent links' : 'Active parent links'}
          columns={columns} rows={links.data?.rows ?? []} loading={!links.data}
          getRowId={(link) => link._id} emptyTitle={query.status === 'archived' ? 'No archived parent links' : query.status === 'all' ? 'No parent links' : 'No active parent links'}
          renderActions={(link) => {
            const subject = linkedAccountLabel(parents, link.parentId, 'parent') + ' and ' +
              linkedAccountLabel(students, link.studentId, 'student')
            return <RowActions subject={subject}
              primary={[
                { label: 'View relationship', icon: Eye, onAction: (trigger) => open(trigger, { detail: link }) },
                ...(link.archived
                  ? [{ label: 'Restore relationship', icon: ArchiveRestore, onAction: (trigger) => open(trigger, { link, mode: 'restore' }) }]
                  : [
                    { label: 'Edit relationship', icon: Pencil, onAction: (trigger) => open(trigger, { link, mode: 'edit' }) },
                    { label: 'Archive', ariaLabel: 'Archive link for ' + subject, icon: Archive, destructive: true,
                      onAction: (trigger) => open(trigger, { link, mode: 'archive' }) },
                  ]),
              ]} />
          }} />
        {links.data && <Pagination pagination={links.data.pagination} label="Parent link pages"
          onPageChange={(page) => setQuery((current) => ({ ...current, page }))} />}
        </>
      )}
      {dialog?.detail && <LinkDetails link={dialog.detail} parents={parents} students={students}
        onClose={() => setDialog(null)} />}
      {dialog && !dialog.detail && (
        <LinkDialog link={dialog.link} mode={dialog.mode} parents={parents} students={students} unresolved={unresolved}
          onUncertain={(operation) => setUnresolved((current) => [...current, operation])}
          onClose={(refresh) => {
            setDialog(null)
            if (refresh) links.retry()
          }} />
      )}
    </section>
  )
}

export default function ParentLinksPage() {
  const id = useSelector((state) => state.auth.user.id)
  return <ParentLinksContent key={id} />
}
