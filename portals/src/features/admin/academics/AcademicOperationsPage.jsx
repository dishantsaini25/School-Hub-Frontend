import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useSelector } from 'react-redux'
import { Archive, Pencil, Send } from 'lucide-react'
import { Button, DataTable, Input, Modal, Pagination, RowActions, Select } from '../../../shared/components/ui/index.js'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { isManagementId } from '../cms/api.js'
import { listAcademicOperations, listAllMasterRecords, publishAcademicExam, readExamPublication, writeAcademicOperation } from './api.js'
import AccountPicker from './AccountPicker.jsx'
import { useAcademicAccountNames } from './useAcademicAccountNames.js'
import AcademicPills from './AcademicPills.jsx'
import { beginMasterMutation, finishMasterMutation, getMasterMutations, relatedMasterMutations, subscribeMasterMutations, updateMasterMutation } from './mutations.js'

const operations = {
  enrollments: { title: 'Enrollments', fields: ['studentId', 'sessionId', 'sectionId', 'rollNo'], editable: ['rollNo'],
    filters: ['studentId', 'sessionId', 'sectionId'], search: 'Roll number', sort: ['rollNoAsc', 'Roll number'] },
  allocations: { title: 'Allocations', fields: ['teacherId', 'sectionId', 'subjectId'], editable: ['teacherId'],
    filters: ['teacherId', 'sectionId', 'subjectId'] },
  timetables: { title: 'Timetables', fields: ['sectionId', 'subjectId', 'teacherId', 'day', 'period', 'room'],
    editable: ['sectionId', 'subjectId', 'teacherId', 'day', 'period', 'room'],
    filters: ['sessionId', 'sectionId', 'subjectId', 'teacherId', 'day', 'period'], sort: ['slotAsc', 'Day and period'] },
  exams: { title: 'Exams', fields: ['name', 'sectionId', 'subjectId', 'date', 'maxMarks'],
    editable: ['name', 'sectionId', 'subjectId', 'date', 'maxMarks'],
    filters: ['sectionId', 'subjectId', 'published', 'dateFrom', 'dateTo'], search: 'Exam name', sort: ['dateAsc', 'Exam date'] },
}
const labels = {
  studentId: 'Student', sessionId: 'Session', sectionId: 'Section', subjectId: 'Subject', teacherId: 'Teacher',
  rollNo: 'Roll number', day: 'Day', period: 'Period', room: 'Room', name: 'Exam name', date: 'Exam date',
  maxMarks: 'Maximum marks', published: 'Publication', dateFrom: 'From date', dateTo: 'To date',
}
const options = (entries) => entries.map(([value, label]) => ({ value: String(value), label }))
const orderedOptions = (count) => options(Array.from({ length: count }, (_, i) => [i + 1, String(i + 1)]))
const baseOptions = { day: orderedOptions(6), period: orderedOptions(8),
  published: options([['true', 'Published'], ['false', 'Unpublished']]) }
const selectorKinds = { sessionId: 'sessions', sectionId: 'sections', subjectId: 'subjects' }
const accountScopes = { studentId: 'students', teacherId: 'teachers' }
const usesReference = (field) => Object.hasOwn(selectorKinds, field)

export default function AcademicOperationsPage({ kind }) {
  const owner = useSelector((state) => state.auth.user?.id)
  return <OperationsContent key={`${owner}:${kind}`} kind={kind} owner={owner} />
}

function OperationsContent({ kind, owner }) {
  const definition = operations[kind]
  const [filters, setFilters] = useState({})
  const [search, setSearch] = useState('')
  const [recordId, setRecordId] = useState('')
  const [idError, setIdError] = useState('')
  const [page, setPage] = useState(1)
  const [version, setVersion] = useState(0)
  const [settled, setResult] = useState(null)
  const result = settled?.filters === filters && settled.page === page && settled.version === version
    ? settled : { status: 'loading', rows: [] }
  const [references, setReferences] = useState(null)
  const [dialog, setDialog] = useState(null)
  const [values, setValues] = useState({})
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [acknowledged, setAcknowledged] = useState(false)
  const pending = useRef(false)
  const opener = useRef(null)
  const addButton = useRef(null)
  const checkingPublication = useRef(false)
  const mounted = useRef(false)
  const mutations = useSyncExternalStore(subscribeMasterMutations, () => getMasterMutations(owner))
  const currentReferences = references?.version === version ? references : null
  const referenceOptions = currentReferences?.options
  const studentNames = useAcademicAccountNames('students', result.rows.map(({ studentId }) => studentId), version)
  const teacherNames = useAcademicAccountNames('teachers', result.rows.map(({ teacherId }) => teacherId), version)
  const reload = () => setVersion((current) => current + 1)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (dialog || !opener.current) return
    const target = opener.current.isConnected ? opener.current : addButton.current
    opener.current = null
    target?.focus()
  }, [dialog])

  useEffect(() => {
    const controller = new AbortController()
    const fields = [...new Set([...definition.fields, ...definition.filters])].filter(usesReference)
    async function loadReferences() {
      try {
        const entries = await Promise.all(fields.map(async (field) => {
          const rows = await listAllMasterRecords(selectorKinds[field], controller.signal)
          return [field, rows.map(({ _id, name, code, sessionId, classId, isCurrent }) => ({
            value: _id, label: code ? `${name} (${code})` : isCurrent ? `${name} · Current` : name,
            sessionId, classId,
          }))]
        }))
        if (!controller.signal.aborted) setReferences({ version, options: Object.fromEntries(entries) })
      } catch {
        if (!controller.signal.aborted) setReferences({ version, failed: true })
      }
    }
    void loadReferences()
    return () => controller.abort()
  }, [definition, version])

  useEffect(() => {
    const controller = new AbortController()
    const load = async () => {
      try {
        const list = await listAcademicOperations(kind, { page, ...filters }, controller.signal)
        if (!controller.signal.aborted) setResult({ filters, page, version, status: 'ready', ...list })
      } catch (error) {
        if (!controller.signal.aborted) setResult({ filters, page, version, status: 'error', rows: [], error })
      }
    }
    void load()
    return () => controller.abort()
  }, [kind, page, filters, version])

  useEffect(() => {
    const timer = globalThis.setTimeout(() => {
      const q = search.trim() || undefined
      setFilters((current) => current.q === q ? current : { ...current, q })
      setPage(1)
    }, 250)
    return () => globalThis.clearTimeout(timer)
  }, [search])

  const fields = dialog?.mode === 'edit' ? definition.editable : definition.fields
  const publishing = dialog?.mode === 'publish'
  const needsReferences = dialog && dialog.mode !== 'archive' && !publishing
  const related = dialog ? relatedMasterMutations(mutations, {
    kind, id: dialog.record?._id, record: dialog.record, changes: values,
  }) : []
  const matchingPending = related.some((operation) => operation.status === 'pending')
  const publicationBlocked = related.some((operation) => operation.mode === 'publish' &&
    (!publishing || !operation.canRetryPublication))

  function open(mode, record, trigger) {
    opener.current = trigger
    setDialog({ mode, record })
    setValues(record ? Object.fromEntries(definition.fields.map((field) => [field, String(record[field] ?? '')])) : {})
    setError('')
    setAcknowledged(false)
  }

  function changeFilter(field, value) {
    setFilters((current) => ({
      ...current,
      ...(field === 'sessionId' ? { sectionId: undefined, subjectId: undefined } : {}),
      ...(field === 'sectionId' ? { subjectId: undefined } : {}),
      [field]: value || undefined,
    }))
    setPage(1)
  }

  async function inspect(operation) {
    if (operation.mode === 'publish') return checkPublication(operation)
    if (!operation.id) {
      updateMasterMutation(owner, operation.operationId, { finding: 'No record ID was returned. Review the active list before another attempt.' })
      return
    }
    try {
      const { rows } = await listAcademicOperations(kind, { status: 'all', id: operation.id })
      const row = rows.find(({ _id }) => _id === operation.id)
      const finding = row ? `The exact record is currently ${row.archived ? 'archived' : 'active'}.` : 'The exact record is unavailable.'
      updateMasterMutation(owner, operation.operationId, { finding: finding + ' The request outcome remains unconfirmed.' })
    } catch {
      updateMasterMutation(owner, operation.operationId, { finding: 'The reconciliation read failed. The outcome remains unconfirmed.' })
    }
  }

  function confirmPublished(operation) {
    for (const entry of getMasterMutations(owner)) {
      if (entry.kind === 'exams' && entry.mode === 'publish' && entry.id === operation.id) {
        finishMasterMutation(owner, entry.operationId)
      }
    }
    if (mounted.current) {
      setDialog(null)
      setNotice('Exam results are published.')
      setError('')
      reload()
    }
  }

  async function checkPublication(operation) {
    if (checkingPublication.current) return false
    checkingPublication.current = true
    if (mounted.current) { setBusy(true); setAcknowledged(false) }
    updateMasterMutation(owner, operation.operationId, {
      canRetryPublication: false, finding: 'Checking the current publication state…',
    })
    try {
      const exam = await readExamPublication(operation.id, owner)
      if (exam.published) {
        confirmPublished(operation)
        return true
      }
      updateMasterMutation(owner, operation.operationId, {
        canRetryPublication: true, finding: 'The exam is currently unpublished. Review this status before confirming a new attempt.',
      })
    } catch {
      updateMasterMutation(owner, operation.operationId, {
        finding: 'Publication could not be verified. Check again before attempting another change.',
      })
    } finally {
      checkingPublication.current = false
      if (mounted.current && !pending.current) setBusy(false)
    }
    return false
  }

  async function submit(event) {
    event.preventDefault()
    if (pending.current || checkingPublication.current || !dialog || publicationBlocked) return
    if (needsReferences && !referenceOptions) return
    const body = {}
    for (const field of publishing ? [] : dialog.mode === 'archive' ? ['reason'] : fields) {
      const raw = values[field]?.trim()
      if (!raw || raw.length > 180) { setError(`Enter a valid ${labels[field] ?? 'reason'}.`); return }
      if (accountScopes[field] && !isManagementId(raw)) {
        setError(`Select an available ${labels[field].toLowerCase()}.`)
        return
      }
      if (usesReference(field) && !referenceOptions[field]?.some(({ value }) => value === raw)) {
        setError(`Select an available ${labels[field].toLowerCase()}.`)
        return
      }
      body[field] = ['day', 'period', 'maxMarks'].includes(field) ? Number(raw) : raw
    }
    const context = { kind, mode: dialog.mode, id: dialog.record?._id, record: dialog.record, changes: body }
    const operation = beginMasterMutation(owner, context, acknowledged ? related.map(({ operationId }) => operationId) : [])
    if (!operation) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      if (publishing) {
        await publishAcademicExam(dialog.record, owner)
        confirmPublished(operation)
        return
      }
      await writeAcademicOperation(kind, dialog.mode, dialog.record, body)
      finishMasterMutation(owner, operation.operationId)
      if (mounted.current) {
        setDialog(null)
        setNotice('Change saved.')
        reload()
      }
    } catch (error) {
      if (error?.definitive) {
        if (publishing && error.status === 409) {
          const published = await checkPublication(operation)
          if (published) return
        }
        finishMasterMutation(owner, operation.operationId)
        if (mounted.current) setError(publishing && error.status === 409
          ? 'Publication was rejected. Check that the active roster is nonempty and every eligible student has one valid mark or absence. Refresh if the exam or roster changed.'
          : error.message)
      } else {
        updateMasterMutation(owner, operation.operationId, { status: 'uncertain', finding: 'Outcome unconfirmed.' })
        if (mounted.current) setError('Outcome unconfirmed. Review the record before attempting another change.')
        await inspect(operation)
      }
    } finally {
      pending.current = false
      if (mounted.current) {
        setBusy(false)
        setAcknowledged(false)
      }
    }
  }

  function input(field, selected, onChange, filtering = false) {
    const label = (filtering ? 'Filter by ' : '') + (labels[field] ?? 'Reason')
    if (accountScopes[field]) return <AccountPicker key={field} label={label} value={selected}
      scope={accountScopes[field]} allowClear={filtering} onChange={onChange} />
    const remote = usesReference(field)
    let choices = remote ? referenceOptions?.[field] ?? [] : baseOptions[field]
    const context = filtering ? filters : values
    if (field === 'sectionId' && context.sessionId) choices = choices.filter((option) => option.sessionId === context.sessionId)
    if (field === 'subjectId' && context.sectionId) {
      const section = referenceOptions?.sectionId?.find(({ value }) => value === context.sectionId)
      if (section) choices = choices.filter((option) => option.classId === section.classId)
    }
    if (filtering && remote && referenceOptions && selected && !choices.some(({ value }) => value === selected)) {
      choices = [...choices, { value: selected, label: 'Unavailable reference', disabled: true }]
    }
    if (choices) return <Select key={field} label={label} value={choices.some(({ value }) => value === selected) ? selected : ''}
      disabled={remote && !referenceOptions} onChange={(event) => onChange(event.target.value)}
      options={[{ value: '', label: filtering ? 'Any' : 'Select' }, ...choices]} required={!filtering} />
    const type = ['date', 'dateFrom', 'dateTo'].includes(field) ? 'date' : field === 'maxMarks' ? 'number' : 'text'
    return <Input key={field} label={label} type={type} value={selected} onChange={(event) => onChange(event.target.value)}
      required={!filtering} min={type === 'number' ? 1 : undefined} maxLength={180} />
  }

  const display = (field, value) => {
    if (field === 'studentId') return studentNames?.get(value) ?? 'Student unavailable'
    if (field === 'teacherId') return teacherNames?.get(value) ?? 'Teacher unavailable'
    if (usesReference(field)) return referenceOptions?.[field]?.find((entry) => entry.value === value)?.label ?? 'Unavailable reference'
    return String(value ?? '')
  }
  return <section className="min-w-0 max-w-7xl space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold sm:text-3xl">{definition.title}</h1>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={result.status === 'loading'} onClick={reload}>Refresh records</Button>
        <Button ref={addButton} disabled={!referenceOptions} onClick={(event) => open('create', undefined, event.currentTarget)}>Add record</Button>
      </div>
    </header>
    <AcademicPills />
    {currentReferences?.failed ? <ErrorState title="Active reference options unavailable"
      message="Retry to load the options needed to add or edit records." onRetry={reload} retryLabel="Retry references" />
      : !referenceOptions && <p role="status">Loading active reference options…</p>}
    {notice && <p role="status">{notice}</p>}
    {!dialog && error && <p role="alert">{error}</p>}
    {mutations.some((item) => item.kind === kind) && <p role="status">A change is awaiting confirmation. Review the matching record before another attempt.</p>}
    <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
      event.preventDefault()
      const id = recordId.trim()
      if (id && !isManagementId(id)) {
        setIdError('Use a 24-character hexadecimal ID.')
        return
      }
      setIdError('')
      changeFilter('id', id)
    }}>
      <Input label="Record ID" value={recordId} onChange={(event) => setRecordId(event.target.value)} />
      <Button type="submit" variant="outline">Apply ID filter</Button>
    </form>
    {idError && <p role="alert">{idError}</p>}
    <div className="grid items-start gap-3 rounded-card border border-silver-linen bg-porcelain p-3 sm:grid-cols-2 xl:grid-cols-3">
      <Select label="Visibility" value={filters.status ?? 'active'} options={options([['active', 'Active'], ['archived', 'Archived'], ['all', 'All']])}
        onChange={(event) => changeFilter('status', event.target.value)} />
      <Select label="Sort" value={filters.sort ?? 'newest'} options={options([['newest', 'Newest'], ['oldest', 'Oldest'], ...(definition.sort ? [definition.sort] : [])])}
        onChange={(event) => changeFilter('sort', event.target.value)} />
      {definition.search && <Input label={`Search by ${definition.search}`} value={search} maxLength={180} onChange={(event) => setSearch(event.target.value)} />}
      {definition.filters.map((field) => input(field, filters[field] ?? '', (value) => changeFilter(field, value), true))}
    </div>
    {result.status === 'error' ? <ErrorState title="Academic records unavailable" message={result.error.message}
      onRetry={reload} /> : <>
      <DataTable caption={definition.title} rows={result.rows} loading={result.status === 'loading'} getRowId={(row) => row._id}
        columns={[...definition.fields.map((field) => ({ key: field, header: labels[field], render: (row) => display(field, row[field]) })),
          { key: 'state', header: 'State', render: (row) => row.archived ? 'Archived' :
            kind === 'exams' ? row.published ? 'Published' : 'Unpublished' : 'Active' }]}
        renderActions={(row) => {
          if (row.archived || row.published) return null
          const subject = row.name ?? row.rollNo ?? definition.fields.map((field) => display(field, row[field])).join(' · ')
          const archive = { label: 'Archive', icon: Archive, onAction: (trigger) => open('archive', row, trigger) }
          const edit = { label: 'Edit', icon: Pencil, disabled: !referenceOptions,
            onAction: (trigger) => open('edit', row, trigger) }
          return <RowActions subject={subject} primary={kind === 'exams' && row.published === false ? [
            { label: 'Publish', icon: Send, onAction: (trigger) => open('publish', row, trigger) }, edit,
          ] : [edit, archive]} secondary={kind === 'exams' && row.published === false ? [archive] : []} />
        }} />
      {result.pagination && <Pagination pagination={result.pagination} onPageChange={setPage} showPageJump />}
    </>}
    <Modal open={Boolean(dialog)} title={publishing ? 'Publish exam results' :
      dialog?.mode === 'archive' ? 'Archive record' : dialog?.mode === 'edit' ? 'Edit record' : 'Add record'}
      onClose={() => { if (!busy) setDialog(null) }} dismissOnBackdrop={!busy} dismissOnEscape={!busy}>
      {dialog && <form className="space-y-3" onSubmit={submit}>
        {publishing && <p>Publish results for <strong>{dialog.record.name}</strong>? The active roster must have at least one student,
          with a valid mark or absence for each. Students and linked parents can then see the results, and marks will be locked.</p>}
        {error && <p role="alert">{error}</p>}
        {related.map((operation) => <div key={operation.operationId}>
          <p role="status">{operation.finding ?? 'The earlier request is pending.'}</p>
          {operation.status === 'uncertain' && <Button type="button" variant="outline" disabled={busy}
            onClick={() => void inspect(operation)}>Check previous outcome</Button>}
        </div>)}
        {related.length > 0 && !matchingPending && !publicationBlocked && <label className="flex gap-2">
          <input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
          I reviewed the unresolved outcome and want to submit a new attempt.
        </label>}
        {(publishing ? [] : dialog.mode === 'archive' ? ['reason'] : fields).map((field) => input(field, values[field] ?? '', (value) => {
          setValues((current) => ({
            ...current,
            ...(current[field] !== value && field === 'sessionId' ? { sectionId: '', subjectId: '', teacherId: '' } : {}),
            ...(current[field] !== value && field === 'sectionId' ? { subjectId: '', teacherId: '' } : {}),
            ...(current[field] !== value && field === 'subjectId' && fields.includes('teacherId') ? { teacherId: '' } : {}),
            [field]: value,
          }))
          setAcknowledged(false)
        }))}
        <Button type="submit" loading={busy} disabled={(needsReferences && !referenceOptions) || matchingPending || publicationBlocked ||
          (related.length > 0 && !acknowledged)}>
          {publishing ? 'Confirm publication' : dialog.mode === 'archive' ? 'Archive' : 'Save record'}
        </Button>
      </form>}
    </Modal>
  </section>
}
