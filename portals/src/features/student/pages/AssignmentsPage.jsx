import { useEffect, useState, useSyncExternalStore } from 'react'
import { useSelector } from 'react-redux'
import { Button, Input } from '../../../shared/components/ui/index.js'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { getStudentAssignments, submitStudentAssignment } from '../api.js'
import { isOverdue, submissionLimit } from '../assignmentContract.js'
import { createAssignmentWorkflow } from '../assignmentWorkflow.js'
import SessionFilter from '../SessionFilter.jsx'

const workflow = createAssignmentWorkflow({ read: getStudentAssignments, post: submitStudentAssignment })
const ignored = (error) => ['CANCELLED', 'STALE_SESSION', 'DISPLACED'].includes(error?.code)

function SubmissionDetails({ submission, maxMarks, differentText }) {
  return (
    <div className="space-y-1 rounded-control bg-ivory-mist p-3 text-sm">
      {differentText && <p role="status">A different response is already on file. The stored response is shown below.</p>}
      <p className="whitespace-pre-wrap break-words"><strong>Your submission:</strong> {submission.text}</p>
      {submission.isLate && <p>Submitted late</p>}
      <p>{submission.marks === undefined ? 'Awaiting grading.' : `Marks: ${submission.marks}/${maxMarks}`}</p>
      {submission.feedback && <p className="whitespace-pre-wrap break-words"><strong>Teacher feedback:</strong> {submission.feedback}</p>}
    </div>
  )
}

function AssignmentCard({ item, studentId, historical }) {
  const scope = { studentId, assignmentId: item._id, maxMarks: item.maxMarks }
  const operation = useSyncExternalStore(workflow.subscribe, () => workflow.get(scope))
  const [text, setText] = useState('')
  const submission = item.submission ?? (historical ? null : operation.submission)
  const overdue = !historical && isOverdue(item.dueDate)
  const status = submission ? (submission.marks === undefined ? 'Submitted' : 'Graded') :
    (historical ? 'No submission' : overdue ? 'Overdue' : 'Pending')
  const busy = ['pending', 'checking'].includes(operation.status)
  const needsCheck = ['failed', 'unavailable'].includes(operation.status)
  const valid = text.trim().length > 0 && text.trim().length <= submissionLimit

  function submit(event) {
    event.preventDefault()
    if (!historical && valid && !submission) void workflow.submit(scope, text)
  }

  return (
    <article className="min-w-0 space-y-4 rounded-card border border-silver-linen bg-porcelain p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="min-w-0 break-words text-xl font-semibold">{item.title}</h2>
        <span className={`rounded-control px-3 py-1 text-sm font-semibold ${overdue && !submission
          ? 'bg-warning/10 text-warning' : 'bg-ivory-mist'}`}>{status}</span>
      </div>
      <p className="whitespace-pre-wrap break-words text-sm text-accessible-muted">{item.description}</p>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div><dt className="font-semibold">Due date (IST)</dt><dd><time dateTime={item.dueDate}>{item.dueDate}</time></dd></div>
        <div><dt className="font-semibold">Maximum marks</dt><dd>{item.maxMarks}</dd></div>
      </dl>
      {submission ? (
        <SubmissionDetails submission={submission} maxMarks={item.maxMarks} differentText={!historical && operation.differentText} />
      ) : historical ? <p className="text-sm text-accessible-muted">Submissions are available only in the current session view.</p> : (
        <form onSubmit={submit} className="space-y-3">
          {overdue && <p className="text-sm">You can still submit. The submission will be marked late.</p>}
          <label className="block text-sm font-semibold" htmlFor={`submission-${item._id}`}>Your response</label>
          <textarea id={`submission-${item._id}`} value={text} onChange={(event) => setText(event.target.value)}
            rows={4} required disabled={busy || needsCheck} className="portal-field w-full" />
          <p className="text-sm text-accessible-muted">{text.trim().length} / {submissionLimit} characters</p>
          {operation.status === 'checking' && <LoadingState label="Checking whether your submission was saved…" />}
          {operation.status === 'failed' && <p role="alert">Submission status could not be checked. Check again before submitting.</p>}
          {operation.status === 'unavailable' && <p role="alert">This assignment is unavailable, so submission status could not be confirmed.</p>}
          {operation.status === 'unsubmitted' && <p role="status">No submission was found. You can submit again.</p>}
          {operation.status === 'rejected' && <p role="alert">{operation.error.message}</p>}
          {needsCheck && <Button variant="outline" onClick={() => void workflow.check(scope)}>Check submission status</Button>}
          <Button type="submit" loading={busy} disabled={!valid || needsCheck}>Submit assignment</Button>
        </form>
      )}
    </article>
  )
}

function AssignmentList({ studentId, sessionId }) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)
  const [search, setSearch] = useState('')
  const state = result?.attempt === attempt ? result : null
  const matches = state?.items?.filter((item) => item.title.toLowerCase().includes(search.trim().toLowerCase()))
  const reload = () => setAttempt((value) => value + 1)

  useEffect(() => {
    const controller = new AbortController()
    getStudentAssignments(studentId, { signal: controller.signal, sessionId }).then(
      (items) => {
        if (!controller.signal.aborted) setResult({ attempt, items })
      },
      (error) => {
        if (!controller.signal.aborted && !ignored(error)) setResult({ attempt, error })
      },
    )
    return () => controller.abort()
  }, [studentId, attempt, sessionId])

  return (
    <section className="min-w-0 space-y-6">
      {!state && <LoadingState page label="Loading assignments…" />}
      {state?.error && <ErrorState message={state.error.message} onRetry={reload} />}
      {state?.items && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <Input label="Search assignments" value={search} onChange={(event) => setSearch(event.target.value)} />
            <Button variant="outline" onClick={reload}>Refresh assignments</Button>
          </div>
          {state.items.length > 0 && (
            <div className="grid gap-4">
              {state.items.map((item) => <div key={item._id} hidden={!matches.includes(item)}>
                <AssignmentCard item={item} studentId={studentId} historical={Boolean(sessionId)} />
              </div>)}
            </div>
          )}
          {!matches.length && <EmptyState title={state.items.length ? 'No matching assignments' : 'No assignments'}
            description={state.items.length ? 'Try a different title.' : 'There are no published assignments for your section.'} />}
        </>
      )}
    </section>
  )
}

export default function AssignmentsPage() {
  const studentId = useSelector((state) => state.auth.user.id)
  return <SessionAssignments key={studentId} studentId={studentId} />
}

function SessionAssignments({ studentId }) {
  const [sessionId, setSessionId] = useState('')
  return (
    <div className="min-w-0 max-w-7xl space-y-4">
      <h1 className="text-2xl font-semibold sm:text-3xl">Assignments</h1>
      <SessionFilter sessionId={sessionId} onChange={setSessionId} />
      <AssignmentList key={sessionId} studentId={studentId} sessionId={sessionId} />
    </div>
  )
}
