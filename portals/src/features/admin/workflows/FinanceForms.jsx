
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { adminOwner, clearRecovery, listen, pendingLocks, persistRecovery, publish, readRecovery } from './financeOperations.js'
import { Button } from '../../../shared/components/ui/Button.jsx'
import { Input } from '../../../shared/components/ui/Input.jsx'
import { Modal } from '../../../shared/components/ui/Modal.jsx'
import { Select } from '../../../shared/components/ui/Select.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { classifyInvoiceCheck, feeInput, formatInr, invoiceCandidates, invoiceInput, isFinanceText, observedFeeChange, paiseInput } from './finance.js'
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
  const [duplicateRows, setDuplicateRows] = useState([])
  const [repeat, setRepeat] = useState(false)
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
      setDuplicateRows([])
      setRepeat(false)
      setErrors((current) => ({ ...current, [name]: undefined, form: undefined }))
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (lock.current || !ready || pendingLocks.has(key) || adminOwner() !== owner ||
      readRecovery(key)) return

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
      const prior = invoice ? await invoicesForSubmission(body, controller.signal)
        : mode === 'create' ? await feesForSubmission(attempt, controller.signal) : []
      if (controller.signal.aborted || pendingLocks.get(key) !== attempt || adminOwner() !== owner) return
      attempt.knownIds = new Set(prior.map((row) => row._id))
      if (invoice) {
        const matches = invoiceCandidates(prior, { ...attempt, knownIds: new Set() })
        const fingerprint = (rows) => JSON.stringify(rows.map(({ _id, archived, paid }) => [_id, archived, paid]).sort())
        if (fingerprint(matches) !== fingerprint(duplicateRows) || (matches.length && !repeat)) {
          setDuplicateRows(matches)
          setRepeat(false)
          publish(key, null)
          return
        }
      }
      try { persistRecovery(key, attempt) } catch {
        throw new Error('Submission is unavailable because this tab cannot retain review evidence.')
      }
      dispatched = true
      const row = invoice ? await writeInvoice(body) : await writeFee(mode, record, body)
      if (pendingLocks.get(key) !== attempt) return
      clearRecovery(key)
      publish(key, null)
      if (!controller.signal.aborted) onConfirmed(invoice ? 'Invoice issued for ' + formatInr(row.amountPaise) + '.'
        : mode === 'archive' ? 'Fee structure archived.' : mode === 'edit' ? 'Fee structure updated.' : 'Fee structure created.')
    } catch (failure) {
      if (pendingLocks.get(key) !== attempt) return
      if (!dispatched || failure.definitive) {
        if (!dispatched && invoice) { setDuplicateRows([]); setRepeat(false) }
        if (dispatched) {
          try { clearRecovery(key) } catch {
            publish(key, readRecovery(key))
            if (!controller.signal.aborted) onClose()
            return
          }
        }
        publish(key, null)
        if (!controller.signal.aborted) {
          const { amountPaise, reason, head, sessionId, classId, studentId, feeId, dueDate } = failure.fieldErrors ?? {}
          setErrors({ amount: amountPaise, reason, head, sessionId, classId, studentId, feeId, dueDate })
          setError(failure)
        }
      } else {
        publish(key, readRecovery(key) ?? { status: 'invalid' })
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
      {invoice && duplicateRows.length > 0 && <div className="space-y-2">
        <p role="alert">Matching invoices already exist. Issue another only if a repeat is intended.</p>
        <EvidenceRows rows={duplicateRows} />
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" disabled={busy} checked={repeat} onChange={(event) => setRepeat(event.target.checked)} />
          I intend to issue another matching invoice.
        </label>
      </div>}
      <ErrorMessage error={error} />
      {errors.form && <p role="alert">{errors.form}</p>}
      <Button type="submit" variant={mode === 'archive' ? 'destructive' : 'primary'}
        loading={busy} disabled={busy || (invoice && (eligibility.status === 'loading' || (duplicateRows.length > 0 && !repeat)))}>{saveLabels[mode]}</Button>
    </form>}
  </Modal>
}

function EvidenceRows({ rows }) {
  return <ul className="list-disc space-y-1 break-all pl-5 text-sm">
    {rows.map((row) => <li key={row._id}>{row._id} · {row.head} · {formatInr(row.amountPaise)}
      {row.dueDate ? ' · ' + row.dueDate + (row.paid ? ' · Paid' : ' · Unpaid') : ''}
      {row.archived ? ' · Archived' : ''}</li>)}
  </ul>
}

function FeeEvidence({ record, label }) {
  return record && <p className="break-all text-sm">{label}: {record.head} · {formatInr(record.amountPaise)}
    {' · Session '}{record.sessionId}{' · Class '}{record.classId}</p>
}

function RecoveryReview({ owner, operation, invoice, recoveryKey, refresh }) {
  const [finding, setFinding] = useState(null)
  const [reason, setReason] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const [resolutionError, setResolutionError] = useState('')
  const [checking, setChecking] = useState(false)
  const check = useRef(null)
  useEffect(() => () => check.current?.abort(), [])
  const legacy = operation.status === 'legacy'
  const unavailable = legacy || operation.status === 'invalid'

  async function reconcile() {
    if (check.current || unavailable || adminOwner() !== owner) return
    const controller = new AbortController()
    check.current = controller
    setChecking(true)
    setFinding(null)
    try {
      const rows = await (invoice ? invoicesForSubmission(operation.body, controller.signal)
        : feesForSubmission(operation, controller.signal))
      if (controller.signal.aborted || adminOwner() !== owner) return
      if (invoice) {
        setFinding({ message: classifyInvoiceCheck(rows, operation), rows: invoiceCandidates(rows, operation) })
      } else {
        const current = operation.mode === 'create'
          ? rows.filter((row) => row.head === operation.body.head && row.sessionId === operation.body.sessionId &&
            row.classId === operation.body.classId && !row.archived)
          : rows.filter((row) => row._id === operation.record._id)
        const matches = current.length === 1 && observedFeeChange(current, operation)
        const existing = matches && operation.mode === 'create' && operation.knownIds.has(current[0]._id)
        const message = existing ? 'The matching fee existed before submission.'
          : matches ? 'The requested fee state is visible.'
            : current.length ? 'Current fee evidence does not establish the requested state.'
              : 'No fee record was found.'
        setFinding({ rows: current, message: message + ' The original request outcome remains unconfirmed.' })
      }
    } catch {
      if (!controller.signal.aborted && adminOwner() === owner) {
        setFinding({ message: 'The history check failed. The outcome remains uncertain.', rows: [] })
      }
    } finally {
      check.current = null
      if (!controller.signal.aborted) setChecking(false)
    }
  }

  function resolve(event) {
    event.preventDefault()
    if (!acknowledged || !isFinanceText(reason) || check.current || adminOwner() !== owner) return
    try {
      clearRecovery(recoveryKey)
      if (readRecovery(recoveryKey)) throw new Error()
      publish(recoveryKey, null)
      refresh('Local review resolved. This does not establish the backend outcome.')
    } catch {
      setResolutionError('Review storage is unavailable. The submission remains blocked.')
    }
  }

  return <section aria-label="Unresolved finance submission" className="space-y-3 break-words">
    <p role="status">{legacy && 'An earlier invoice submission still needs review. Its original submission details are unavailable.'}
      {!legacy && (unavailable ? 'Stored review evidence is unavailable or invalid. Review the records before resolving this local block.'
        : 'The submission outcome is uncertain. Another submission is blocked pending review.')}</p>
    {!unavailable && <p className="text-sm">{titles[operation.mode]} · {new Date(operation.startedAt).toLocaleString()}</p>}
    {!unavailable && (invoice ? <p className="break-all text-sm">
      Student {operation.body.studentId} · Fee {operation.body.feeId} · {operation.fee.head}
      {' · '}{formatInr(operation.fee.amountPaise)}{' · Due '}{operation.body.dueDate}
      {' · '}{operation.knownIds.size} prior records
    </p> : <>
      {operation.record && <p className="break-all text-sm">Fee ID: {operation.record._id}</p>}
      <FeeEvidence label="Original" record={operation.record} />
      {operation.mode === 'archive' ? <p className="text-sm">Requested state: Archived.</p>
        : <FeeEvidence label="Intended" record={{ ...operation.record, ...operation.body }} />}
    </>)}
    {unavailable ? <Button variant="outline" onClick={() => refresh()}>Refresh records</Button>
      : <Button variant="outline" loading={checking} disabled={checking} onClick={reconcile}>
        {invoice ? 'Check invoice records' : 'Check fee records'}
      </Button>}
    {finding && <>
      <p role="status">{finding.message}</p>
      <EvidenceRows rows={finding.rows} />
    </>}
    <form className="space-y-2" onSubmit={resolve}>
      <Input required label="Review reason" maxLength={180} value={reason} onChange={(event) => setReason(event.target.value)} />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
        I reviewed the available evidence and understand that resolving this local review does not prove the original outcome.
      </label>
      {resolutionError && <p role="alert">{resolutionError}</p>}
      <Button type="submit" variant="outline" disabled={!acknowledged || !isFinanceText(reason) || checking}>Resolve local review</Button>
    </form>
  </section>
}

export function FinanceActions({ owner, kind, selection, close, refresh, message }) {
  const invoice = kind === 'invoices'
  const key = owner + (invoice ? ':invoice' : ':fee')
  const pending = useSyncExternalStore(listen, () => pendingLocks.get(key))
  const operation = pending ?? readRecovery(key)
  return <>
    {message && <p role="status">{message}</p>}
    {operation?.status === 'pending' && !selection && <LoadingState label="A finance submission is in progress…" />}
    {operation && operation.status !== 'pending' &&
      <RecoveryReview owner={owner} operation={operation} invoice={invoice} recoveryKey={key} refresh={refresh} />}
    {selection && (!operation || operation.status === 'pending') &&
      <FinanceDialog owner={owner} mode={selection.mode} record={selection.record} onClose={close} onConfirmed={(notice) => {
        close()
        refresh(notice)
      }} />}
  </>
}
