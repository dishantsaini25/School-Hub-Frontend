import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from 'react-redux'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { Button } from '../../../shared/components/ui/Button.jsx'
import { DataTable } from '../../../shared/components/ui/DataTable.jsx'
import { Field } from '../../../shared/components/ui/Field.jsx'
import { Input } from '../../../shared/components/ui/Input.jsx'
import { useField } from '../../../shared/hooks/useField.js'
import { getChildLeaves, submitChildLeave } from '../api.js'
import { selectParentSession } from '../childSlice.js'
import { findRecordedLeave, validateLeaveFields } from '../childLearningData.js'
import { LinkedChildContext } from '../components/ChildContext.jsx'
import StatusLabel from '../components/StatusLabel.jsx'
import LinkedChildren from '../components/LinkedChildren.jsx'
import { useLinkedChildRead } from '../hooks/useLinkedChildRead.js'

const emptyForm = { fromDate: '', toDate: '', reason: '' }
const statusLabels = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected' }
const statusTone = { pending: 'warning', approved: 'positive', rejected: 'negative' }
const columns = [
  { key: 'fromDate', header: 'Start date', rowHeader: true },
  { key: 'toDate', header: 'End date' },
  { key: 'reason', header: 'Reason', render: ({ reason }) => <span className="break-words">{reason}</span> },
  { key: 'status', header: 'Status', render: ({ status }) => <StatusLabel tone={statusTone[status]}>{statusLabels[status]}</StatusLabel> },
  { key: 'note', header: 'Teacher remarks', render: ({ note }) => note || '—' },
]

function LeaveHistory({ read }) {
  if (read.status === 'idle' || read.status === 'loading') return <LoadingState label="Loading leave history…" />
  if (read.status === 'error') {
    return <ErrorState title="Unable to load leave history" message={read.error.message} onRetry={read.retry} />
  }
  if (!read.data.length) {
    return <EmptyState title="No leave requests" description="Requests you submit for this child will appear here." />
  }
  return <DataTable caption="Leave history" columns={columns} rows={read.data} />
}

function LeaveForm({ read, linked, attempt, saveAttempt }) {
  const [values, setValues] = useState(() => attempt?.body ?? emptyForm)
  const [checkedHistory, setCheckedHistory] = useState(false)
  const [fieldErrors, setFieldErrors] = useState({})
  const [outcome, setOutcome] = useState(null)
  const request = useRef(null)
  const store = useStore()
  const reasonField = useField(undefined, undefined, fieldErrors.reason)
  const studentId = read.child.id

  useEffect(() => () => {
    request.current?.abort()
    request.current = null
  }, [])

  function change(name, value) {
    setValues((previous) => ({ ...previous, [name]: value }))
    setFieldErrors((previous) => ({ ...previous, [name]: undefined }))
    if (outcome?.kind === 'success') setOutcome(null)
  }

  async function submit(event) {
    event.preventDefault()
    if (request.current || attempt || read.status !== 'success') return
    const verified = () => {
      const state = store.getState()
      return selectParentSession(state) === linked.session && state.child.selectedId === studentId &&
        state.child.selectionRevision === read.selectionRevision
    }
    if (!verified()) return

    const { body, fieldErrors: errors } = validateLeaveFields(values)
    setFieldErrors(errors)
    if (Object.keys(errors).length) return

    const controller = new AbortController()
    request.current = controller
    saveAttempt(studentId, {
      studentId, parentId: linked.session.userId, body,
      knownIds: new Set(read.data.map(({ id }) => id)), startedAt: Date.now(),
    })
    setCheckedHistory(false)
    setOutcome({ kind: 'submitting' })
    const isCurrent = () => !controller.signal.aborted && request.current === controller && verified()

    try {
      await submitChildLeave(studentId, linked.session.userId, body, controller.signal)
      if (!isCurrent()) return
      saveAttempt(studentId, null)
      setValues(emptyForm)
      setOutcome({ kind: 'success', message: 'Leave request submitted.' })
      read.retry()
    } catch (error) {
      if (!isCurrent()) return
      if (!error.definitive) {
        setOutcome(null)
        return
      }
      saveAttempt(studentId, null)
      if (error.status === 403) {
        setOutcome({ kind: 'denied' })
        return
      }
      if (error.status === 400) {
        const { fromDate, toDate, reason } = error.fieldErrors
        setFieldErrors({ fromDate, toDate, reason })
      }
      const messages = {
        400: 'Check the leave dates and reason.',
        401: 'Sign in again before submitting a leave request.',
        404: 'Current academic enrollment is unavailable for this child.',
        409: 'This date range overlaps an existing pending request for this child.',
      }
      setOutcome({ kind: 'error', message: messages[error.status] ?? error.message })
    } finally {
      if (request.current === controller) request.current = null
    }
  }

  if (outcome?.kind === 'denied') return (
    <ErrorState title="Child access denied" message="Refresh linked children to check your current access."
      onRetry={linked.retry} retryLabel="Refresh linked children" />
  )
  const submitting = outcome?.kind === 'submitting'
  const reconciling = Boolean(attempt) && !submitting
  const recorded = reconciling && checkedHistory && read.status === 'success' ? findRecordedLeave(read.data, attempt) : null

  function checkHistory() {
    setCheckedHistory(true)
    read.retry()
  }

  function startNewRequest() {
    saveAttempt(studentId, null)
    setValues(emptyForm)
    setCheckedHistory(false)
  }

  return (
    <div className="min-w-0 space-y-5">
      <form className="space-y-4 rounded-card border border-silver-linen bg-porcelain p-4" noValidate onSubmit={submit}>
        <h3 className="text-lg font-semibold">Apply for leave</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input type="date" label="Start date" required value={values.fromDate} error={fieldErrors.fromDate}
            disabled={submitting || reconciling} onChange={(event) => change('fromDate', event.target.value)} />
          <Input type="date" label="End date" required value={values.toDate} error={fieldErrors.toDate}
            disabled={submitting || reconciling} onChange={(event) => change('toDate', event.target.value)} />
        </div>
        <Field field={reasonField} label="Reason" required error={fieldErrors.reason}>
          <textarea id={reasonField.controlId} className="portal-field w-full" rows={3} required maxLength={180}
            aria-describedby={reasonField.description} aria-invalid={Boolean(fieldErrors.reason)}
            value={values.reason} disabled={submitting || reconciling} onChange={(event) => change('reason', event.target.value)} />
        </Field>
        {outcome?.kind === 'success' && <p role="status">{outcome.message}</p>}
        {outcome?.kind === 'error' && <p role="alert">{outcome.message}</p>}
        {recorded && (
          <>
            <p role="status">A matching new leave request is recorded in history. Status: {statusLabels[recorded.status]}.</p>
            <Button variant="outline" onClick={startNewRequest}>Start a new request</Button>
          </>
        )}
        {reconciling && !recorded && (
          <>
            <p role="alert">The submission could not be confirmed. A missing or ambiguous match does not mean it failed.</p>
            <Button variant="outline" disabled={read.status === 'loading'} onClick={checkHistory}>Check leave history</Button>
          </>
        )}
        <Button type="submit" loading={submitting} disabled={read.status !== 'success' || reconciling}>
          {submitting ? 'Submitting…' : 'Submit leave request'}
        </Button>
      </form>
      <section className="space-y-3">
        <h3 className="text-lg font-semibold">Leave history</h3>
        <LeaveHistory read={read} />
      </section>
    </div>
  )
}

function ChildLeaveRequests({ linked, attempts, saveAttempt }) {
  const parentId = linked.session.userId
  const load = useCallback((id, signal) => getChildLeaves(id, parentId, signal), [parentId])
  const read = useLinkedChildRead(linked, load)
  if (!read.child) return <LoadingState label="Loading leave history…" />
  if (read.status === 'error' && read.error.status === 403) return (
    <ErrorState title="Child access denied" message="Your access to this child may have changed."
      onRetry={linked.retry} retryLabel="Refresh linked children" />
  )
  return (
    <div className="min-w-0 space-y-4">
      <LinkedChildContext linked={linked} />
      <LeaveForm key={read.selectionRevision} read={read} linked={linked}
        attempt={attempts[read.child.id]} saveAttempt={saveAttempt} />
    </div>
  )
}

export default function LeaveRequestsPage({ attempts, saveAttempt }) {
  return (
    <LinkedChildren title="Leave Requests">
      {(linked) => <ChildLeaveRequests linked={linked} attempts={attempts} saveAttempt={saveAttempt} />}
    </LinkedChildren>
  )
}
