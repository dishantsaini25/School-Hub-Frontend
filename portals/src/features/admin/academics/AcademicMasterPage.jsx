import { useEffect, useMemo, useState } from 'react'
import { Archive, Pencil, Plus } from 'lucide-react'
import { Button } from '../../../shared/components/ui/Button.jsx'
import { DataTable } from '../../../shared/components/ui/DataTable.jsx'
import { Input } from '../../../shared/components/ui/Input.jsx'
import { Modal } from '../../../shared/components/ui/Modal.jsx'
import { Pagination } from '../../../shared/components/ui/Pagination.jsx'
import { Select } from '../../../shared/components/ui/Select.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { listAllMasterRecords, listAllTeachers, listMasterRecords, saveMasterRecord, archiveMasterRecord } from './api.js'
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
  const definition = definitions[kind]
  const [page, setPage] = useState(1)
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState({ status: 'loading', rows: [], pagination: null, references: {} })
  const [dialog, setDialog] = useState(null)
  const [values, setValues] = useState({})
  const [reason, setReason] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    let current = true
    async function load() {
      setResult((previous) => ({ ...previous, status: 'loading' }))
      try {
        const [list, references] = await Promise.all([
          listMasterRecords(kind, { page, limit, signal: controller.signal }),
          kind === 'sections'
            ? Promise.all([
              listAllMasterRecords('sessions', controller.signal),
              listAllMasterRecords('classes', controller.signal),
              listAllTeachers(controller.signal),
            ]).then(([sessions, classes, teachers]) => ({ sessions, classes, teachers }))
            : kind === 'subjects'
              ? listAllMasterRecords('classes', controller.signal).then((classes) => ({ classes }))
              : Promise.resolve({}),
        ])
        if (current && !controller.signal.aborted)
          setResult({ status: 'ready', rows: list.rows, pagination: list.pagination, references })
      } catch (error) {
        if (current && !controller.signal.aborted && !ignored(error)) setResult({ status: 'error', error })
      }
    }
    void load()
    return () => { current = false; controller.abort() }
  }, [kind, page, attempt])

  const classOptions = useMemo(() => (result.references.classes ?? []).map((row) => ({ value: row._id, label: row.name })), [result.references.classes])
  const sessionOptions = useMemo(() => (result.references.sessions ?? []).map((row) => ({
    value: row._id, label: `${row.name}${row.isCurrent ? ' · Current' : ''}`,
  })), [result.references.sessions])
  const teacherOptions = useMemo(() => (result.references.teachers ?? []).map((row) => ({ value: row._id, label: row.name })), [result.references.teachers])

  function closeDialog() {
    if (saving) return
    setDialog(null)
    setFieldErrors({})
    setFormError('')
    setReason('')
  }

  function openEditor(record = null) {
    setDialog({ mode: record ? 'edit' : 'create', record })
    setValues(initialMasterValues(kind, record ?? {}))
    setFieldErrors({})
    setFormError('')
  }

  function openArchive(record) {
    setDialog({ mode: 'archive', record })
    setReason('')
    setFormError('')
  }

  function refreshAfterMutation(message) {
    setDialog(null)
    setPage(1)
    setNotice(message)
    setAttempt((value) => value + 1)
  }

  async function submit(event) {
    event.preventDefault()
    setFieldErrors({})
    setFormError('')
    if (dialog.mode === 'archive') {
      const cleanReason = reason.trim()
      if (!cleanReason || cleanReason.length > 180) {
        setFieldErrors({ reason: 'Enter an archive reason of 1 to 180 characters.' })
        return
      }
      setSaving(true)
      try {
        await archiveMasterRecord(kind, dialog.record._id, cleanReason)
        refreshAfterMutation(`${definition.singular} archived.`)
      } catch (error) {
        if (!ignored(error)) setFormError(error.message)
      } finally { setSaving(false) }
      return
    }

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
    setSaving(true)
    try {
      await saveMasterRecord(kind, validation.payload, dialog.mode === 'edit' ? dialog.record._id : undefined)
      refreshAfterMutation(`${definition.singular} ${dialog.mode === 'edit' ? 'updated' : 'created'}.`)
    } catch (error) {
      if (!ignored(error)) {
        setFormError(error.message)
        setFieldErrors(error.fieldErrors ?? {})
      }
    } finally { setSaving(false) }
  }

  function update(field, value) { setValues((current) => ({ ...current, [field]: value })) }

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
    { key: 'teacher', header: 'Class teacher', render: (row) => displayReference(result.references.teachers ?? [], row.classTeacherId) },
  ] : [
    { key: 'name', header: 'Subject', rowHeader: true },
    { key: 'code', header: 'Code' },
    { key: 'class', header: 'Class', render: (row) => displayReference(result.references.classes ?? [], row.classId) },
  ]

  if (!definition) return <ErrorState title="Academic screen unavailable" message="This academic record type is not supported." />
  if (result.status === 'error') return <ErrorState title={`Unable to load ${definition.title.toLowerCase()}`} message={result.error.message} onRetry={() => setAttempt((value) => value + 1)} />

  const editing = dialog?.mode === 'edit'
  const formTitle = `${editing ? 'Edit' : 'Create'} ${definition.singular}`
  const dependentUnavailable = kind === 'sections' && (!sessionOptions.length || !classOptions.length || !teacherOptions.length) ||
    kind === 'subjects' && !classOptions.length

  return (
    <section className="min-w-0 space-y-5" aria-labelledby="academic-master-heading">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="academic-master-heading" className="text-3xl font-semibold">{definition.title}</h1>
          <p className="mt-2 text-accessible-muted">Manage academic master records.</p>
        </div>
        <Button onClick={() => openEditor()} leadingIcon={<Plus className="size-4" />}>
          Add {definition.singular}
        </Button>
      </header>
      {notice && <p role="status" className="rounded-control border border-success/30 bg-porcelain p-3 text-sm">{notice}</p>}
      {result.status === 'loading' ? (
        <DataTable caption={`${definition.title} list`} columns={columns} rows={[]} loading />
      ) : (
        <>
          <DataTable
            caption={`${definition.title} list`}
            columns={columns}
            rows={result.rows}
            getRowId={(row) => row._id}
            emptyTitle={`No ${definition.title.toLowerCase()} yet`}
            emptyDescription={`Add a ${definition.singular} to begin managing academic records.`}
            renderActions={(row) => (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => openEditor(row)} leadingIcon={<Pencil className="size-4" />}>Edit</Button>
                <Button variant="destructive" size="sm" disabled={kind === 'sessions' && row.isCurrent}
                  title={kind === 'sessions' && row.isCurrent ? 'The current session cannot be archived.' : undefined}
                  onClick={() => openArchive(row)} leadingIcon={<Archive className="size-4" />}>Archive</Button>
              </div>
            )}
          />
          <Pagination pagination={result.pagination} onPageChange={setPage} onPageSizeChange={undefined} label={`${definition.title} pages`} />
        </>
      )}

      <Modal
        open={Boolean(dialog)}
        onClose={closeDialog}
        title={dialog?.mode === 'archive' ? `Archive ${definition.singular}` : formTitle}
        description={dialog?.mode === 'archive'
          ? 'Archiving is blocked while active academic records depend on this item. Enter a reason to continue.'
          : `Use the supported fields for this ${definition.singular}.`}
        dismissOnEscape={!saving}
        dismissOnBackdrop={!saving}
        footer={dialog && <>
          <Button variant="outline" onClick={closeDialog} disabled={saving}>Cancel</Button>
          <Button type="submit" form="academic-master-form" variant={dialog.mode === 'archive' ? 'destructive' : 'primary'} loading={saving}>
            {dialog.mode === 'archive' ? 'Archive' : editing ? 'Save changes' : 'Create'}
          </Button>
        </>}
      >
        {dialog && (
          <form id="academic-master-form" className="space-y-4" onSubmit={submit} noValidate>
            {formError && <p role="alert" className="rounded-control border border-error/30 p-3 text-sm text-error">{formError}</p>}
            {dialog.mode === 'archive' ? (
              <Input label="Archive reason" required maxLength={180} value={reason} error={fieldErrors.reason}
                onChange={(event) => setReason(event.target.value)} autoComplete="off" />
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
                  <Select label="Class teacher" required value={values.classTeacherId} error={fieldErrors.classTeacherId}
                    placeholder="Choose a teacher" options={teacherOptions} onChange={(event) => update('classTeacherId', event.target.value)} />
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
