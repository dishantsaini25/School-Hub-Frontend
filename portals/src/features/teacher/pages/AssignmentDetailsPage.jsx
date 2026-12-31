import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Button, Input, Modal } from '../../../shared/components/ui/index.js'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { archiveAssignment, gradeSubmission, readAssignment, readAssignmentSubmissions, readClasses, readClassNames, updateAssignment } from '../api.js'
import { validAllocationPairs } from '../academic-data.js'
import { changedAssignmentFields, validateAssignmentFields, validateGradingFields } from '../assignment-data.js'
import { isDenial } from '../communication-data.js'
import TeacherReadError from '../components/TeacherReadError.jsx'
import { useTeacherRead } from '../useTeacherRead.js'

function writeMessage(error) {
  if (error?.status === 409) return error.message || 'This request conflicts with the current assignment state.'
  if (error?.status === 403) return 'Your current teacher allocation does not allow this assignment change.'
  if (error?.status === 401 || error?.status === 404) return 'The assignment or its academic scope is unavailable. Recheck access before trying again.'
  if (error?.status === 400) return 'The assignment details were not accepted. Review the highlighted fields and try again.'
  return 'The assignment could not be saved.'
}

function AssignmentEditor({ assignment, actorId, submissionsKnown, hasSubmissions, onSaved, onBegin, blocked }) {
  const [form, setForm] = useState({ title: assignment.title, description: assignment.description,
    maxMarks: String(assignment.maxMarks), dueDate: assignment.dueDate })
  const [errors, setErrors] = useState({})
  const [saving, setSaving] = useState(false)
  const lock = useRef(false)

  function update(field) {
    return (event) => {
      setForm((current) => ({ ...current, [field]: event.target.value }))
      setErrors((current) => ({ ...current, [field]: undefined }))
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (lock.current || blocked || !onBegin()) return
    const nextErrors = validateAssignmentFields({ ...form, maxMarks: form.maxMarks }, { includeScope: false })
    setErrors(nextErrors)
    const changes = changedAssignmentFields(assignment, form)
    if (Object.keys(nextErrors).length || !Object.keys(changes).length) {
      onSaved(null, { definitive: true, status: 400 })
      return
    }
    if (!submissionsKnown && Object.hasOwn(changes, 'maxMarks')) {
      setErrors({ maxMarks: 'Load the submission list before changing maximum marks.' })
      onSaved(null, { definitive: true, status: 400 })
      return
    }
    if (hasSubmissions) delete changes.maxMarks
    if (!Object.keys(changes).length) {
      onSaved(null, { definitive: true, status: 400 })
      return
    }
    lock.current = true
    setSaving(true)
    try {
      const updated = await updateAssignment(assignment._id, changes, assignment, actorId)
      onSaved(updated)
    } catch (error) {
      onSaved(null, error)
    } finally {
      lock.current = false
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-card border border-silver-linen bg-porcelain p-4 sm:p-6">
      <h2 className="text-xl font-semibold">Edit assignment</h2>
      {hasSubmissions && <p className="text-sm text-accessible-muted">Maximum marks cannot be changed after submissions exist. Other assignment details remain editable.</p>}
      {!submissionsKnown && <p className="text-sm text-accessible-muted">Submission status is not confirmed. Maximum marks editing is unavailable until submissions load.</p>}
      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <Input label="Title" value={form.title} onChange={update('title')} maxLength={180} required disabled={saving || blocked} error={errors.title} />
        <Input label="Maximum marks" type="number" min="1" max="100000000" step="1" value={form.maxMarks}
          onChange={update('maxMarks')} required disabled={saving || blocked || !submissionsKnown || hasSubmissions} error={errors.maxMarks} />
        <Input label="Due date" type="date" value={form.dueDate} onChange={update('dueDate')} required disabled={saving || blocked} error={errors.dueDate} />
      </div>
      <label htmlFor="assignment-edit-description" className="block space-y-2 text-sm font-semibold text-royal-midnight">
        <span>Description</span>
        <textarea id="assignment-edit-description" className="portal-field min-h-28 w-full" value={form.description}
          onChange={update('description')} maxLength={2000} required disabled={saving || blocked}
          aria-invalid={Boolean(errors.description)} aria-describedby={errors.description ? 'assignment-edit-description-error' : undefined} />
        {errors.description && <span id="assignment-edit-description-error" className="block font-normal text-error">{errors.description}</span>}
      </label>
      <Button type="submit" loading={saving} disabled={blocked || !submissionsKnown && form.maxMarks !== String(assignment.maxMarks)}>
        Save permitted edits
      </Button>
    </form>
  )
}

function SubmissionGrade({ submission, maxMarks, submissionsRead, onRefresh, onUnresolvedChange, scopeReady }) {
  const [marks, setMarks] = useState('')
  const [feedback, setFeedback] = useState('')
  const [validationError, setValidationError] = useState('')
  const [write, setWrite] = useState({ status: 'idle' })
  const lock = useRef(false)
  const graded = submission.marks !== undefined || submission.feedback !== undefined
  const readReady = write.status === 'awaiting' && submissionsRead.attempt >= write.targetAttempt &&
    submissionsRead.status === 'ready'
  const readConfirmed = scopeReady && readReady && graded
  const readFailed = write.status === 'awaiting' && submissionsRead.attempt >= write.targetAttempt &&
    submissionsRead.status === 'error'
  useEffect(() => {
    if (readConfirmed) onUnresolvedChange(submission._id, submission.studentId.name, false)
  }, [onUnresolvedChange, readConfirmed, submission._id, submission.studentId.name])

  async function submit(event) {
    event.preventDefault()
    if (lock.current || !scopeReady || graded || (write.status === 'awaiting' && !write.acknowledged)) return
    let payload
    try {
      payload = write.status === 'awaiting' && write.acknowledged ? write.payload :
        validateGradingFields(marks.trim() === '' ? Number.NaN : Number(marks), feedback, maxMarks)
    } catch {
      setValidationError('Enter whole-number marks within the assignment maximum and feedback of 1 to 2000 characters.')
      return
    }
    const retryingUnresolvedGrade = write.status === 'awaiting' && write.acknowledged
    const unresolvedWrite = write
    lock.current = true
    onUnresolvedChange(submission._id, submission.studentId.name, true)
    setValidationError('')
    setWrite({ status: 'pending' })
    let outcome = 'success'
    try {
      await gradeSubmission(submission._id, payload.marks, payload.feedback)
    } catch (error) {
      if (error?.definitive && error.status !== 409) {
        if (retryingUnresolvedGrade) {
          setWrite({ ...unresolvedWrite, acknowledged: false, retryMessage: error.message,
            targetAttempt: (submissionsRead.attempt ?? 0) + 1 })
          onRefresh(error)
        } else {
          setWrite({ status: 'error', message: error.message })
          onUnresolvedChange(submission._id, submission.studentId.name, false)
          if (isDenial(error)) onRefresh(error)
        }
        lock.current = false
        return
      }
      outcome = error?.status === 409 ? 'conflict' : 'uncertain'
    }
    setWrite({ status: 'awaiting', payload, outcome,
      targetAttempt: (submissionsRead.attempt ?? 0) + 1, acknowledged: false })
    onRefresh()
    lock.current = false
  }

  function retryRead() {
    setWrite((current) => ({ ...current, targetAttempt: (submissionsRead.attempt ?? 0) + 1, acknowledged: false }))
    onRefresh()
  }

  function acknowledgeRetry() {
    if (write.status === 'awaiting' && readReady && !graded) {
      setWrite((current) => ({ ...current, acknowledged: true }))
    }
  }

  const gradeMatches = graded && submission.marks === write.payload?.marks && submission.feedback === write.payload?.feedback
  if (!scopeReady) return null
  return (
    <article className="min-w-0 space-y-3 rounded-card border border-silver-linen bg-porcelain p-4 [overflow-wrap:anywhere]">
      <h3 className="break-words text-lg font-semibold">{submission.studentId.name}</h3>
      <p className="inline-flex rounded-control bg-ivory-mist px-2 py-1 text-sm font-medium text-royal-midnight">{submission.isLate ? 'Submitted late' : 'Submitted on time'}</p>
      <p className="whitespace-pre-wrap break-words">{submission.text}</p>
      {graded ? (
        <div className="space-y-1">
          <p className="font-medium">Marks: {submission.marks ?? 'Unavailable'} / {maxMarks}</p>
          {submission.feedback !== undefined && <p className="whitespace-pre-wrap text-sm">Feedback: {submission.feedback}</p>}
          {readConfirmed && <p role="status">{!gradeMatches || write.outcome === 'conflict'
            ? 'This submission is already graded. The saved result is shown above.'
            : write.outcome === 'uncertain'
              ? 'Current server values match the attempted changes. The outcome of the earlier request remains unknown.'
              : 'Grade saved and confirmed.'}</p>}
        </div>
      ) : (
        <form className="space-y-3" noValidate onSubmit={submit}>
          <h4 className="font-semibold">Grade submission · maximum {maxMarks}</h4>
          <Input label={`Marks for ${submission.studentId.name}`} type="number" min="0" max={maxMarks} step="1"
            value={marks} onChange={(event) => { setMarks(event.target.value); setValidationError('') }}
            disabled={!scopeReady || write.status === 'pending' || write.status === 'awaiting'}
            aria-invalid={Boolean(validationError)} aria-describedby={validationError ? `grade-error-${submission._id}` : undefined} required />
          <label htmlFor={`grade-feedback-${submission._id}`} className="block space-y-2 text-sm font-semibold">
            <span>Feedback for {submission.studentId.name}</span>
            <textarea id={`grade-feedback-${submission._id}`} className="portal-field min-h-24 w-full" maxLength={2000}
              value={feedback} onChange={(event) => { setFeedback(event.target.value); setValidationError('') }}
              aria-invalid={Boolean(validationError)} aria-describedby={validationError ? `grade-error-${submission._id}` : undefined}
              disabled={!scopeReady || write.status === 'pending' || write.status === 'awaiting'} required />
          </label>
          {write.status === 'error' && <p role="alert" className="text-sm text-error">{write.message}</p>}
          {write.status === 'awaiting' && !readConfirmed && <div className="space-y-2">
            {write.retryMessage && <p role="alert" className="text-sm text-error">The retry was rejected. The earlier grading attempt remains unresolved, so another fresh submissions read is required before retrying.</p>}
            <p role={readFailed ? 'alert' : 'status'} className="text-sm text-error">
              {readFailed ? 'The grading outcome could not be checked. The grade may already have been saved.' : readReady ?
                'The refreshed list does not show a grade, but the earlier write outcome remains inconclusive.' :
                'Refreshing authorized submissions to verify the grading outcome. No automatic retry was made.'}
            </p>
            {readFailed && <Button variant="outline" type="button" onClick={retryRead}>Refresh submissions</Button>}
            {readReady && !write.acknowledged && <Button variant="outline" type="button" onClick={acknowledgeRetry}>
              Acknowledge grading retry risk
            </Button>}
            {write.acknowledged && <p role="status">Retry risk acknowledged. Select Retry grading to deliberately retry the same values.</p>}
          </div>}
          {validationError && <p id={`grade-error-${submission._id}`} role="alert" className="text-sm text-error">{validationError}</p>}
          <Button type="submit" loading={write.status === 'pending'} disabled={!scopeReady || write.status === 'pending' ||
            write.status === 'awaiting' && (!write.acknowledged || graded)}>
            {write.status === 'awaiting' ? 'Retry grading' : 'Save grade'}
          </Button>
        </form>
      )}
    </article>
  )
}

function AssignmentDetails({ id, actorId }) {
  const navigate = useNavigate()
  const assignmentRead = useCallback((signal) => readAssignment(id, signal), [id])
  const [submissionCache, setSubmissionCache] = useState({ id, rows: [] })
  const [submissionsAccessWasDenied, setSubmissionsAccessWasDenied] = useState(false)
  const [unresolvedGrades, setUnresolvedGrades] = useState({})
  const submissionRead = useCallback(async (signal) => {
    try {
      const rows = await readAssignmentSubmissions(id, signal)
      if (!signal.aborted) setSubmissionCache({ id, rows })
      return rows
    } catch (error) {
      if (!signal.aborted && isDenial(error)) setSubmissionsAccessWasDenied(true)
      throw error
    }
  }, [id])
  const assignment = useTeacherRead(assignmentRead)
  const submissions = useTeacherRead(submissionRead)
  const allocations = useTeacherRead(readClasses)
  const classNames = useTeacherRead(readClassNames)
  const [publishOpen, setPublishOpen] = useState(false)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const publishCancel = useRef(null)
  const archiveReasonInput = useRef(null)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState('')
  const [write, setWrite] = useState({ status: 'idle' })
  const [reconciliation, setReconciliation] = useState(null)
  const [authorizationRecheck, setAuthorizationRecheck] = useState(null)
  const lock = useRef(false)
  const active = useRef(false)
  useLayoutEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  const record = assignment.status === 'ready' ? assignment.data : null
  const readsReady = (required) => assignment.status === 'ready' && submissions.status === 'ready' &&
    assignment.attempt >= required.assignmentAttempt && submissions.attempt >= required.submissionAttempt
  // Retire completed read cycles before a later operation can change either attempt.
  if (reconciliation && readsReady(reconciliation)) setReconciliation(null)
  if (authorizationRecheck && readsReady(authorizationRecheck)) setAuthorizationRecheck(null)
  const reconciliationFailed = Boolean(reconciliation) && (assignment.status === 'error' || submissions.status === 'error')
  const reconciliationLoading = Boolean(reconciliation) && !reconciliationFailed
  const submissionsKnown = submissions.status === 'ready'
  // Once denied, only a ready result from the current submissions read can show the editor.
  const awaitingSubmissionAccess = submissionsAccessWasDenied && !submissionsKnown
  const scopeReady = Boolean(record) && submissionsKnown && !authorizationRecheck
  const allocation = scopeReady && allocations.status === 'ready' ? validAllocationPairs(allocations.data).find(({ sectionId, subjectId }) =>
    record.sectionId === sectionId._id && record.subjectId === subjectId._id) : null
  const blocked = !scopeReady || write.status === 'pending' || write.status === 'uncertain' || Boolean(reconciliation)
  const updateUnresolvedGrade = useCallback((submissionId, studentName, pending) => {
    setUnresolvedGrades((current) => {
      if (!pending && !Object.hasOwn(current, submissionId)) return current
      if (!pending) {
        const next = { ...current }
        delete next[submissionId]
        return next
      }
      return { ...current, [submissionId]: studentName }
    })
  }, [])

  function refreshReads() {
    const next = {
      assignmentAttempt: (assignment.attempt ?? 0) + 1,
      submissionAttempt: (submissions.attempt ?? 0) + 1,
    }
    assignment.retry()
    submissions.retry()
    return next
  }

  function retryReconciliation() {
    setReconciliation(refreshReads())
  }

  function recheckAuthorization() {
    setAuthorizationRecheck(refreshReads())
  }

  function invalidateAssignmentAccess() {
    setPublishOpen(false)
    setArchiveOpen(false)
    recheckAuthorization()
  }

  function recheckAfterFailure(error) {
    if (isDenial(error)) invalidateAssignmentAccess()
    if (error?.definitive && error.status === 409) {
      setPublishOpen(false)
      setArchiveOpen(false)
      retryReconciliation()
    }
  }

  function refreshGrade(error) {
    if (isDenial(error)) invalidateAssignmentAccess()
    else submissions.retry()
  }

  async function mutate(work, onSuccess) {
    if (lock.current || blocked) return
    lock.current = true
    setWrite({ status: 'pending' })
    try {
      const result = await work()
      if (!active.current) return
      setWrite({ status: 'idle' })
      onSuccess(result)
    } catch (error) {
      if (!active.current) return
      setWrite(error?.definitive ? { status: 'error', message: writeMessage(error) }
        : { status: 'uncertain', message: 'The write outcome is unconfirmed. No automatic retry was made. Reload the assignment and verify its current state before trying another change.' })
      recheckAfterFailure(error)
    } finally {
      lock.current = false
    }
  }

  function refreshAfterEdit(updated, error) {
    if (!active.current) return
    lock.current = false
    if (error) {
      if (error?.definitive) {
        setWrite({ status: 'error', message: writeMessage(error) })
      } else {
        setWrite({ status: 'uncertain', message: 'The write outcome is unconfirmed. No automatic retry was made. Reload the assignment and verify its current state before trying another change.' })
      }
      recheckAfterFailure(error)
      return
    }
    setWrite({ status: 'idle' })
    assignment.retry()
    submissions.retry()
  }

  function beginEdit() {
    if (lock.current || blocked) return false
    lock.current = true
    setWrite({ status: 'pending' })
    return true
  }

  async function confirmArchive() {
    const clean = reason.trim()
    if (!clean || clean.length > 180) {
      setReasonError('Enter an archive reason between 1 and 180 characters.')
      return
    }
    await mutate(() => archiveAssignment(id, clean, record, actorId), () => navigate('/teacher/assignments', { replace: true }))
  }

  const cachedRows = submissionCache.id === id ? submissionCache.rows : []
  const rows = submissionsKnown ? submissions.data : cachedRows
  const hasSubmissions = rows.length > 0
  const missingGradeReconciliations = Object.entries(unresolvedGrades).filter(([submissionId]) =>
    scopeReady && !rows.some(({ _id }) => _id === submissionId))
  const retryRead = (read) => authorizationRecheck ? recheckAuthorization : reconciliationFailed ? retryReconciliation : read.retry
  const retryLabel = authorizationRecheck ? undefined : reconciliationFailed ? 'Retry reconciliation' : undefined

  return (
    <section aria-labelledby={record && !authorizationRecheck ? 'teacher-assignment-detail-heading' : undefined} className="min-w-0 max-w-5xl space-y-6">
      {record && !authorizationRecheck && <>
        <header className="space-y-2">
          <Link className="text-sm font-medium text-scholar-teal underline" to="/teacher/assignments">Back to assignments</Link>
          <h1 id="teacher-assignment-detail-heading" className="text-2xl font-semibold text-royal-midnight [overflow-wrap:anywhere] sm:text-3xl">{record.title}</h1>
          <p className="text-sm text-accessible-muted">{record.status === 'published' ? 'Published' : 'Draft'} · Due {record.dueDate} · Maximum marks {record.maxMarks}</p>
        </header>
        <p className="whitespace-pre-wrap rounded-card border border-silver-linen bg-porcelain p-4 [overflow-wrap:anywhere] sm:p-6">{record.description}</p>
      </>}
      {write.status === 'error' && <p role="alert" className="text-sm text-error">{write.message}</p>}
      {write.status === 'uncertain' && <p role="alert" className="text-sm text-error">{write.message}</p>}
      {reconciliationFailed && <div className="space-y-2" role="alert">
        <p className="text-sm text-error">The assignment could not be reconciled. Editing remains blocked until both assignment and submission data refresh successfully.</p>
      </div>}
      {Object.keys(unresolvedGrades).length > 0 && !scopeReady && <p role="alert" className="text-sm text-error">
        A grading outcome remains unresolved. Protected submission details are hidden until an authorized submissions read succeeds.
      </p>}
      {missingGradeReconciliations.map(([submissionId]) => <p key={submissionId} role="alert" className="text-sm text-error">
        A grading outcome remains unresolved, but the submission is no longer in the active authorized list. No retry is available from this view.
      </p>)}
      {scopeReady && <div className="flex flex-wrap gap-3">
        {record.status === 'draft' && <Button onClick={() => setPublishOpen(true)} disabled={blocked}>Publish assignment</Button>}
        <Button variant="destructive" onClick={() => setArchiveOpen(true)} disabled={blocked}>Archive assignment</Button>
      </div>}

      {(record && !authorizationRecheck && !awaitingSubmissionAccess && (submissionsKnown || reconciliationLoading || reconciliationFailed)) &&
        <AssignmentEditor key={record._id + '/' + record.updatedAt + '/' + assignment.attempt + '/' + submissions.attempt} assignment={record} actorId={actorId} submissionsKnown={submissionsKnown}
          hasSubmissions={hasSubmissions} blocked={blocked} onBegin={beginEdit} onSaved={refreshAfterEdit} />}

      {assignment.status === 'loading' && <LoadingState label={reconciliationLoading ? 'Refreshing assignment and submissions…' : 'Loading assignment…'} page />}
      {assignment.status === 'error' && <TeacherReadError resource="assignment" error={assignment.error}
        onRetry={retryRead(assignment)} retryLabel={retryLabel} />}
      {authorizationRecheck && (assignment.status === 'error' || submissions.status === 'error') &&
        <Button variant="outline" type="button" onClick={recheckAuthorization}>Recheck submission access</Button>}
      <section aria-labelledby="assignment-submissions-heading" className="space-y-3">
        <h2 id="assignment-submissions-heading" className="text-xl font-semibold">Student submissions</h2>
        {submissions.status === 'loading' && <LoadingState label="Loading authorized submissions…" />}
        {submissions.status === 'error' && <TeacherReadError resource="assignment submissions" error={submissions.error}
          onRetry={retryRead(submissions)} retryLabel={retryLabel} />}
        {!authorizationRecheck && submissions.error?.status === 403 && <Button variant="outline" type="button"
          onClick={retryRead(submissions)}>Recheck submission access</Button>}
        <div hidden={!scopeReady} aria-hidden={!scopeReady}>
          {scopeReady && <p className="mb-3 text-sm [overflow-wrap:anywhere]">
            <span className="font-semibold">{record.title}</span>
            {allocation && <span className="text-accessible-muted"> · {[
              classNames.data?.get(allocation.sectionId.classId), allocation.sectionId.name, allocation.subjectId.name,
            ].filter(Boolean).join(' · ')}</span>}
          </p>}
          {rows.length === 0 && scopeReady ?
            <EmptyState title="No active submissions" description="No active submissions are visible. Archived historical submissions may still restrict maximum marks; the server enforces that rule." /> : rows.length > 0 ?
              <div className="grid min-w-0 gap-4">
                {rows.map((submission) => (
                  <SubmissionGrade key={submission._id} submission={submission} maxMarks={record?.maxMarks}
                    submissionsRead={submissions} onRefresh={refreshGrade} onUnresolvedChange={updateUnresolvedGrade}
                    scopeReady={scopeReady} />
                ))}
              </div> : null}
        </div>
      </section>

      <Modal open={publishOpen && scopeReady} onClose={() => setPublishOpen(false)} title="Publish assignment?" initialFocusRef={publishCancel}
        description="Eligible students in this section will be notified. This assignment cannot be returned to Draft after submissions exist."
        dismissOnEscape={write.status !== 'pending'} dismissOnBackdrop={write.status !== 'pending'}
        footer={<>
          <Button ref={publishCancel} variant="outline" disabled={write.status === 'pending'} onClick={() => setPublishOpen(false)}>Cancel</Button>
          <Button loading={write.status === 'pending'} disabled={blocked} onClick={() => void mutate(() => updateAssignment(id, { status: 'published' }, record, actorId), () => {
            setPublishOpen(false); assignment.retry(); submissions.retry()
          })}>Confirm publish</Button>
        </>}>
        <p className="text-sm">The server sends the publication notification when the status changes.</p>
      </Modal>

      <Modal open={archiveOpen && scopeReady} onClose={() => setArchiveOpen(false)} title="Archive assignment?" initialFocusRef={archiveReasonInput}
        description="This removes the assignment from active assignment lists. Archival cannot be undone here."
        dismissOnEscape={write.status !== 'pending'} dismissOnBackdrop={write.status !== 'pending'}
        footer={<>
          <Button variant="outline" disabled={write.status === 'pending'} onClick={() => setArchiveOpen(false)}>Cancel</Button>
          <Button variant="destructive" loading={write.status === 'pending'} disabled={blocked} onClick={() => void confirmArchive()}>Confirm archive</Button>
        </>}>
        <Input ref={archiveReasonInput} label="Archive reason" value={reason} onChange={(event) => { setReason(event.target.value); setReasonError('') }}
          maxLength={180} required disabled={write.status === 'pending'} error={reasonError} />
      </Modal>
    </section>
  )
}

export default function AssignmentDetailsPage() {
  const { id } = useParams()
  const teacherId = useSelector((state) => state.auth.user?.id)
  return <AssignmentDetails key={`${teacherId ?? 'no-teacher'}/${id}`} id={id} actorId={teacherId} />
}
