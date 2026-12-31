import { useEffect, useRef, useState } from 'react'
import { Button, Input, Modal } from '../../../shared/components/ui/index.js'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { AdmissionEnrollmentForm, EnrollmentPlacement, EnrollmentReview } from './AdmissionEnrollmentDialog.jsx'
import { enrollmentEligible, readEnrollmentReview } from './enrollmentApi.js'
import { adminOwner } from './financeOperations.js'
import { formatInr, isFinanceText } from './finance.js'
import { WorkflowDetails, WorkflowStatus } from './WorkflowPresentation.jsx'
import { canReview, clearDecisionReview, decisionBody, decisionEvidence, readAdmissionInvoice,
  readApplication, readDecisionReview, reviewApplication, saveDecisionReview } from './admissionApi.js'

const invoiceLabels = {
  unavailable: 'Admission invoice unavailable', unpaid: 'Unpaid admission invoice',
  paid: 'Confirmed paid admission invoice', archived: 'Archived admission invoice',
  conflicting: 'Conflicting admission invoice evidence',
}

function InvoiceSummary({ invoice }) {
  const tone = { paid: 'positive', unpaid: 'warning', conflicting: 'negative' }[invoice.state]
  return <section aria-label="Admission invoice" className="space-y-2 rounded-card border border-silver-linen p-3">
    <h3 className="font-semibold">Admission invoice</h3>
    <p className="flex flex-wrap items-baseline gap-2">
      <WorkflowStatus tone={tone}>{invoiceLabels[invoice.state]}</WorkflowStatus>
      {invoice.amountPaise != null && <strong className="tabular-nums">{formatInr(invoice.amountPaise)}</strong>}
    </p>
  </section>
}

function DecisionReview({ owner, review, onResolved }) {
  const [reason, setReason] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [finding, setFinding] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef(null)
  useEffect(() => () => request.current?.abort(), [])

  async function reconcile() {
    if (request.current || adminOwner() !== owner) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    try {
      const row = await readApplication(review.id, controller.signal)
      const invoice = await readAdmissionInvoice(review.id, controller.signal)
      if (!controller.signal.aborted && adminOwner() === owner) setFinding(decisionEvidence(row, invoice, review.status))
    } catch {
      if (!controller.signal.aborted && adminOwner() === owner) setFinding('Current application or invoice evidence is unavailable.')
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  function resolve(event) {
    event.preventDefault()
    if (!confirmed || !isFinanceText(reason) || request.current || adminOwner() !== owner) return
    try {
      clearDecisionReview(owner)
      onResolved()
    } catch {
      setFinding('Review storage is unavailable. Decisions remain blocked.')
    }
  }

  return <section aria-label="Unresolved admission decision" className="space-y-3 break-words rounded-card border border-silver-linen p-4">
    <h2 className="text-lg font-semibold">Administrator review required</h2>
    <p role="status">{review.invalid ? 'Decision review storage is unavailable or malformed.'
      : 'Decision outcome unconfirmed for application ' + review.id + ' (' + review.status + ').'}</p>
    {!review.invalid && <>
      <p className="text-sm text-accessible-muted">Check the current application and invoice records without submitting another decision.</p>
      <Button variant="outline" onClick={reconcile} loading={busy} disabled={busy}>Check decision records</Button>
    </>}
    {finding && <p role="status" className="rounded-control bg-ivory-mist p-3">{finding}</p>}
    <form className="space-y-2" onSubmit={resolve}>
      <Input label="Review reason" value={reason} maxLength={180} required onChange={(event) => setReason(event.target.value)} />
      <label className="flex gap-2"><input type="checkbox" checked={confirmed}
        onChange={(event) => setConfirmed(event.target.checked)} />I reviewed the evidence and understand this does not prove the original outcome.</label>
      <Button type="submit" variant="outline" disabled={!confirmed || !isFinanceText(reason) || busy}>Resolve local review</Button>
    </form>
  </section>
}

function ApplicationDialog({ owner, selection, labels, close, refresh }) {
  const [reload, setReload] = useState(0)
  const [details, setDetails] = useState(null)
  const [status, setStatus] = useState(null)
  const [enrolling, setEnrolling] = useState(false)
  const [confirmedEnrollment, setConfirmedEnrollment] = useState(null)
  const [note, setNote] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const write = useRef(null)
  const id = selection.id

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const row = await readApplication(id, controller.signal)
        const invoice = await readAdmissionInvoice(id, controller.signal).catch(() => ({ state: 'unavailable' }))
        if (!controller.signal.aborted && adminOwner() === owner) setDetails({ row, invoice, reload })
      } catch {
        if (!controller.signal.aborted && adminOwner() === owner) setDetails({ error: true, reload })
      }
    }
    void load()
    return () => controller.abort()
  }, [id, owner, reload])
  useEffect(() => () => write.current?.abort(), [])

  const current = details?.reload === reload ? details : null
  const eligible = canReview(current?.row) && !readDecisionReview(owner)
  const dismiss = () => { if (!write.current) close() }

  async function submit(event) {
    event.preventDefault()
    if (!eligible || !confirmed || write.current || adminOwner() !== owner) return
    const body = decisionBody(status, note)
    if (!body) {
      setFeedback('Enter a decision note of 1 to 180 characters.')
      return
    }
    const controller = new AbortController()
    write.current = controller
    setBusy(true)
    setFeedback('')
    let dispatched = false
    const active = () => !controller.signal.aborted && adminOwner() === owner
    try {
      const fresh = await readApplication(id, controller.signal)
      if (!active()) return
      if (!canReview(fresh) || fresh.classId !== current.row.classId || fresh.sessionId !== current.row.sessionId) {
        setFeedback('The application changed. Review the refreshed record before deciding.')
        setStatus(null)
        setReload((value) => value + 1)
        return
      }
      if (readDecisionReview(owner)) throw new Error('Decision review unavailable')
      saveDecisionReview(owner, id, body.status)
      dispatched = true
      await reviewApplication(id, body, controller.signal)
      if (!active()) return
      clearDecisionReview(owner)
      refresh(body.status === 'approved' ? 'Application approved. The backend created the admission invoice.' : 'Application rejected.')
      close()
    } catch (error) {
      if (!active()) return
      if (dispatched && !error.definitive) {
        refresh('Decision outcome unconfirmed. Check the stored review before another decision.')
        close()
        return
      }
      if (dispatched) {
        try { clearDecisionReview(owner) } catch {
          refresh('Decision review storage is unavailable. Decisions remain blocked.')
          close()
          return
        }
      }
      setFeedback(!dispatched ? 'Could not verify the current application or save recovery evidence. No decision was sent.'
        : ({ 400: 'Check the decision and note.', 401: 'Sign in again to review this application.',
          403: 'You cannot review this application.', 404: 'The application or required Admission fee is unavailable.',
          409: 'The application was already reviewed or changed by another request.' })[error.status] ?? 'The decision was rejected.')
      setConfirmed(false)
      if (error.status === 409) {
        setStatus(null)
        setReload((value) => value + 1)
        refresh()
      }
    } finally {
      write.current = null
      if (active()) setBusy(false)
    }
  }

  const row = current?.row
  return <Modal open title="Application details" onClose={dismiss} dismissOnEscape={!busy} dismissOnBackdrop={!busy}>
    {!current && <LoadingState label="Loading application details…" />}
    {current?.error && <ErrorState title="Application details unavailable"
      message="The application could not be verified." onRetry={() => setReload((value) => value + 1)} />}
    {row && <div className="min-w-0 space-y-4 break-words">
      <section aria-label="Applicant information" className="space-y-3 rounded-card border border-silver-linen p-3">
        <div className="flex flex-wrap gap-2">
          <WorkflowStatus>{row.status}</WorkflowStatus>
          <WorkflowStatus tone={row.archived ? 'neutral' : 'positive'}>{row.archived ? 'Archived' : 'Active'}</WorkflowStatus>
        </div>
        <WorkflowDetails entries={[
          ['Applicant', row.studentName], ['Guardian', row.guardianName], ['Application ID', row._id],
          ['Academic session', labels?.sessionId.get(row.sessionId) ?? row.sessionId],
          ['Class', labels?.classId.get(row.classId) ?? row.classId],
          ...(row.note ? [['Decision note', row.note]] : []),
        ]} />
      </section>
      <InvoiceSummary invoice={current.invoice} />
      {row.status === 'enrolled' && <EnrollmentPlacement row={row} owner={owner} confirmed={confirmedEnrollment} />}
      {enrollmentEligible(row, current.invoice) && !enrolling && !readEnrollmentReview(owner) && !readDecisionReview(owner) &&
        <Button onClick={() => setEnrolling(true)}>Enroll applicant</Button>}
      {row.status === 'approved' && !enrollmentEligible(row, current.invoice) &&
        <p>Enrollment requires an active approved application and a confirmed paid admission invoice.</p>}
      {enrollmentEligible(row, current.invoice) && enrolling && <AdmissionEnrollmentForm
        key={row._id + '/' + row.sessionId + '/' + row.classId} owner={owner} row={row}
        onCancel={() => setEnrolling(false)} onConfirmed={(placement) => {
          setConfirmedEnrollment(placement)
          setEnrolling(false)
          setReload((value) => value + 1)
          refresh('Applicant enrolled.')
        }} onUncertain={() => {
          refresh('Enrollment outcome unconfirmed. Check the stored review before enrolling again.')
          close()
        }} />}
      {!eligible && <p>Only active, submitted applications without an unresolved decision can be reviewed.</p>}
      {eligible && !status && <div className="flex flex-wrap gap-2">
        <Button onClick={() => setStatus('approved')}>Approve</Button>
        <Button variant="outline" onClick={() => setStatus('rejected')}>Reject</Button>
      </div>}
      {eligible && status && <form noValidate className="space-y-3 rounded-card border border-silver-linen p-3" onSubmit={submit}>
        <h3 className="font-semibold">{status === 'approved' ? 'Confirm approval' : 'Confirm rejection'}</h3>
        {status === 'approved' && <p>The backend creates the admission invoice if approval succeeds.</p>}
        <Input required maxLength={180} label="Decision note" value={note} disabled={busy}
          helperText="Required. Explain the reason for the decision in up to 180 characters."
          onChange={(event) => { setNote(event.target.value); setConfirmed(false); setFeedback('') }} />
        <label className="flex gap-2"><input type="checkbox" checked={confirmed} disabled={busy}
          onChange={(event) => setConfirmed(event.target.checked)} />I confirm this decision.</label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant={status === 'rejected' ? 'destructive' : 'primary'}
            loading={busy} disabled={!confirmed || busy}>Submit decision</Button>
          <Button variant="outline" disabled={busy} onClick={() => {
            setStatus(null); setNote(''); setConfirmed(false); setFeedback('')
          }}>Cancel decision</Button>
        </div>
      </form>}
    </div>}
    {feedback && <p role="alert">{feedback}</p>}
  </Modal>
}

export function AdmissionActions({ owner, selection, labels, close, refresh }) {
  const review = readDecisionReview(owner)
  const enrollmentReview = readEnrollmentReview(owner)
  return <>
    {review && <DecisionReview owner={owner} review={review}
      onResolved={() => refresh('Local decision review resolved. This does not establish the backend outcome.')} />}
    {enrollmentReview && <EnrollmentReview owner={owner} evidence={enrollmentReview}
      onResolved={() => refresh('Local enrollment review resolved. This does not establish the backend outcome.')} />}
    {selection && <ApplicationDialog owner={owner} selection={selection} labels={labels} close={close} refresh={refresh} />}
  </>
}
