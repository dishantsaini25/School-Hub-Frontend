
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { adminOwner, hasInvoiceMarker, listen, pendingLocks, publish, storageKey } from './financeOperations.js'
import { Button } from '../../../shared/components/ui/Button.jsx'
import { Input } from '../../../shared/components/ui/Input.jsx'
import { Modal } from '../../../shared/components/ui/Modal.jsx'
import { Select } from '../../../shared/components/ui/Select.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { classifyInvoiceCheck, feeInput, formatInr, invoiceInput, observedFeeChange, paiseInput } from './finance.js'
import { archiveFeeLabels, eligibleEnrollment, feeReferences, feesForSubmission, invoiceReferences, invoicesForSubmission,
  writeFee, writeInvoice } from './financeApi.js'

const emptyFee = { sessionId: '', classId: '', head: '', amount: '', reason: '' }
const emptyInvoice = { studentId: '', feeId: '', dueDate: '' }
const titles = { create: 'Create fee structure', edit: 'Edit fee structure', archive: 'Archive fee structure', invoice: 'Issue invoice' }
const saveLabels = { create: 'Create fee structure', edit: 'Save fee changes', archive: 'Archive fee structure', invoice: 'Issue invoice' }
function initialForm(mode, record) {
  if (mode === 'invoice') return emptyInvoice
  if (mode !== 'edit') return emptyFee
  return { ...emptyFee, sessionId: record.sessionId, classId: record.classId,
    head: record.head, amount: paiseInput(record.amountPaise) }
}

const options = (rows, label = (row) => row.name) => [
  { value: '', label: 'Choose an option', disabled: true },
  ...rows.map((row) => ({ value: row._id, label: label(row) })),
]

function useRead(load) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)
  const retry = () => setAttempt((current) => current + 1)
  useEffect(() => {
    if (!load) return
    const controller = new AbortController()
    void load(controller.signal).then(
      (data) => { if (!controller.signal.aborted) setResult({ load, attempt, data, status: 'ready' }) },
      (error) => { if (!controller.signal.aborted) setResult({ load, attempt, error, status: 'error' }) },
    )
    return () => controller.abort()
  }, [load, attempt])

  return { ...(result?.load === load && result.attempt === attempt ? result : { status: load ? 'loading' : 'idle' }), retry }
}

export function ArchiveFeeSummary({ record, labels }) {
  return <>
    <dl className="grid gap-2 break-words text-sm sm:grid-cols-2">
      <div><dt className="font-semibold">Fee head</dt><dd>{record.head}</dd></div>
      <div><dt className="font-semibold">Academic session</dt><dd>{labels?.session ?? record.sessionId}</dd></div>
      <div><dt className="font-semibold">Class</dt><dd>{labels?.klass ?? record.classId}</dd></div>
      <div><dt className="font-semibold">Amount</dt><dd>{formatInr(record.amountPaise)}</dd></div>
    </dl>
    <p className="text-sm text-accessible-muted">Previously issued invoices retain their existing financial values.</p>
  </>
}

function FeeFields({ mode, references, values, errors, change, busy }) {
  if (mode === 'archive') return (
    <Input required maxLength={180} label="Archive reason" disabled={busy} value={values.reason}
      error={errors.reason} onChange={change('reason')} />
  )
  return <>
    <Select required label="Academic session" disabled={busy} value={values.sessionId}
      options={options(references.sessions)} error={errors.sessionId} onChange={change('sessionId')} />
    <Select required label="Class" disabled={busy} value={values.classId}
      options={options(references.classes)} error={errors.classId} onChange={change('classId')} />
    <Input required maxLength={180} label="Fee head" disabled={busy} value={values.head}
      error={errors.head} onChange={change('head')} />
    <Input required inputMode="decimal" maxLength={10} label="Amount (INR)" disabled={busy} value={values.amount}
      error={errors.amount} onChange={change('amount')} />
  </>
}

function InvoiceFields({ references, fee, eligibility, values, errors, change, busy }) {
  return <>
    <Select required label="Student" disabled={busy} value={values.studentId}
      options={options(references.students, (row) => row.name + ' (' + row.email + ')')}
      error={errors.studentId} onChange={change('studentId')} />
    <Select required label="Fee structure" disabled={busy} value={values.feeId}
      options={options(references.fees, (row) => row.head + ' · ' + formatInr(row.amountPaise) + ' · ' + row._id)}
      error={errors.feeId} onChange={change('feeId')} />
    <Input required type="date" label="Due date" disabled={busy} value={values.dueDate}
      error={errors.dueDate} onChange={change('dueDate')} />
    {fee && <dl className="space-y-1 break-words text-sm">
      <div><dt className="font-semibold">Fee head</dt><dd>{fee.head}</dd></div>
      <div><dt className="font-semibold">Amount preview</dt><dd>{formatInr(fee.amountPaise)}</dd></div>
    </dl>}
    {eligibility.status === 'loading' && <LoadingState label="Checking enrollment…" />}
    {eligibility.status === 'error' && <ErrorState title="Unable to verify enrollment"
      message={eligibility.error.message} onRetry={eligibility.retry} />}
    {eligibility.status === 'ready' && !eligibility.data &&
      <p role="alert">The student needs an active enrollment in the fee’s session and class.</p>}
  </>
}

function ErrorMessage({ error }) {
  if (!error) return null
  return <p role="alert">{error.message}</p>
}

export function FinanceDialog({ owner, mode, record, onClose, onConfirmed }) {
  const [values, setValues] = useState(() => initialForm(mode, record))
  const [errors, setErrors] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const dialogRead = useRef(null)
  useEffect(() => () => dialogRead.current?.abort(), [])
  const invoice = mode === 'invoice'
  const key = owner + (invoice ? ':invoice' : ':fee')
  const archive = mode === 'archive'
  const references = useRead(invoice ? invoiceReferences : archive ? null : feeReferences)
  const loadArchiveLabels = useCallback((signal) => archiveFeeLabels(record, signal), [record])
  const archiveLabels = useRead(archive ? loadArchiveLabels : null)
  const fee = references.data?.fees?.find((row) => row._id === values.feeId)
  const student = references.data?.students?.find((row) => row._id === values.studentId)
  const loadEligibility = useCallback((signal) => eligibleEnrollment(student._id, fee, signal), [student, fee])
  const eligibility = useRead(student && fee ? loadEligibility : null)
  const ready = mode === 'archive' || references.status === 'ready'

  function change(name) {
    return (event) => {
      const value = event.target.value
      setValues((current) => ({ ...current, [name]: value }))
      setError(null)
      setErrors((current) => ({ ...current, [name]: undefined, form: undefined }))
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (lock.current || !ready || pendingLocks.has(key) || adminOwner() !== owner ||
      (invoice && hasInvoiceMarker(owner))) return

    const { errors: fields, body } = invoice ? invoiceInput(values) : feeInput(values, mode, record)
    if (invoice) {
      if (!student) fields.studentId = 'Choose an active student.'
      if (!fee) fields.feeId = 'Choose an active fee structure.'
      if (student && fee && (eligibility.status !== 'ready' || !eligibility.data)) {
        fields.form = 'Verify that the student is enrolled in the fee’s session and class.'
      }
    } else if (mode !== 'archive') {
      if (!references.data.sessions.some((row) => row._id === values.sessionId)) fields.sessionId = 'Choose an active academic session.'
      if (!references.data.classes.some((row) => row._id === values.classId)) fields.classId = 'Choose an active class.'
    }
    setErrors(fields)
    if (Object.keys(fields).length) return

    lock.current = true
    setBusy(true)
    setError(null)
    const attempt = { mode, body, record, fee, status: 'pending' }
    publish(key, attempt)
    const controller = new AbortController()
    dialogRead.current = controller
    let dispatched = false
    try {
      if (invoice) {
        const prior = await invoicesForSubmission(body, controller.signal)
        if (controller.signal.aborted || pendingLocks.get(key) !== attempt) return
        attempt.knownIds = new Set(prior.map((row) => row._id))
        try {
          globalThis.sessionStorage.setItem(storageKey(owner), '1')
        } catch {
          throw new Error('Invoice submission is unavailable because this tab cannot retain a review marker.')
        }
      }
      dispatched = true
      const row = invoice ? await writeInvoice(body) : await writeFee(mode, record, body)
      if (pendingLocks.get(key) !== attempt) return
      if (invoice) globalThis.sessionStorage.removeItem(storageKey(owner))
      publish(key, null)
      if (!controller.signal.aborted) onConfirmed(invoice ? 'Invoice issued for ' + formatInr(row.amountPaise) + '.'
        : mode === 'archive' ? 'Fee structure archived.' : mode === 'edit' ? 'Fee structure updated.' : 'Fee structure created.')
    } catch (failure) {
      if (pendingLocks.get(key) !== attempt) return
      if (!dispatched || failure.definitive) {
        if (invoice && dispatched) globalThis.sessionStorage.removeItem(storageKey(owner))
        publish(key, null)
        if (!controller.signal.aborted) {
          const { amountPaise, reason, head, sessionId, classId, studentId, feeId, dueDate } = failure.fieldErrors ?? {}
          setErrors({ amount: amountPaise, reason, head, sessionId, classId, studentId, feeId, dueDate })
          setError(failure)
        }
      } else {
        publish(key, { ...attempt, status: 'uncertain' })
        if (!controller.signal.aborted) onClose()
      }
    } finally {
      if (!dispatched && controller.signal.aborted && pendingLocks.get(key) === attempt) publish(key, null)
      lock.current = false
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  const dismiss = () => { if (!lock.current) onClose() }
  return <Modal open title={titles[mode]} onClose={dismiss} dismissOnEscape={!busy} dismissOnBackdrop={!busy}>
    {references.status === 'loading' && <LoadingState label="Loading finance options…" />}
    {references.status === 'error' && <ErrorState title="Unable to load finance options"
      message={references.error.message} onRetry={references.retry} />}
    {ready && <form className="space-y-4" onSubmit={submit} noValidate>
      {archive && <ArchiveFeeSummary record={record} labels={archiveLabels.data} />}
      {invoice ? <InvoiceFields {...{ references: references.data, fee, eligibility, values, errors, change, busy }} />
        : <FeeFields {...{ mode, references: references.data, values, errors, change, busy }} />}
      <ErrorMessage error={error} />
      {errors.form && <p role="alert">{errors.form}</p>}
      <Button type="submit" variant={mode === 'archive' ? 'destructive' : 'primary'}
        loading={busy} disabled={busy || (invoice && eligibility.status === 'loading')}>{saveLabels[mode]}</Button>
    </form>}
  </Modal>
}

export function FinanceActions({ owner, kind, selection, close, refresh, message }) {
  const invoice = kind === 'invoices'
  const key = owner + (invoice ? ':invoice' : ':fee')
  const operation = useSyncExternalStore(listen, () => pendingLocks.get(key))
  const [checking, setChecking] = useState(false)
  const check = useRef(null)
  useEffect(() => () => check.current?.abort(), [])

  async function reconcile() {
    if (check.current || !operation || operation.status !== 'uncertain') return
    const controller = new AbortController()
    check.current = controller
    setChecking(true)
    try {
      const rows = await (invoice ? invoicesForSubmission(operation.body, controller.signal)
        : feesForSubmission(operation, controller.signal))
      if (controller.signal.aborted || pendingLocks.get(key) !== operation) return
      if (!invoice && observedFeeChange(rows, operation)) {
        publish(key, null)
        refresh('The requested fee state is visible. The original request could not be confirmed.')
      } else {
        publish(key, { ...operation, finding: invoice ? classifyInvoiceCheck(rows, operation)
          : 'The requested fee state was not found. The outcome remains uncertain.' })
      }
    } catch {
      if (!controller.signal.aborted && pendingLocks.get(key) === operation) {
        publish(key, { ...operation, finding: 'The history check failed. The outcome remains uncertain.' })
      }
    } finally {
      check.current = null
      if (!controller.signal.aborted) setChecking(false)
    }
  }

  const marker = invoice && hasInvoiceMarker(owner)
  return <>
    {message && <p role="status">{message}</p>}
    {operation?.status === 'pending' && !selection && <LoadingState label="A finance submission is in progress…" />}
    {operation?.status === 'uncertain' && <section aria-label="Unresolved finance submission" className="space-y-3">
      <p role="status">{operation.finding ?? 'The submission outcome is uncertain. Another submission is blocked pending review.'}</p>
      <Button variant="outline" loading={checking} disabled={checking} onClick={reconcile}>
        {invoice ? 'Check invoice records' : 'Check fee records'}
      </Button>
    </section>}
    {marker && !operation && <section aria-label="Unresolved finance submission" className="space-y-3">
      <p role="status">A previous invoice submission requires administrator review. This tab retained the review marker only. Issuing another invoice in this tab is blocked.</p>
      <Button variant="outline" onClick={() => refresh()}>Refresh invoice records</Button>
    </section>}
    {selection && (operation?.status === 'pending' || (!operation && !marker)) &&
      <FinanceDialog owner={owner} mode={selection.mode} record={selection.record} onClose={close} onConfirmed={(notice) => {
        close()
        refresh(notice)
      }} />}
  </>
}
