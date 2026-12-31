import { Eye } from 'lucide-react'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { useNavigate } from 'react-router-dom'
import { Button, DataTable, Input, Modal, Pagination, RowActions, Select } from '../../../shared/components/ui/index.js'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { readAssignments, readClasses, createAssignment } from '../api.js'
import { isId, isRecord } from '../dashboard-data.js'
import {
  clearAssignmentCreateRecovery, isCurrentAssignmentCreate, persistAssignmentCreateRecovery, readAssignmentCreateRecovery,
  validateAssignmentFields,
} from '../assignment-data.js'
import TeacherReadError from '../components/TeacherReadError.jsx'
import { useTeacherRead } from '../useTeacherRead.js'

const emptyForm = () => ({ allocation: '', title: '', description: '', maxMarks: '', dueDate: '', status: 'draft' })
const columns = [
  { key: 'title', header: 'Assignment', rowHeader: true, render: ({ title }) => <span className="block min-w-36 [overflow-wrap:anywhere]">{title}</span> },
  { key: 'status', header: 'Status', render: ({ status }) => <span className={`rounded-control px-2 py-1 font-semibold ${status === 'published'
    ? 'bg-scholar-teal text-porcelain' : 'bg-ivory-mist text-royal-midnight'}`}>{status === 'published' ? 'Published' : 'Draft'}</span> },
  { key: 'dueDate', header: 'Due date', render: ({ dueDate }) => <time className="whitespace-nowrap" dateTime={dueDate}>{dueDate}</time> },
  { key: 'maxMarks', header: 'Maximum marks' },
]

function writeMessage(error) {
  if (error?.status === 409) return 'The assignment changed or conflicts with existing submissions. Review the current assignment before making another change.'
  if (error?.status === 403) return 'Your current teacher allocation does not allow this assignment change.'
  if (error?.status === 400) return 'The assignment details were not accepted. Review the highlighted fields and try again.'
  return 'The assignment could not be saved.'
}

function AssignmentCreateForm({ actorId, allocations, creationBlocked, onCreated, onRecoveryStarted, onRecoveryFinished, onRecoveryUncertain }) {
  const [form, setForm] = useState(emptyForm)
  const [errors, setErrors] = useState({})
  const [confirmPublish, setConfirmPublish] = useState(false)
  const [write, setWrite] = useState({ status: 'idle' })
  const pending = useRef(null)
  const cancelPublish = useRef(null)
  useLayoutEffect(() => () => { pending.current = null }, [])
  const pairs = allocations.filter(({ sectionId, subjectId }) => isRecord(sectionId) && isRecord(subjectId) &&
    isId(sectionId._id) && isId(subjectId._id) && sectionId.classId === subjectId.classId)
  const options = pairs.map((row) => ({
    value: `${row.sectionId._id}/${row.subjectId._id}`,
    label: `${row.sectionId.name} — ${row.subjectId.name}`,
  }))
  const selected = pairs.find((row) => `${row.sectionId._id}/${row.subjectId._id}` === form.allocation)

  function update(field) {
    return (event) => {
      setForm((current) => ({ ...current, [field]: event.target.value }))
      setErrors((current) => ({ ...current, [field]: undefined }))
      if (write.status === 'error') setWrite({ status: 'idle' })
    }
  }

  function prepare(event) {
    event.preventDefault()
    const values = {
      sectionId: selected?.sectionId._id,
      subjectId: selected?.subjectId._id,
      title: form.title,
      description: form.description,
      maxMarks: form.maxMarks,
      dueDate: form.dueDate,
      status: form.status,
    }
    const nextErrors = validateAssignmentFields(values)
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length || creationBlocked) return
    if (form.status === 'published') setConfirmPublish(true)
    else void submit(values)
  }

  async function submit(values) {
    if (pending.current || creationBlocked) return
    let marker
    try {
      marker = persistAssignmentCreateRecovery(actorId)
      onRecoveryStarted(marker)
    } catch {
      setWrite({ status: 'error', message: 'The recovery marker could not be stored, so the assignment was not sent. Check browser storage before trying again.' })
      return
    }
    pending.current = marker.attemptId
    const isCurrent = () => pending.current === marker.attemptId && isCurrentAssignmentCreate(actorId, marker)
    setWrite({ status: 'pending' })
    try {
      const assignment = await createAssignment({
        sectionId: selected.sectionId._id,
        subjectId: selected.subjectId._id,
        title: values.title.trim(),
        description: values.description.trim(),
        maxMarks: Number(values.maxMarks),
        dueDate: values.dueDate,
        status: values.status,
      }, actorId)
      if (!isCurrent()) return
      const cleared = clearAssignmentCreateRecovery(actorId, marker)
      onRecoveryFinished(marker, cleared)
      setWrite({ status: 'idle' })
      setConfirmPublish(false)
      onCreated(assignment)
    } catch (error) {
      if (!isCurrent()) return
      setConfirmPublish(false)
      if (error?.definitive) {
        const cleared = clearAssignmentCreateRecovery(actorId, marker)
        onRecoveryFinished(marker, cleared)
        setWrite({ status: 'error', message: writeMessage(error) })
      } else {
        setWrite({ status: 'idle' })
        onRecoveryUncertain(marker)
      }
    } finally {
      if (pending.current === marker.attemptId) pending.current = null
    }
  }

  return (
    <section aria-labelledby="assignment-create-heading" className="space-y-4 rounded-card border border-silver-linen bg-porcelain p-4 sm:p-6">
      <h2 id="assignment-create-heading" tabIndex={-1} className="scroll-mt-4 text-xl font-semibold">Create assignment</h2>
      {options.length ? (
        <form onSubmit={prepare} className="space-y-4">
          <div className="grid min-w-0 gap-4 md:grid-cols-2">
            <Select label="Authorized section and subject" options={options} value={form.allocation} onChange={update('allocation')}
              placeholder="Select an allocation" required disabled={creationBlocked || write.status === 'pending'}
              error={errors.sectionId} />
            <Input label="Title" value={form.title} onChange={update('title')} maxLength={180} required
              disabled={creationBlocked || write.status === 'pending'} error={errors.title} />
            <Input label="Maximum marks" type="number" min="1" max="100000000" step="1" value={form.maxMarks}
              onChange={update('maxMarks')} required disabled={creationBlocked || write.status === 'pending'} error={errors.maxMarks} />
            <Input label="Due date" type="date" value={form.dueDate} onChange={update('dueDate')} required
              disabled={creationBlocked || write.status === 'pending'} error={errors.dueDate} />
            <Select label="Initial status" options={[{ value: 'draft', label: 'Draft' }, { value: 'published', label: 'Published' }]}
              value={form.status} onChange={update('status')} disabled={creationBlocked || write.status === 'pending'} error={errors.status} />
          </div>
          <label className="block space-y-2 text-sm font-semibold text-royal-midnight" htmlFor="assignment-description">
            <span>Description</span>
            <textarea id="assignment-description" className="portal-field min-h-28 w-full" value={form.description}
              onChange={update('description')} maxLength={2000} required disabled={creationBlocked || write.status === 'pending'}
              aria-invalid={Boolean(errors.description)} aria-describedby={errors.description ? 'assignment-description-error' : undefined} />
            {errors.description && <span id="assignment-description-error" className="block font-normal text-error">{errors.description}</span>}
          </label>
          {write.status === 'error' && <p role="alert" className="text-sm text-error">{write.message}</p>}
          <Button type="submit" loading={write.status === 'pending'} disabled={creationBlocked || write.status === 'pending'}>
            {form.status === 'published' ? 'Create and publish' : 'Create draft'}
          </Button>
        </form>
      ) : <EmptyState title="No authorized subject allocations" description="An active section and subject allocation is required to create an assignment." />}

      <Modal open={confirmPublish} onClose={() => setConfirmPublish(false)} title="Publish assignment?" initialFocusRef={cancelPublish}
        description="Eligible students in this section will be notified when the published assignment is created."
        dismissOnEscape={write.status !== 'pending'} dismissOnBackdrop={write.status !== 'pending'}
        footer={<>
          <Button ref={cancelPublish} variant="outline" disabled={creationBlocked || write.status === 'pending'} onClick={() => setConfirmPublish(false)}>Cancel</Button>
          <Button loading={write.status === 'pending'} disabled={creationBlocked || write.status === 'pending'} onClick={() => void submit({ ...form })}>Confirm publish</Button>
        </>}>
        <p className="text-sm">This creates the assignment as published. The notification is sent by the server.</p>
      </Modal>
    </section>
  )
}

function AssignmentList({ teacherId }) {
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const [limit, setLimit] = useState(25)
  const listRead = useCallback((signal) => readAssignments({ page, limit }, signal), [page, limit])
  const assignments = useTeacherRead(listRead)
  const allocationRead = useCallback((signal) => readClasses(signal), [])
  const allocations = useTeacherRead(allocationRead)
  const [recovery, setRecovery] = useState(() => readAssignmentCreateRecovery(teacherId))

  const recoveryReconciled = recovery?.kind === 'unresolved' && recovery.phase !== 'pending' &&
    assignments.status === 'ready' &&
    (recovery.requiredAttempt === null || assignments.attempt >= recovery.requiredAttempt)

  function recoveryStarted(marker) {
    setRecovery({ kind: 'unresolved', marker, phase: 'pending', requiredAttempt: null })
  }

  function recoveryNeedsReview(marker) {
    setRecovery({ kind: 'unresolved', marker, phase: 'unresolved', requiredAttempt: (assignments.attempt ?? 0) + 1 })
    assignments.retry()
  }

  function recoveryFinished(marker, cleared) {
    if (cleared) {
      setRecovery(null)
      return
    }
    recoveryNeedsReview(marker)
  }

  function acknowledgeRecovery() {
    if (recovery?.kind !== 'unresolved' || !recoveryReconciled) return
    if (clearAssignmentCreateRecovery(teacherId, recovery.marker)) setRecovery(null)
    else {
      setRecovery(readAssignmentCreateRecovery(teacherId) ?? { kind: 'unavailable' })
      assignments.retry()
    }
  }

  return (
    <section aria-labelledby="teacher-assignments-heading" className="min-w-0 max-w-6xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 id="teacher-assignments-heading" className="text-2xl font-semibold text-royal-midnight sm:text-3xl">Assignments</h1>
          <p className="mt-2 text-sm text-accessible-muted">Manage your assignments and review student submissions.</p></div>
        {assignments.status === 'ready' && allocations.status === 'ready' && (
          <a href="#assignment-create-heading" className="rounded-control bg-royal-midnight px-4 py-2 text-sm font-semibold text-porcelain">
            New assignment
          </a>
        )}
      </header>
      {assignments.status === 'error' ? <TeacherReadError resource="assignments" error={assignments.error} onRetry={assignments.retry} /> :
        assignments.status === 'loading' ? <LoadingState label="Loading assignments…" /> : assignments.data.rows.length === 0 ?
          <EmptyState title="No assignments" description="Create a draft or publish an assignment for an authorized subject allocation." /> : (
            <>
              <DataTable caption="Teacher assignments" columns={columns} rows={assignments.data.rows} getRowId={(row) => row._id}
                renderActions={(row) => <RowActions subject={row.title} primary={[
                  { label: 'View assignment', icon: Eye, onAction: () => navigate(`/teacher/assignments/${row._id}`) },
                ]} />} />
              <Pagination pagination={assignments.data.pagination} onPageChange={setPage}
                onPageSizeChange={(size) => { setLimit(size); setPage(1) }} label="Assignment pagination" showPageJump />
            </>
          )}
      {assignments.status === 'error' && <p role="alert" className="text-sm text-error">
        Creation remains blocked until the authorized assignment list refreshes successfully. Retry the list before starting another assignment.
      </p>}
      {recovery?.kind === 'unavailable' && <p role="alert" className="text-sm text-error">
        Creation is blocked because the recovery marker cannot be read or cleared safely. Do not retry until browser storage is available.
      </p>}
      {recovery?.kind === 'unresolved' && <div className="space-y-2 rounded-card border border-error/30 p-4">
        <p role="alert" className="text-sm text-error">
          A previous creation request may still have succeeded. The authorized list refresh does not prove it failed. Review the current list and explicitly acknowledge the risk before another creation.
        </p>
        {recoveryReconciled && <Button type="button" variant="outline" onClick={acknowledgeRecovery}>
          I reviewed the assignments list; allow another creation
        </Button>}
      </div>}
      {assignments.status === 'ready' && (allocations.status === 'loading' ? <LoadingState label="Loading authorized allocations…" /> : allocations.status === 'error' ?
        <TeacherReadError resource="authorized allocations" error={allocations.error} onRetry={allocations.retry} /> :
        <AssignmentCreateForm key={teacherId} actorId={teacherId} allocations={allocations.data}
          creationBlocked={Boolean(recovery)} onRecoveryStarted={recoveryStarted} onRecoveryFinished={recoveryFinished}
          onRecoveryUncertain={recoveryNeedsReview} onCreated={(assignment) => navigate(`/teacher/assignments/${assignment._id}`)} />)}
    </section>
  )
}

export default function AssignmentsPage() {
  const teacherId = useSelector((state) => state.auth.user.id)
  return <AssignmentList key={teacherId} teacherId={teacherId} />
}
