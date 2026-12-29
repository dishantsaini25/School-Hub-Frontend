'use client'

import { useEffect, useRef, useState } from 'react'
import { Action } from './editorial.jsx'
import { readAdmissionClasses } from '../lib/api.js'
import { applicationFields, createApplicationSubmission, validateApplication } from '../lib/admissions.js'

const submissionMessages = {
  invalid: 'The school could not accept these details. Check the form and try again.',
  'class-unavailable': 'That class is no longer available. Choose from the updated list.',
  'session-unavailable': 'Admissions are unavailable for the current academic session. Contact the school for help.',
  'email-unavailable': 'The school could not accept this email address. Contact the school for help.',
  'rate-limit': 'Too many requests. Wait a minute before trying again.',
  unavailable: 'The application service is unavailable. Please try again later.',
}

const recoveryMessages = {
  denied: 'We could not verify receipt yet. Your application may still have been received.',
  conflict: 'The school already has different details for this submission. Check for the original application or contact the school.',
  'rate-limit': 'Too many requests. Wait a minute before checking again.',
  unavailable: 'The service is unavailable. Please try checking again later.',
}

function TrackingDetails({ applicationId, statusToken, saved }) {
  const [feedback, setFeedback] = useState('')
  const heading = useRef(null)
  useEffect(() => { heading.current?.focus() }, [])

  async function copy(value, label) {
    try {
      await navigator.clipboard.writeText(value)
      setFeedback(`${label} copied.`)
    } catch {
      setFeedback('Clipboard access is unavailable. Select and copy the details from this page.')
    }
  }

  return <section aria-labelledby="application-received">
    <h2 id="application-received" ref={heading} tabIndex={-1}>Application received</h2>
    <p>Save both details to track your application. Keep the tracking token private.</p>
    <dl className="admissions-details">
      <div><dt>Application reference</dt><dd><code>{applicationId}</code></dd>
        <dd><button className="action action--secondary" type="button"
          onClick={() => copy(applicationId, 'Application reference')}>Copy Reference</button></dd>
      </div>
      <div><dt>Tracking token</dt><dd><code>{statusToken}</code></dd>
        <dd><button className="action action--secondary" type="button"
          onClick={() => copy(statusToken, 'Tracking token')}>Copy Token</button></dd>
      </div>
    </dl>
    <div className="form-actions">
      <button className="action action--secondary" type="button"
        onClick={() => copy(`Application reference: ${applicationId}\nTracking token: ${statusToken}`, 'Tracking details')}>
        Copy Tracking Details
      </button>
      <button className="action" type="button" onClick={saved}>I saved my tracking details</button>
      <Action href="/admissions/track" variant="secondary">Track Application</Action>
    </div>
    <p role="status">{feedback}</p>
  </section>
}

export function AdmissionsForm() {
  const [state, setState] = useState({ kind: 'loading' })
  const [classVersion, refreshClasses] = useState(0)
  const [classResponse, setClassResponse] = useState(null)
  const [classId, setClassId] = useState('')
  const [errors, setErrors] = useState({})
  const controller = useRef(null)
  const recoveryHeading = useRef(null)
  const classResult = classResponse?.version === classVersion ? classResponse.result : { kind: 'loading' }
  const classes = classResult.data ?? []
  const pending = state.kind === 'sending'
  const recoveryVisible = state.kind === 'uncertain' || state.kind === 'checking'

  useEffect(() => {
    const submission = createApplicationSubmission(next => {
      if (next.feedback === 'class-unavailable' && next.kind === 'idle') {
        setClassId('')
        refreshClasses(version => version + 1)
      }
      setState(next)
    })
    controller.current = submission
    submission.restore()
    window.addEventListener('pageshow', submission.expire)
    document.addEventListener('visibilitychange', submission.expire)
    return () => {
      submission.stop()
      window.removeEventListener('pageshow', submission.expire)
      document.removeEventListener('visibilitychange', submission.expire)
    }
  }, [])

  useEffect(() => {
    const request = new AbortController()
    readAdmissionClasses({ signal: request.signal }).then(result => {
      if (!request.signal.aborted) setClassResponse({ version: classVersion, result })
    })
    return () => request.abort()
  }, [classVersion])

  useEffect(() => {
    if (recoveryVisible) recoveryHeading.current?.focus()
  }, [recoveryVisible])

  function handleSubmit(event) {
    event.preventDefault()
    if (state.kind !== 'idle' || !classes.length) return
    const form = event.currentTarget
    const { body, errors } = validateApplication(Object.fromEntries(new FormData(form)), classes)
    setErrors(errors)
    const invalid = Object.keys(errors)[0]
    if (invalid) {
      form.elements[invalid].focus()
      return
    }
    controller.current?.start(body)
  }

  function clearError(key) {
    if (errors[key]) setErrors({ ...errors, [key]: undefined })
  }

  return <div className="container section admissions-content">
    {state.kind === 'loading' && <p role="status">Checking for a saved submission…</p>}
    {['idle', 'sending', 'loading'].includes(state.kind) &&
      <form method="post" onSubmit={handleSubmit} noValidate autoComplete="off" className="enquiry-form">
        <noscript><p>Enable JavaScript to submit an application.</p></noscript>
        <fieldset className="form-fields" disabled={state.kind !== 'idle'} aria-busy={pending}>
          {Object.entries(applicationFields).map(([key, { label, ...attributes }]) => <div className="form-field" key={key}>
            <label htmlFor={'apply-' + key}>{label}</label>
            <input {...attributes} id={'apply-' + key} name={key} required
              aria-invalid={errors[key] ? true : undefined}
              aria-describedby={errors[key] ? 'apply-' + key + '-error' : undefined}
              onChange={() => clearError(key)} />
            {errors[key] && <p className="form-error" id={'apply-' + key + '-error'}>{errors[key]}</p>}
          </div>)}
          <div className="form-field">
            <label htmlFor="apply-class">Class</label>
            <select id="apply-class" name="classId" required disabled={!classes.length} value={classId}
              className="admissions-class-select" aria-describedby={errors.classId ? 'apply-class-error' : undefined}
              aria-invalid={errors.classId ? true : undefined}
              onChange={event => { setClassId(event.target.value); clearError('classId') }}>
              <option value="">Choose a class</option>
              {classes.map(({ _id, name }) => <option key={_id} value={_id}>{name}</option>)}
            </select>
            {errors.classId && <p className="form-error" id="apply-class-error">{errors.classId}</p>}
          </div>
        </fieldset>
        <div className="form-feedback">
          <p role="status">{pending ? 'Sending your application…' : classResult.kind === 'loading'
            ? 'Loading available classes…' : classResult.kind === 'ok' && !classes.length
              ? 'There are no classes available for applications at the moment.' : ''}</p>
          <p role="alert" className="form-error">{submissionMessages[state.feedback]
            ?? (classResult.kind === 'unavailable' ? 'Available classes could not be loaded.'
              : classResult.kind === 'rate-limit' ? submissionMessages['rate-limit'] : '')}</p>
        </div>
        <div className="form-actions">
          <button className="action" type="submit" disabled={state.kind !== 'idle' || !classes.length}>
            {pending ? 'Sending…' : 'Submit Application'}
          </button>
          {['rate-limit', 'unavailable'].includes(classResult.kind) &&
            <button className="action action--secondary" type="button" onClick={() => refreshClasses(version => version + 1)}>
              Retry Loading Classes
            </button>}
        </div>
      </form>}
    {recoveryVisible && <section aria-labelledby="submission-recovery">
      <h2 ref={recoveryHeading} tabIndex={-1} id="submission-recovery">Check your submission</h2>
      <p>The school may have received your application. Check for it using the details saved in this tab.</p>
      <p role="status">{state.kind === 'checking' ? 'Checking for your application…' : recoveryMessages[state.feedback]}</p>
      <div className="form-actions">
        <button className="action" type="button" disabled={state.kind === 'checking'}
          onClick={() => controller.current?.check()}>Check Submission</button>
        {state.canRetry && <button className="action action--secondary" type="button"
          onClick={() => controller.current?.retry()}>Retry Identical Submission</button>}
      </div>
      <p>Recovery details are kept in this tab for up to 24 hours. Closing the tab or losing its stored data can prevent recovery.</p>
    </section>}
    {state.kind === 'confirmed' && <TrackingDetails applicationId={state.applicationId} statusToken={state.statusToken}
      saved={() => controller.current?.saved()} />}
    {state.kind === 'saved' && <section>
      <h2>Tracking details saved</h2>
      <div className="form-actions">
        <Action href="/admissions/track">Track Application</Action>
        <button className="action action--secondary" type="button" onClick={() => {
          setClassId('')
          setErrors({})
          controller.current?.startAnother()
        }}>Apply for Another Student</button>
      </div>
    </section>}
    {state.kind === 'expired' && <p role="alert">The recovery details for this submission are no longer available.
      The school may have received it. Contact the school for help before sending another application.</p>}
    {state.kind === 'storage-error' && <section>
      <p role="alert">This tab’s recovery storage is unavailable. Check your browser settings and reload this page.
        If you previously submitted an application, contact the school for help before sending another.</p>
      <button className="action action--secondary" type="button" onClick={() => window.location.reload()}>Reload Page</button>
    </section>}
    <div className="form-actions"><Action href="/contact#enquiry" variant="secondary">Contact the School</Action>
      <Action href="/admissions" variant="secondary">Back to Admissions</Action></div>
  </div>
}
