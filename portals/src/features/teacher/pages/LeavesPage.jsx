import { useCallback, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { Button, Input, Modal } from '../../../shared/components/ui/index.js'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import WorkflowReadError from '../components/WorkflowReadError.jsx'
import { decideTeacherLeave, readLeaveStudentIdentities, readTeacherLeaves } from '../communication-api.js'
import { trimmedText } from '../communication-data.js'
import { useTeacherRead } from '../useTeacherRead.js'
import { outcomeMessage, useWorkflowWrite } from '../useWorkflowWrite.js'

function LeaveRequests({ actorId }) {
  const leaves = useTeacherRead(readTeacherLeaves)
  const action = useWorkflowWrite(actorId, leaves.retry)
  const [decision, setDecision] = useState(null)
  const [note, setNote] = useState('')
  const [invalid, setInvalid] = useState(false)
  const remarksInput = useRef(null)
  const ready = leaves.status === 'ready'
  const currentLeaves = ready ? leaves.data : null
  const readIdentities = useCallback((signal) => readLeaveStudentIdentities(currentLeaves, signal), [currentLeaves])
  const identities = useTeacherRead(readIdentities)
  const rows = ready ? leaves.data : []
  const selected = rows.find(({ _id }) => _id === decision?.id)
  const selectedStudent = selected && identities.status === 'ready'
    ? identities.data.get(selected.sectionId + '/' + selected.studentId) : undefined

  function begin(id, status) {
    setNote('')
    setInvalid(false)
    setDecision({ id, status })
  }

  function confirm(event) {
    event.preventDefault()
    if (!selected || !decision || action.pending) return
    const clean = trimmedText(note, 180)
    if (!clean) { setInvalid(true); return }
    const body = { status: decision.status, note: clean }
    void action.run(selected._id, null, () => decideTeacherLeave(selected, body))
    setDecision(null)
    setNote('')
  }

  return <section className="min-w-0 max-w-5xl space-y-4">
    <header className="space-y-2">
      <h1 className="text-2xl font-semibold text-royal-midnight sm:text-3xl">Leave Requests</h1>
      <p className="text-sm text-accessible-muted">Pending requests for students in your current class-teacher sections.</p>
    </header>
    {leaves.status === 'loading' && <LoadingState label="Loading leave requests…" />}
    {leaves.status === 'error' && <WorkflowReadError resource="leave requests" read={leaves} />}
    {ready && !rows.length && <EmptyState title="No pending leave requests" description="Eligible pending requests will appear here." />}
    {Object.entries(action.outcomes).map(([key, outcome]) => <p key={key} role="status">
      {outcomeMessage(outcome.kind)}
      {outcome.kind === 'uncertain' && ready && !rows.some(({ _id }) => _id === key) &&
        ' The request is no longer in the authorized pending list. That list cannot establish its final status.'}
    </p>)}
    {ready && (rows.length > 0 || Object.values(action.outcomes).some(({ kind }) => kind === 'uncertain')) &&
      <Button variant="outline" disabled={Boolean(action.pending)} onClick={leaves.retry}>Refresh leave requests</Button>}
    <ul aria-label="Pending leave requests" className="space-y-3">
      {rows.map((row) => {
        const unresolved = action.outcomes[row._id]?.kind === 'uncertain'
        const student = identities.status === 'ready' ? identities.data.get(row.sectionId + '/' + row.studentId) : undefined
        return <li key={row._id} className="min-w-0 rounded-card border border-silver-linen bg-porcelain p-4 [overflow-wrap:anywhere]">
          <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[7rem_minmax(0,1fr)]">
            <dt className="font-semibold">{student ? 'Student' : 'Student ID'}</dt>
            <dd className="break-words">{student ? student.name : row.studentId}
              {student?.code && <span> · {student.code}</span>}
            </dd>
            <dt className="font-semibold">Dates</dt><dd>{row.fromDate} to {row.toDate}</dd>
            <dt className="font-semibold">Reason</dt><dd className="whitespace-pre-wrap break-words">{row.reason}</dd>
            <dt className="font-semibold">Status</dt>
            <dd><span className="inline-block rounded-control bg-ivory-mist px-2 py-1 text-sm font-semibold">Pending</span></dd>
          </dl>
          <div className="mt-4 flex flex-wrap gap-2 border-t border-silver-linen pt-4">
            {unresolved ? <Button variant="outline" disabled={Boolean(action.pending)}
              onClick={() => action.forget(row._id)}>Acknowledge uncertainty and allow a new decision</Button> : <>
              <Button disabled={Boolean(action.pending)} onClick={() => begin(row._id, 'approved')}>Approve</Button>
              <Button variant="destructive" disabled={Boolean(action.pending)} onClick={() => begin(row._id, 'rejected')}>Reject</Button>
            </>}
          </div>
        </li>
      })}
    </ul>
    {selected && <Modal open onClose={() => setDecision(null)} initialFocusRef={remarksInput}
      title={decision.status === 'approved' ? 'Approve leave request?' : 'Reject leave request?'}>
      <dl className="mb-4 grid gap-2 rounded-card bg-ivory-mist p-3 text-sm [overflow-wrap:anywhere] sm:grid-cols-[5rem_minmax(0,1fr)]">
        <dt className="font-semibold">{selectedStudent ? 'Student' : 'Student ID'}</dt>
        <dd>{selectedStudent?.name ?? selected.studentId}{selectedStudent?.code && ` · ${selectedStudent.code}`}</dd>
        <dt className="font-semibold">Dates</dt><dd>{selected.fromDate} to {selected.toDate}</dd>
        <dt className="font-semibold">Reason</dt><dd className="whitespace-pre-wrap">{selected.reason}</dd>
      </dl>
      <form className="space-y-4" noValidate onSubmit={confirm}>
        <Input ref={remarksInput} label="Decision remarks" value={note} required maxLength={180}
          error={invalid ? 'Enter remarks using 1 to 180 characters.' : undefined}
          onChange={(event) => { setNote(event.target.value); setInvalid(false) }} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setDecision(null)}>Cancel</Button>
          <Button type="submit" disabled={Boolean(action.pending)}>Confirm decision</Button>
        </div>
      </form>
    </Modal>}
  </section>
}

export default function LeavesPage() {
  const actorId = useSelector((state) => state.auth.user?.id)
  return actorId && <LeaveRequests key={actorId} actorId={actorId} />
}
