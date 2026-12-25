import { useEffect, useRef, useState } from 'react'
import { Button } from '../../../shared/components/ui/Button.jsx'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { getStudentAssignments, submitStudentAssignment } from '../api.js'

const ignored = (error) => ['CANCELLED', 'STALE_SESSION'].includes(error?.code)
const statusOf = (item) => {
  if (item.submission) return item.submission.marks === undefined ? 'Submitted' : 'Graded'
  return new Date(`${item.dueDate}T23:59:59Z`) < new Date() ? 'Overdue' : 'Pending'
}

function AssignmentCard({ item, onSubmitted, reconcile }) {
  const [text, setText] = useState('')
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const inFlight = useRef(false)
  const status = statusOf(item)
  const submit = async (event) => {
    event.preventDefault()
    if (inFlight.current || item.submission || uncertain || !text.trim()) return
    inFlight.current = true; setSaving(true); setError(null)
    try { await submitStudentAssignment(item._id, text); onSubmitted() }
    catch (failure) {
      if (!ignored(failure)) {
        const found = await reconcile(item._id)
        if (!found && !failure.definitive) { setUncertain(true); setError('The submission result was inconclusive. Refresh status before trying again.') }
        else if (!found) setError(failure.message || 'Submission failed. Please try again.')
      }
    }
    finally { inFlight.current = false; setSaving(false) }
  }
  return <article className="space-y-4 rounded-card border border-silver-linen bg-porcelain p-5 shadow-sm">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-xl font-semibold">{item.title}</h2><p className="text-sm text-accessible-muted">{item.description}</p></div>
      <span className="rounded-control bg-ivory-mist px-3 py-1 text-sm font-semibold">{status}</span>
    </div>
    <dl className="grid gap-2 text-sm sm:grid-cols-2"><div><dt className="font-semibold">Due date</dt><dd>{item.dueDate}</dd></div><div><dt className="font-semibold">Maximum marks</dt><dd>{item.maxMarks}</dd></div></dl>
    {item.submission ? <div className="space-y-1 rounded-control bg-ivory-mist p-3 text-sm"><p><b>Your submission:</b> {item.submission.text}</p><p>{item.submission.marks === undefined ? 'Awaiting grading.' : `Marks: ${item.submission.marks}/${item.maxMarks}`}</p>{item.submission.feedback && <p>Feedback: {item.submission.feedback}</p>}</div> : status === 'Overdue' ? <p role="status" className="text-sm text-accessible-muted">Late submissions are accepted by the server and will be marked late.</p> : <form onSubmit={submit} className="space-y-3"><label className="block text-sm font-semibold" htmlFor={`submission-${item._id}`}>Your response</label><textarea id={`submission-${item._id}`} value={text} onChange={(event) => setText(event.target.value)} rows="4" maxLength="2000" required className="portal-field w-full" placeholder="Enter your response" />{error && <p role="alert" className="text-sm text-error">{error}</p>}{uncertain && <Button type="button" variant="outline" onClick={async () => { const found = await reconcile(item._id); if (found) onSubmitted(); else setUncertain(false) }}>Refresh submission status</Button>}<Button type="submit" loading={saving} disabled={!text.trim() || uncertain}>Submit assignment</Button></form>}
  </article>
}

export default function AssignmentsPage() {
  const [state, setState] = useState({ status: 'loading', items: [], error: null })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => { const controller = new AbortController(); let current = true; getStudentAssignments({ signal: controller.signal }).then((items) => { if (current) setState({ status: 'success', items, error: null }) }).catch((error) => { if (current && !controller.signal.aborted && !ignored(error)) setState({ status: 'error', items: [], error }) }); return () => { current = false; controller.abort() } }, [attempt])
  const refresh = () => { setState({ status: 'loading', items: [], error: null }); setAttempt((value) => value + 1) }
  const reconcile = async (id) => { try { const items = await getStudentAssignments({}); const match = items.find((item) => item._id === id); if (match?.submission) { setState({ status: 'success', items, error: null }); return true } if (match) { setState({ status: 'success', items, error: null }); return false } return false } catch (error) { if (!ignored(error)) setState((current) => ({ ...current, error })); return false } }
  return <section className="min-w-0 space-y-6"><header><h1 className="text-3xl font-semibold">Assignments</h1><p className="mt-2 text-accessible-muted">Published assignments for your current section.</p></header>{state.status === 'loading' && <LoadingState page label="Loading assignments…" />}{state.status === 'error' && <ErrorState message={state.error.message} onRetry={refresh} />}{state.status === 'success' && (state.items.length ? <div className="grid gap-4">{state.items.map((item) => <AssignmentCard key={item._id} item={item} onSubmitted={refresh} reconcile={reconcile} />)}</div> : <EmptyState title="No assignments" description="There are no published assignments for your section." />)}</section>
}
