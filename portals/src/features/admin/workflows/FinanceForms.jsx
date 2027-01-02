
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { adminOwner, clearRecovery, listen, newIssuanceKey, pendingLocks, persistRecovery, publish, readRecovery } from './financeOperations.js'
import { Button, Input, Modal, Pagination, SearchableSelect } from '../../../shared/components/ui/index.js'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { WorkflowDetails } from './WorkflowPresentation.jsx'
import { classifyInvoiceCheck, feeInput, formatInr, invoiceCandidates, invoiceInput, isFinanceText, observedFeeChange, paiseInput } from './finance.js'
import { archiveFeeLabels, eligibleEnrollment, feeReferences, feesForSubmission, invoicesForSubmission,
  readInvoiceFee, recoverInvoice, searchInvoiceFees, searchInvoiceStudents, writeFee, writeInvoice } from './financeApi.js'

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

function useRead(load, delay = 0) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)
  const retry = () => setAttempt((current) => current + 1)
  useEffect(() => {
    if (!load) return
    const controller = new AbortController()
    const timer = globalThis.setTimeout(() => {
      void load(controller.signal).then(
        (data) => { if (!controller.signal.aborted) setResult({ load, attempt, data, status: 'ready' }) },
        (error) => { if (!controller.signal.aborted) setResult({ load, attempt, error, status: 'error' }) },
      )
    }, delay)
    return () => {
      globalThis.clearTimeout(timer)
      controller.abort()
    }
  }, [load, attempt, delay])

  return { ...(result?.load === load && result.attempt === attempt ? result : { status: load ? 'loading' : 'idle' }), retry }
}

export function ArchiveFeeSummary({ record, labels }) {
  return <section aria-label="Fee structure to archive" className="space-y-3 rounded-card border border-silver-linen p-3">
    <WorkflowDetails entries={[
      ['Fee head', record.head], ['Academic session', labels?.session ?? record.sessionId],
      ['Class', labels?.klass ?? record.classId], ['Amount', formatInr(record.amountPaise)],
    ]} />
    <p className="text-sm text-accessible-muted">Previously issued invoices retain their existing financial values.</p>
  </section>
}

const labelForName = (row) => row.name
const studentLabel = (row) => row.name + ' (' + row.email + ')'
const feeLabel = (row) => row.head + ' · ' + formatInr(row.amountPaise) + ' · ' + row._id
const choice = (row, label) => row && { value: row._id, label: label(row) }

function FinanceSelect({ label, selected, rows, labelForRow = labelForName, search, onSearchChange, select, busy, loading, unavailable, error }) {
  return <div className="min-w-0 space-y-1">
    <SearchableSelect label={label} value={selected?._id ?? ''} selectedOption={choice(selected, labelForRow)}
      search={search} onSearchChange={onSearchChange} options={rows.map((row) => choice(row, labelForRow))}
      onChange={(id) => select(rows.find((row) => row._id === id))} disabled={busy} loading={loading}
      error={unavailable} />
    {error && <p role="alert" className="text-sm text-error">{error}</p>}
  </div>
}

function AcademicSelect({ rows, value, ...props }) {
  const [search, setSearch] = useState('')
  const selected = rows.find((row) => row._id === value)
  const visible = rows.filter((row) => row.name.toLowerCase().includes(search.trim().toLowerCase()))
  return <FinanceSelect {...props} selected={selected} rows={visible} search={search} onSearchChange={setSearch} />
}

function InvoiceSelect({ load, ...props }) {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const q = search.trim()
  const tooLong = q.length > 180
  const loadOptions = useCallback((signal) => load(q, page, signal), [load, q, page])
  const read = useRead(tooLong ? null : loadOptions, 250)
  const unavailable = tooLong ? 'Enter at most 180 characters.' : read.error?.message
  return <div className="min-w-0 space-y-2">
    <FinanceSelect {...props} search={search} onSearchChange={(value) => { setSearch(value); setPage(1) }}
      rows={read.data?.rows ?? []} loading={read.status === 'loading'} unavailable={unavailable} />
    {read.error && <Button variant="outline" size="sm" onClick={read.retry}>Retry {props.label.toLowerCase()} search</Button>}
    {read.data?.pagination.totalPages > 1 && !props.busy &&
      <Pagination label={props.label + ' option pages'} pagination={read.data.pagination} onPageChange={setPage} />}
  </div>
}

function FeeFields({ mode, references, values, errors, change, changeValue, busy }) {
  if (mode === 'archive') return (
    <Input required maxLength={180} label="Archive reason" helperText="Record why this fee structure is being archived."
      disabled={busy} value={values.reason}
      error={errors.reason} onChange={change('reason')} />
  )
  return <>
    <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2">
      <legend className="mb-2 font-semibold">Academic scope</legend>
      <AcademicSelect label="Academic session" busy={busy} value={values.sessionId}
        rows={references.sessions} error={errors.sessionId} select={(row) => changeValue('sessionId', row._id)} />
      <AcademicSelect label="Class" busy={busy} value={values.classId}
        rows={references.classes} error={errors.classId} select={(row) => changeValue('classId', row._id)} />
    </fieldset>
    <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2">
      <legend className="mb-2 font-semibold">Fee details</legend>
      <Input required maxLength={180} label="Fee head" disabled={busy} value={values.head}
        error={errors.head} onChange={change('head')} />
      <Input required inputMode="decimal" maxLength={10} label="Amount (INR)" disabled={busy} value={values.amount}
        helperText="Enter rupees with up to two decimal places." error={errors.amount} onChange={change('amount')} />
    </fieldset>
  </>
}

function InvoiceFields({ student, fee, chooseStudent, chooseFee, eligibility, values, errors, change, busy }) {
  return <>
    <InvoiceSelect label="Student" load={searchInvoiceStudents} labelForRow={studentLabel}
      selected={student} select={chooseStudent} error={errors.studentId} busy={busy} />
    <InvoiceSelect label="Fee structure" load={searchInvoiceFees} labelForRow={feeLabel}
      selected={fee} select={chooseFee} error={errors.feeId} busy={busy} />
    <Input required type="date" label="Due date" disabled={busy} value={values.dueDate}
      error={errors.dueDate} onChange={change('dueDate')} />
    {(student || fee) && <section aria-label="Invoice preview" className="space-y-2 rounded-card border border-silver-linen p-3 text-sm">
      <h3 className="font-semibold">Invoice preview</h3>
      <dl className="grid gap-2 [overflow-wrap:anywhere] sm:grid-cols-2">
        {student && <div><dt>Student</dt><dd className="font-semibold">{student.name}</dd></div>}
        {fee && <div><dt>Fee head</dt><dd className="font-semibold">{fee.head}</dd></div>}
        {fee && <div><dt>Amount preview</dt><dd className="font-semibold">{formatInr(fee.amountPaise)}</dd></div>}
        {values.dueDate && <div><dt>Due date</dt><dd className="font-semibold">{values.dueDate}</dd></div>}
      </dl>
      <p className="text-accessible-muted">The server determines the issued amount from the current fee structure.</p>
    </section>}
    {eligibility.status === 'loading' && <LoadingState label="Checking enrollment…" />}
    {eligibility.status === 'error' && <ErrorState title="Unable to verify enrollment"
      message={eligibility.error.message} onRetry={eligibility.retry} />}
    {eligibility.status === 'ready' && !eligibility.data &&
      <p role="alert">The student needs an active enrollment in the fee’s session and class.</p>}
  </>
}

function ErrorMessage({ error }) {
  if (!error) return null
  return <p role="alert" className="rounded-control bg-red-50 p-3 text-sm text-red-800">{error.message}</p>
}

export function FinanceDialog({ owner, mode, record, onClose, onConfirmed }) {
  const [values, setValues] = useState(() => initialForm(mode, record))
  const [errors, setErrors] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [duplicateRows, setDuplicateRows] = useState([])
  const [repeat, setRepeat] = useState(false)
  const [student, setStudent] = useState(null)
  const [fee, setFee] = useState(null)
  const lock = useRef(false)
  const dialogRead = useRef(null)
  const cancel = useRef(null)
  useEffect(() => () => dialogRead.current?.abort(), [])
  const invoice = mode === 'invoice'
  const key = owner + (invoice ? ':invoice' : ':fee')
  const archive = mode === 'archive'
  const references = useRead(invoice || archive ? null : feeReferences)
  const loadArchiveLabels = useCallback((signal) => archiveFeeLabels(record, signal), [record])
  const archiveLabels = useRead(archive ? loadArchiveLabels : null)
  const loadEligibility = useCallback((signal) => eligibleEnrollment(student._id, fee, signal), [student, fee])
  const eligibility = useRead(student && fee ? loadEligibility : null)
  const ready = invoice || archive || references.status === 'ready'

  function changeValue(name, value) {
    setValues((current) => ({ ...current, [name]: value }))
    setError(null)
    setDuplicateRows([])
    setRepeat(false)
    setErrors((current) => ({ ...current, [name]: undefined, form: undefined }))
  }
  const change = (name) => (event) => changeValue(name, event.target.value)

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
    const current = () => !controller.signal.aborted && pendingLocks.get(key) === attempt && adminOwner() === owner
    let dispatched = false
    try {
      if (invoice) {
        const freshFee = await readInvoiceFee(body.feeId, controller.signal)
        if (!current()) return
        if (['sessionId', 'classId', 'head', 'amountPaise'].some((field) => freshFee[field] !== fee[field])) {
          setFee(freshFee)
          setDuplicateRows([])
          setRepeat(false)
          setErrors({ form: 'The fee structure changed. Review the updated details before issuing.' })
          publish(key, null)
          return
        }
      }
      const prior = invoice ? await invoicesForSubmission(body, controller.signal)
        : mode === 'create' ? await feesForSubmission(attempt, controller.signal) : []
      if (!current()) return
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
      try {
        if (invoice) attempt.issuanceKey = newIssuanceKey()
        persistRecovery(key, attempt)
      } catch {
        throw new Error('Submission is unavailable because this tab cannot retain review evidence.')
      }
      dispatched = true
      const row = invoice ? await writeInvoice(body, attempt.issuanceKey) : await writeFee(mode, record, body)
      if (pendingLocks.get(key) !== attempt) return
      clearRecovery(key)
      publish(key, null)
      if (!controller.signal.aborted) onConfirmed(invoice ? 'Invoice issued for ' + formatInr(row.amountPaise) + '.'
        : mode === 'archive' ? 'Fee structure archived.' : mode === 'edit' ? 'Fee structure updated.' : 'Fee structure created.')
    } catch (failure) {
      if (pendingLocks.get(key) !== attempt) return
      if (!dispatched || (failure.definitive && (!invoice || failure.status !== 409))) {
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
  return <Modal open title={titles[mode]} onClose={dismiss} initialFocusRef={archive ? cancel : undefined}
    dismissOnEscape={!busy && !archive} dismissOnBackdrop={!busy && !archive}>
    {references.status === 'loading' && <LoadingState label="Loading finance options…" />}
    {references.status === 'error' && <ErrorState title="Unable to load finance options"
      message={references.error.message} onRetry={references.retry} />}
    {ready && <form className="space-y-4" onSubmit={submit} noValidate>
      {archive && <ArchiveFeeSummary record={record} labels={archiveLabels.data} />}
      {invoice ? <InvoiceFields {...{ student, fee, eligibility, values, errors, change, busy }}
        chooseStudent={(row) => { setStudent(row); changeValue('studentId', row._id) }}
        chooseFee={(row) => { setFee(row); changeValue('feeId', row._id) }} />
        : <FeeFields {...{ mode, references: references.data, values, errors, change, changeValue, busy }} />}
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
      {busy && <p role="status" className="text-sm text-accessible-muted">Submitting for verification. Keep this dialog open.</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant={archive ? 'destructive' : 'primary'}
          loading={busy} disabled={busy || (invoice && (eligibility.status === 'loading' || (duplicateRows.length > 0 && !repeat)))}>{saveLabels[mode]}</Button>
        <Button ref={cancel} variant="outline" disabled={busy} onClick={dismiss}>Cancel</Button>
      </div>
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
      if (invoice && operation.issuanceKey) {
        const row = await recoverInvoice(operation, controller.signal)
        if (!controller.signal.aborted && adminOwner() === owner) {
          setFinding({ message: 'The server confirmed this invoice issuance.', rows: [row] })
        }
        return
      }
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
    } catch (error) {
      if (!controller.signal.aborted && adminOwner() === owner) {
        const message = invoice && operation.issuanceKey && error.status === 404
          ? 'No committed invoice was found for this key. The outcome remains uncertain.'
          : 'The history check failed. The outcome remains uncertain.'
        setFinding({ message, rows: [] })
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

  return <section aria-label="Unresolved finance submission" className="space-y-3 rounded-card border border-silver-linen p-4 [overflow-wrap:anywhere]">
    <h2 className="text-lg font-semibold">Administrator review required</h2>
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
      : <>
        <p className="text-sm text-accessible-muted">Check the current records without repeating the submission.</p>
        <Button variant="outline" loading={checking} disabled={checking} onClick={reconcile}>
          {invoice ? 'Check invoice records' : 'Check fee records'}
        </Button>
      </>}
    {finding && <div className="space-y-2 rounded-control bg-ivory-mist p-3">
      <h3 className="font-semibold">Readback evidence</h3>
      <p role="status">{finding.message}</p>
      <EvidenceRows rows={finding.rows} />
    </div>}
    <form className="space-y-3 border-t border-silver-linen pt-3" onSubmit={resolve}>
      <Input required label="Review reason" maxLength={180} value={reason} onChange={(event) => setReason(event.target.value)}
        helperText="Explain why you are resolving this review." />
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
