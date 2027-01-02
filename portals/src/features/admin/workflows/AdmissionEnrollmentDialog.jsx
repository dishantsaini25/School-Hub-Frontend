import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, Input, SearchableSelect } from '../../../shared/components/ui/index.js'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { adminOwner } from './financeOperations.js'
import { isFinanceText } from './finance.js'
import { WorkflowDetails } from './WorkflowPresentation.jsx'
import { readAdmissionInvoice, readApplication, readDecisionReview } from './admissionApi.js'
import { clearEnrollmentReview, enrollApplication, enrollmentAcademics, enrollmentEligible, enrollmentInput,
  enrollmentSection, readEnrollment, readEnrollmentReview, recheckEnrollment, saveEnrollmentReview } from './enrollmentApi.js'

const empty = { sectionId: '', rollNo: '', studentEmail: '', studentPassword: '', parentPassword: '' }

export function AdmissionEnrollmentForm({ owner, row, onCancel, onConfirmed, onUncertain }) {
  const [values, setValues] = useState(empty)
  const [query, setQuery] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [options, setOptions] = useState(null)
  const [errors, setErrors] = useState({})
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const request = useRef(null)
  const invitation = row.enrollmentProvisioning === 'invite'

  useEffect(() => {
    const controller = new AbortController()
    void enrollmentAcademics(row, controller.signal).then(
      (data) => { if (!controller.signal.aborted && adminOwner() === owner) setOptions({ attempt, data }) },
      () => { if (!controller.signal.aborted && adminOwner() === owner) setOptions({ attempt, error: true }) },
    )
    return () => controller.abort()
  }, [row, attempt, owner])
  useLayoutEffect(() => () => request.current?.abort(), [])

  const current = options?.attempt === attempt ? options : null
  const academic = current?.data
  const section = academic?.sections.find(({ _id }) => _id === values.sectionId)
  const choice = (item) => ({ value: item._id, label: item.name })
  const visible = academic?.sections.filter((item) => item.name.toLowerCase().includes(query.trim().toLowerCase())) ?? []

  function change(field, value) {
    setValues((previous) => ({ ...previous, [field]: value }))
    setErrors((previous) => ({ ...previous, [field]: undefined }))
    setConfirmed(false)
    setMessage('')
  }

  async function submit(event) {
    event.preventDefault()
    if (request.current || !academic || !confirmed || adminOwner() !== owner ||
        readEnrollmentReview(owner) || readDecisionReview(owner)) return
    const parsed = enrollmentInput(values, invitation ? row.guardianDecision : undefined)
    if (!section) parsed.errors.sectionId = 'Choose an eligible section.'
    setErrors(parsed.errors)
    if (Object.keys(parsed.errors).length) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setMessage('')
    let dispatched = false
    const active = () => !controller.signal.aborted && adminOwner() === owner
    try {
      const [fresh, invoice, freshSection] = await Promise.all([
        readApplication(row._id, controller.signal),
        readAdmissionInvoice(row._id, controller.signal),
        enrollmentSection(row, parsed.body.sectionId, controller.signal),
      ])
      if (!active()) return
      if (!enrollmentEligible(fresh, invoice) || fresh.sessionId !== row.sessionId ||
          fresh.classId !== row.classId || !freshSection ||
          fresh.guardianAssociationVersion !== row.guardianAssociationVersion ||
          fresh.enrollmentProvisioning !== row.enrollmentProvisioning) {
        change('sectionId', '')
        setMessage('The application, payment or academic placement changed. No enrollment was sent.')
        return
      }
      if (readEnrollmentReview(owner) || readDecisionReview(owner)) throw new Error()
      saveEnrollmentReview(owner, fresh, parsed.body.sectionId)
      dispatched = true
      const enrolled = await enrollApplication(fresh, parsed.body, controller.signal)
      if (!active()) return
      clearEnrollmentReview(owner)
      onConfirmed(enrolled)
    } catch (error) {
      if (!active()) return
      if (dispatched && !error.definitive) {
        onUncertain()
        return
      }
      if (dispatched) {
        try { clearEnrollmentReview(owner) } catch { onUncertain(); return }
      }
      setMessage(!dispatched ? 'Could not verify eligibility or save the local recovery record. No enrollment was sent.'
        : ({ 400: 'Check the enrollment fields and section compatibility.',
          401: 'Sign in again before enrolling.', 403: 'You are not authorized to enroll this applicant.',
          404: 'The application or academic placement is unavailable.',
          409: 'Enrollment conflict. Check approval and payment, section capacity, both account emails and the roll number.' })[error.status]
          ?? 'Enrollment was rejected.')
    } finally {
      request.current = null
      if (active()) {
        setValues((previous) => ({ ...previous, studentPassword: '', parentPassword: '' }))
        setConfirmed(false)
        setBusy(false)
      }
    }
  }

  return <section aria-label="Admission enrollment" className="min-w-0 space-y-3 rounded-card border border-silver-linen p-3">
    <h3 className="text-lg font-semibold">Admission enrollment</h3>
    {!current && <LoadingState label="Loading academic placement…" />}
    {current?.error && <ErrorState title="Academic placement unavailable" message="Active academic records could not be verified."
      onRetry={() => { change('sectionId', ''); setQuery(''); setAttempt((value) => value + 1) }} />}
    {academic && <form noValidate onSubmit={submit} className="space-y-3">
      <fieldset className="min-w-0 space-y-3">
        <legend className="font-semibold">Academic placement</legend>
        <p className="text-sm">Session: {academic.session.name} · Class: {academic.klass.name}</p>
        {!academic.sections.length && <p>No active sections match this application.</p>}
        <SearchableSelect label="Enrollment section" value={values.sectionId} selectedOption={section && choice(section)}
          search={query} onSearchChange={setQuery} options={visible.map(choice)}
          disabled={busy || !academic.sections.length} onChange={(id) => change('sectionId', id)} />
        {errors.sectionId && <p role="alert" className="text-sm text-error">{errors.sectionId}</p>}
        {section && <p className="text-sm text-accessible-muted">Section capacity: {section.capacity}. The server checks available seats on submission.</p>}
        <Input required label="Roll number" maxLength={180} value={values.rollNo}
          helperText="Use the roll number assigned for this placement."
          error={errors.rollNo} disabled={busy} onChange={(event) => change('rollNo', event.target.value)} />
      </fieldset>
      <fieldset className="min-w-0 space-y-3">
        <legend className="font-semibold">{invitation ? 'Accounts and guardian' : 'New accounts'}</legend>
        <p className="text-sm text-accessible-muted">{row.guardianDecision?.mode === 'existing'
          ? 'Enrollment invites the student and links the verified existing Parent. Their account remains unchanged.'
          : invitation ? 'Enrollment invites the Student and new Parent and creates their Guardian link.'
            : 'Enrollment creates the student account, parent account, and Guardian link together.'}</p>
        <Input required label="Student email" type="email" value={values.studentEmail}
          helperText="Use the email address for the new student account."
          error={errors.studentEmail} disabled={busy} onChange={(event) => change('studentEmail', event.target.value)} />
        {!invitation && ['studentPassword', 'parentPassword'].map((field) => <Input key={field} required
          label={field === 'studentPassword' ? 'Student initial password' : 'Parent initial password'}
          helperText="At least 12 characters and at most 72 UTF-8 bytes."
          autoComplete="new-password" type="password" value={values[field]} error={errors[field]}
          disabled={busy} onChange={(event) => change(field, event.target.value)} />)}
      </fieldset>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy}
        onChange={(event) => setConfirmed(event.target.checked)} />I confirm this applicant, section, and account information.</label>
      <Button type="submit" loading={busy} disabled={busy || !confirmed || !academic.sections.length}>Confirm enrollment</Button>
    </form>}
    {message && <p role="alert">{message}</p>}
    <Button variant="outline" disabled={busy} onClick={onCancel}>Cancel enrollment</Button>
  </section>
}

export function EnrollmentPlacement({ row, owner, confirmed }) {
  const [placement, setPlacement] = useState(null)
  useEffect(() => {
    if (confirmed) return
    const controller = new AbortController()
    void readEnrollment(row, controller.signal).then(
      (value) => { if (!controller.signal.aborted && adminOwner() === owner) setPlacement(value ?? false) },
      () => { if (!controller.signal.aborted && adminOwner() === owner) setPlacement(false) },
    )
    return () => controller.abort()
  }, [confirmed, row, owner])
  const value = confirmed ?? placement
  if (!value) return <p>{value === false ? 'Enrollment details unavailable.' : 'Loading enrollment details…'}</p>
  return <section aria-label="Verified enrollment" className="space-y-2 rounded-card border border-silver-linen p-3">
    <h3 className="font-semibold">Verified enrollment</h3>
    <WorkflowDetails entries={[[ 'Section ID', value.sectionId ], [ 'Roll number', value.rollNo ]]} />
  </section>
}

export function EnrollmentReview({ owner, evidence, onResolved }) {
  const [finding, setFinding] = useState('')
  const [reason, setReason] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const [busy, setBusy] = useState(false)
  const request = useRef(null)
  useLayoutEffect(() => () => request.current?.abort(), [])

  async function check() {
    if (request.current || evidence.invalid || adminOwner() !== owner) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    try {
      const message = await recheckEnrollment(evidence, controller.signal)
      if (!controller.signal.aborted && adminOwner() === owner) setFinding(message)
    } catch {
      if (!controller.signal.aborted && adminOwner() === owner) setFinding('Application or enrollment evidence is unavailable.')
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  function resolve(event) {
    event.preventDefault()
    if (!acknowledged || !isFinanceText(reason) || request.current || adminOwner() !== owner) return
    try {
      clearEnrollmentReview(owner)
      onResolved()
    } catch { setFinding('Recovery storage could not be cleared. Enrollment remains blocked.') }
  }

  return <section aria-label="Unresolved enrollment" className="space-y-3 break-words rounded-card border border-silver-linen p-4">
    <h2 className="text-lg font-semibold">Administrator review required</h2>
    <p role="status">{evidence.invalid ? 'Enrollment recovery storage is unavailable or malformed.'
      : 'Enrollment outcome unconfirmed for application ' + evidence.applicationId + '.'}</p>
    {!evidence.invalid && <>
      <p className="text-sm text-accessible-muted">Check current enrollment records without repeating the submission.</p>
      <Button variant="outline" onClick={check} loading={busy} disabled={busy}>Check enrollment records</Button>
    </>}
    {finding && <p role="status" className="rounded-control bg-ivory-mist p-3">{finding}</p>}
    <form className="space-y-2" onSubmit={resolve}>
      <Input label="Enrollment review reason" required maxLength={180} value={reason}
        onChange={(event) => setReason(event.target.value)} />
      <label className="flex gap-2"><input type="checkbox" checked={acknowledged}
        onChange={(event) => setAcknowledged(event.target.checked)} />I reviewed the available enrollment evidence.</label>
      <Button type="submit" variant="outline" disabled={busy || !acknowledged || !isFinanceText(reason)}>
        Resolve local enrollment review
      </Button>
    </form>
  </section>
}
