import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useSelector } from 'react-redux'
import { Archive, Pencil, Plus, RotateCcw } from 'lucide-react'
import { Button, DataTable, Input, Modal, Pagination, RowActions, Select } from '../../../shared/components/ui/index.js'
import { isManagementId } from '../cms/api.js'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { listAllMasterRecords, listMasterRecords, saveMasterRecord, archiveMasterRecord, restoreMasterRecord, masterMutationContext, reconcileMaster } from './api.js'
import AccountPicker from './AccountPicker.jsx'
import { useAcademicAccountNames } from './useAcademicAccountNames.js'
import AcademicPills from './AcademicPills.jsx'
import { beginMasterMutation, finishMasterMutation, getMasterMutations, relatedMasterMutations, subscribeMasterMutations, updateMasterMutation } from './mutations.js'
import { initialMasterValues, validateMasterForm } from './form.js'

const definitions = {
  sessions: { title: 'Academic sessions', singular: 'academic session' },
  classes: { title: 'Classes', singular: 'class' },
  sections: { title: 'Sections', singular: 'section' },
  subjects: { title: 'Subjects', singular: 'subject' },
}
const limit = 25
const ignored = (error) => ['CANCELLED', 'STALE_SESSION'].includes(error?.code)

function displayReference(rows, id) {
  return rows.find((row) => row._id === id)?.name ?? 'Unavailable reference'
}

export default function AcademicMasterPage({ kind }) {
  const owner = useSelector((state) => state.auth.user?.id)
  return <AcademicMasterContent key={`${owner}:${kind}`} kind={kind} owner={owner} />
}

function AcademicMasterContent({ kind, owner }) {
  const definition = definitions[kind]
  const [page, setPage] = useState(1)
  const [attempt, setAttempt] = useState(0)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState({})
  const [recordId, setRecordId] = useState('')
  const [idError, setIdError] = useState('')
  const [settled, setResult] = useState(null)
  const result = settled?.query === query && settled.page === page && settled.attempt === attempt
    ? settled : { status: 'loading', rows: [], pagination: null, references: {} }
  const [dialog, setDialog] = useState(null)
  const [values, setValues] = useState({})
  const [reason, setReason] = useState('')
  const [confirmedTeacher, setConfirmedTeacher] = useState(false)
  const [fieldErrors, setFieldErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [acknowledged, setAcknowledged] = useState([])
  const [checking, setChecking] = useState(false)
  const request = useRef(null)
  const opener = useRef(null)
  const addButton = useRef(null)
  const readController = useRef(null)
  const mounted = useRef(false)
  const mutations = useSyncExternalStore(subscribeMasterMutations, () => getMasterMutations(owner))

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      readController.current?.abort()
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let current = true
    async function load() {
      try {
        const [list, references] = await Promise.all([
          listMasterRecords(kind, { page, limit, ...query, signal: controller.signal }),
          kind === 'sections'
            ? Promise.all([
              listAllMasterRecords('sessions', controller.signal),
              listAllMasterRecords('classes', controller.signal),
            ]).then(([sessions, classes]) => ({ sessions, classes }))
            : kind === 'subjects'
              ? listAllMasterRecords('classes', controller.signal).then((classes) => ({ classes }))
              : Promise.resolve({}),
        ])
        if (current && !controller.signal.aborted)
          setResult({ query, page, attempt, status: 'ready', rows: list.rows, pagination: list.pagination, references })
      } catch (error) {
        if (current && !controller.signal.aborted && !ignored(error))
          setResult({ query, page, attempt, status: 'error', error, rows: [], pagination: null, references: {} })
      }
    }
    void load()
    return () => { current = false; controller.abort() }
  }, [kind, page, attempt, query])

  const searchQuery = search.trim() || undefined
  const appliedSearch = query.q
  useEffect(() => {
    if (searchQuery === appliedSearch) return
    const timer = globalThis.setTimeout(() => {
      setQuery((current) => ({ ...current, q: searchQuery }))
      setPage(1)
    }, 250)
    return () => globalThis.clearTimeout(timer)
  }, [searchQuery, appliedSearch])

  const references = result.references ?? {}
  const classOptions = useMemo(() => (references.classes ?? []).map((row) => ({ value: row._id, label: row.name })), [references.classes])
  const sessionOptions = useMemo(() => (references.sessions ?? []).map((row) => ({
    value: row._id, label: `${row.name}${row.isCurrent ? ' · Current' : ''}`,
  })), [references.sessions])
  const teacherNames = useAcademicAccountNames('teachers', result.rows.map(({ classTeacherId }) => classTeacherId), attempt)
  const reload = () => setAttempt((value) => value + 1)

  useEffect(() => {
    if (dialog || !opener.current) return
    const target = opener.current.isConnected ? opener.current : addButton.current
    opener.current = null
    target?.focus()
  }, [dialog])

  function closeDialog() {
    if (saving || checking) return
    setDialog(null)
    setFieldErrors({})
    setFormError('')
    setReason('')
    if (getMasterMutations(owner).some((item) => item.kind === kind)) reload()
  }

  function openEditor(record = null, trigger = null) {
    opener.current = trigger
    setDialog({ mode: record ? 'edit' : 'create', record })
    setValues(initialMasterValues(kind, record ?? {}))
    setFieldErrors({})
    setFormError('')
    setAcknowledged([])
  }

  function openArchive(record, trigger) {
    opener.current = trigger
    setDialog({ mode: record.archived === true ? 'restore' : 'archive', record })
    setConfirmedTeacher(false)
    setReason('')
    setFormError('')
    setAcknowledged([])
  }

  function filter(field, value) {
    setQuery((current) => ({ ...current, [field]: value || undefined }))
    setPage(1)
  }

  function refreshAfterMutation(message) {
    setDialog(null)
    setPage(1)
    setNotice(message)
    reload()
  }

  async function checkOutcome(operation) {
    if (readController.current) return
    const controller = new AbortController()
    readController.current = controller
    setChecking(true)
    try {
      const finding = await reconcileMaster(operation, controller.signal)
      if (controller.signal.aborted) return
      if (finding.confirmed) {
        finishMasterMutation(owner, operation.operationId)
        if (mounted.current) refreshAfterMutation('The current record matches the submitted changes.')
      } else {
        updateMasterMutation(owner, operation.operationId, { finding: finding.message })
      }
    } catch {
      if (!controller.signal.aborted) updateMasterMutation(owner, operation.operationId, {
        finding: 'The reconciliation read failed. The outcome remains unconfirmed.',
      })
    } finally {
      if (readController.current === controller) readController.current = null
      if (mounted.current) setChecking(false)
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (request.current || readController.current || !dialog) return
    setFieldErrors({})
    setFormError('')
    let changes
    if (dialog.mode === 'archive' || dialog.mode === 'restore') {
      const cleanReason = reason.trim()
      if (!cleanReason || cleanReason.length > 180) {
        setFieldErrors({ reason: 'Enter a reason of 1 to 180 characters.' })
        return
      }
      changes = { reason: cleanReason }
      if (dialog.mode === 'restore' && kind === 'sections' && confirmedTeacher)
        changes.confirmedClassTeacherId = dialog.record.classTeacherId
    } else {
      const validation = validateMasterForm(kind, values)
      if (Object.keys(validation.errors).length) {
        setFieldErrors(validation.errors)
        return
      }
      if (kind === 'sections' && dialog.mode === 'edit') {
        delete validation.payload.sessionId
        delete validation.payload.classId
      }
      if (kind === 'subjects' && dialog.mode === 'edit') delete validation.payload.classId
      changes = validation.payload
    }
    const context = masterMutationContext(kind, dialog.mode, dialog.record, changes)
    const operation = beginMasterMutation(owner, context, acknowledged)
    if (!operation) return
    request.current = operation
    setSaving(true)
    setAcknowledged([])
    try {
      if (dialog.mode === 'restore') await restoreMasterRecord(kind, dialog.record._id, changes)
      else if (dialog.mode === 'archive') await archiveMasterRecord(kind, dialog.record._id, changes.reason)
      else await saveMasterRecord(kind, changes, dialog.mode === 'edit' ? dialog.record._id : undefined)
      finishMasterMutation(owner, operation.operationId)
      if (mounted.current) refreshAfterMutation(`${definition.singular} ${{ archive: 'archived', restore: 'restored', edit: 'updated', create: 'created' }[dialog.mode]}.`)
    } catch (error) {
      if (error?.definitive) {
        finishMasterMutation(owner, operation.operationId)
        if (mounted.current) {
          setFormError(error.message)
          setFieldErrors(error.fieldErrors ?? {})
        }
      } else {
        updateMasterMutation(owner, operation.operationId, { status: 'uncertain', finding: 'The change may already have been saved.' })
        if (mounted.current) {
          setFormError('Outcome unconfirmed. Checking the current records before another attempt.')
          await checkOutcome(operation)
        }
      }
    } finally {
      request.current = null
      if (mounted.current) setSaving(false)
    }
  }

  function update(field, value) {
    setValues((current) => ({ ...current, [field]: value }))
    setAcknowledged([])
  }

  const related = dialog ? relatedMasterMutations(mutations, masterMutationContext(kind, dialog.mode, dialog.record, values)) : []
  const blocked = related.some((item) => item.status === 'pending' || !acknowledged.includes(item.operationId))

  const columns = kind === 'sessions' ? [
    { key: 'name', header: 'Session', rowHeader: true },
    { key: 'dates', header: 'Dates', render: (row) => `${row.startDate} – ${row.endDate}` },
    { key: 'current', header: 'Current status', render: (row) => row.isCurrent ? 'Current session' : 'Previous / upcoming' },
  ] : kind === 'classes' ? [
    { key: 'name', header: 'Class', rowHeader: true },
  ] : kind === 'sections' ? [
    { key: 'name', header: 'Section', rowHeader: true },
    { key: 'class', header: 'Class', render: (row) => displayReference(result.references.classes ?? [], row.classId) },
    { key: 'session', header: 'Session', render: (row) => displayReference(result.references.sessions ?? [], row.sessionId) },
    { key: 'capacity', header: 'Capacity' },
    { key: 'teacher', header: 'Class teacher', render: (row) => teacherNames?.get(row.classTeacherId) ?? 'Teacher unavailable' },
  ] : [
    { key: 'name', header: 'Subject', rowHeader: true },
    { key: 'code', header: 'Code' },
    { key: 'class', header: 'Class', render: (row) => displayReference(result.references.classes ?? [], row.classId) },
  ]

  if (!definition) return <ErrorState title="Academic screen unavailable" message="This academic record type is not supported." />
  if (result.status === 'error') return <ErrorState title={`Unable to load ${definition.title.toLowerCase()}`} message={result.error.message} onRetry={reload} />

  const editing = dialog?.mode === 'edit'
  const restoring = dialog?.mode === 'restore'
  const lifecycle = restoring || dialog?.mode === 'archive'
  const needsTeacher = restoring && kind === 'sections' &&
    references.sessions?.find((row) => row._id === dialog.record.sessionId)?.isCurrent !== false
  const options = (items) => items.map(([value, label]) => ({ value, label }))
  const any = { value: '', label: 'Any' }
  const formTitle = `${editing ? 'Edit' : 'Create'} ${definition.singular}`
  const dependentUnavailable = kind === 'sections' && (!sessionOptions.length || !classOptions.length) ||
    kind === 'subjects' && !classOptions.length

  return (
    <section className="min-w-0 space-y-5" aria-labelledby="academic-master-heading">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="academic-master-heading" className="text-2xl font-semibold sm:text-3xl">{definition.title}</h1>
          <p className="mt-2 text-accessible-muted">Manage academic master records.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={result.status === 'loading'} onClick={reload}>Refresh records</Button>
          <Button ref={addButton} onClick={(event) => openEditor(null, event.currentTarget)} leadingIcon={<Plus className="size-4" />}>
            Add {definition.singular}
          </Button>
        </div>
      </header>
      <AcademicPills />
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
        <Input label="Record ID" value={recordId} onChange={(event) => setRecordId(event.target.value)} />
        <Button type="submit" variant="outline">Apply ID filter</Button>
      </form>
      {idError && <p role="alert">{idError}</p>}
      <div className="grid items-start gap-3 rounded-card border border-silver-linen bg-porcelain p-3 sm:grid-cols-2 xl:grid-cols-3">
        <Input label="Search" value={search} maxLength={180} onChange={(event) => setSearch(event.target.value)} />
        <Select label="Visibility" value={query.status ?? 'active'} options={options([['active', 'Active'], ['archived', 'Archived'], ['all', 'All']])}
          onChange={(event) => filter('status', event.target.value)} />
        <Select label="Sort" value={query.sort ?? 'newest'} options={options([['newest', 'Newest'], ['oldest', 'Oldest'],
          ['nameAsc', 'Name'], ...(kind === 'subjects' ? [['codeAsc', 'Code']] : [])])}
          onChange={(event) => filter('sort', event.target.value)} />
        {(kind === 'sections' || kind === 'subjects') && <Select label="Filter by class" value={query.classId ?? ''}
          options={[any, ...classOptions]} onChange={(event) => filter('classId', event.target.value)} />}
        {kind === 'sections' && <>
          <Select label="Filter by session" value={query.sessionId ?? ''} options={[any, ...sessionOptions]}
            onChange={(event) => filter('sessionId', event.target.value)} />
          <AccountPicker scope="teachers" label="Filter by teacher" value={query.classTeacherId ?? ''}
            allowClear onChange={(value) => filter('classTeacherId', value)} />
        </>}
        {kind === 'sessions' && <Select label="Current session" value={query.isCurrent ?? ''}
          options={options([['', 'Any'], ['true', 'Current'], ['false', 'Not current']])}
          onChange={(event) => filter('isCurrent', event.target.value)} />}
      </div>
      {notice && <p role="status" className="rounded-control border border-success/30 bg-porcelain p-3 text-sm">{notice}</p>}
      {mutations.some((item) => item.kind === kind) && <p role="status" className="text-sm text-accessible-muted">
        An academic change is awaiting confirmation. Reopen the matching form to check its outcome.
      </p>}
      {result.status === 'loading' ? (
        <DataTable caption={`${definition.title} list`} columns={columns} rows={[]} loading />
      ) : (
        <>
          <DataTable
            caption={`${definition.title} list`}
            columns={[...columns, { key: 'archived', header: 'Visibility', render: (row) => row.archived === true ? 'Archived' : 'Active' }]}
            rows={result.rows}
            getRowId={(row) => row._id}
            emptyTitle={`No ${definition.title.toLowerCase()} yet`}
            emptyDescription={`Add a ${definition.singular} to begin managing academic records.`}
            renderActions={(row) => <RowActions subject={row.name} primary={row.archived ? [
              { label: 'Restore', icon: RotateCcw, onAction: (trigger) => openArchive(row, trigger) },
            ] : [
              { label: 'Edit', icon: Pencil, onAction: (trigger) => openEditor(row, trigger) },
              { label: 'Archive', icon: Archive, disabled: kind === 'sessions' && row.isCurrent,
                onAction: (trigger) => openArchive(row, trigger) },
            ]} />}
          />
          <Pagination pagination={result.pagination} onPageChange={setPage} showPageJump label={`${definition.title} pages`} />
        </>
      )}

      <Modal
        open={Boolean(dialog)}
        onClose={closeDialog}
        title={restoring ? `Restore ${definition.singular}` : dialog?.mode === 'archive' ? `Archive ${definition.singular}` : formTitle}
        description={dialog?.mode === 'archive'
          ? 'Archiving is blocked while active academic records depend on this item. Enter a reason to continue.'
          : `Use the supported fields for this ${definition.singular}.`}
        dismissOnEscape={!saving && !checking}
        dismissOnBackdrop={!saving && !checking}
        footer={dialog && <>
          <Button variant="outline" onClick={closeDialog} disabled={saving || checking}>Cancel</Button>
          <Button type="submit" form="academic-master-form" variant={dialog.mode === 'archive' ? 'destructive' : 'primary'} loading={saving}
            disabled={blocked || checking || (needsTeacher && !confirmedTeacher)}>
            {restoring ? 'Restore' : dialog.mode === 'archive' ? 'Archive' : editing ? 'Save changes' : 'Create'}
          </Button>
        </>}
      >
        {dialog && (
          <form id="academic-master-form" className="space-y-4" onSubmit={submit} noValidate>
            {formError && <p role="alert" className="rounded-control border border-error/30 p-3 text-sm text-error">{formError}</p>}
            {related.length > 0 && <div className="space-y-3 rounded-control border border-silver-linen p-3">
              <p role="alert">A related change is pending or has an unconfirmed outcome.</p>
              {related.map((item) => <div key={item.operationId} className="space-y-2">
                <p aria-live="polite">{item.finding ?? 'The original request is still pending.'}</p>
                {item.status === 'uncertain' && <Button variant="outline" disabled={checking || saving}
                  onClick={() => checkOutcome(item)}>Check previous outcome</Button>}
              </div>)}
              {!related.some((item) => item.status === 'pending') && <label className="flex items-start gap-2">
                <input type="checkbox" checked={!blocked} disabled={checking || saving}
                  onChange={(event) => setAcknowledged(event.target.checked ? related.map((item) => item.operationId) : [])} />
                <span>I acknowledge the unconfirmed outcome and want to submit a new attempt.</span>
              </label>}
            </div>}
            {lifecycle ? (
              <>
              <Input label={restoring ? 'Restore reason' : 'Archive reason'} required maxLength={180} value={reason} error={fieldErrors.reason}
                onChange={(event) => { setReason(event.target.value); setAcknowledged([]) }} autoComplete="off" />
              {needsTeacher && <label className="flex items-start gap-2">
                <input type="checkbox" checked={confirmedTeacher} onChange={(event) => setConfirmedTeacher(event.target.checked)} />
                Confirm class teacher {teacherNames?.get(dialog.record.classTeacherId) ?? `(${dialog.record.classTeacherId})`}
              </label>}
              </>
            ) : (
              <>
                {kind === 'sessions' && <>
                  <Input label="Session name" required maxLength={180} value={values.name} error={fieldErrors.name} onChange={(event) => update('name', event.target.value)} />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Input label="Start date" type="date" required value={values.startDate} error={fieldErrors.startDate} onChange={(event) => update('startDate', event.target.value)} />
                    <Input label="End date" type="date" required value={values.endDate} error={fieldErrors.endDate} onChange={(event) => update('endDate', event.target.value)} />
                  </div>
                  <label className="flex items-center gap-3 text-sm font-semibold text-royal-midnight">
                    <input type="checkbox" checked={values.isCurrent} onChange={(event) => update('isCurrent', event.target.checked)} />
                    Set as current academic session
                  </label>
                </>}
                {kind === 'classes' && <Input label="Class name" required maxLength={180} value={values.name} error={fieldErrors.name} onChange={(event) => update('name', event.target.value)} />}
                {kind === 'sections' && <>
                  <Select label="Academic session" required disabled={editing} value={values.sessionId} error={fieldErrors.sessionId}
                    placeholder="Choose a session" options={sessionOptions} onChange={(event) => update('sessionId', event.target.value)} />
                  <Select label="Class" required disabled={editing} value={values.classId} error={fieldErrors.classId}
                    placeholder="Choose a class" options={classOptions} onChange={(event) => update('classId', event.target.value)} />
                  <Input label="Section name" required maxLength={180} value={values.name} error={fieldErrors.name} onChange={(event) => update('name', event.target.value)} />
                  <Input label="Capacity" required type="number" min="1" max="100000000" step="1" value={values.capacity} error={fieldErrors.capacity} onChange={(event) => update('capacity', event.target.value)} />
                  <AccountPicker scope="teachers" label="Class teacher" value={values.classTeacherId}
                    error={fieldErrors.classTeacherId} onChange={(value) => update('classTeacherId', value)} />
                </>}
                {kind === 'subjects' && <>
                  <Select label="Class" required disabled={editing || !classOptions.length} value={values.classId} error={fieldErrors.classId}
                    placeholder="Choose a class" options={classOptions} onChange={(event) => update('classId', event.target.value)} />
                  <Input label="Subject name" required maxLength={180} value={values.name} error={fieldErrors.name} onChange={(event) => update('name', event.target.value)} />
                  <Input label="Subject code" required maxLength={180} value={values.code} error={fieldErrors.code} onChange={(event) => update('code', event.target.value)} />
                </>}
                {dependentUnavailable && <p role="status" className="text-sm text-accessible-muted">Required class, session, or teacher records are unavailable. Create those records first and try again.</p>}
              </>
            )}
          </form>
        )}
      </Modal>
    </section>
  )
}
