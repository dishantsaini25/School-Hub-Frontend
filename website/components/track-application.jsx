'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ApplicantCheckout } from './applicant-checkout.jsx'
import { Action } from './editorial.jsx'
import {
  applicationIdFormat, applicationStatuses, applicationTokenFormat, readApplicationStatus,
} from '../lib/api.js'

const subscribe = () => () => {}
const browserSnapshot = () => true
const serverSnapshot = () => false
const messages = {
  invalid: 'Check the highlighted fields.',
  denied: 'We could not find an application with those tracking details. Check both entries and try again.',
  'rate-limit': 'Too many requests. Wait a minute before checking again.',
  unavailable: 'Application status is unavailable. Please try again.',
}

function Field({ name, label, error, ...attributes }) {
  const id = 'track-' + name
  return <div className="form-field">
    <label htmlFor={id}>{label}</label>
    <input {...attributes} id={id} name={name} required autoComplete="off" spellCheck={false}
      aria-invalid={error ? true : undefined} aria-describedby={error ? id + '-error' : undefined} />
    {error && <p id={id + '-error'} className="form-error">{error}</p>}
  </div>
}

export function TrackApplication({ checkoutAdapter } = {}) {
  const [state, setState] = useState({ kind: 'idle' })
  const request = useRef(null)
  const authorization = useRef(null)
  const attempts = useRef(new Set())
  const checkoutKey = useRef(0)
  const interactive = useSyncExternalStore(subscribe, browserSnapshot, serverSnapshot)
  const pending = state.kind === 'loading'

  function cancelLookup() {
    request.current?.abort()
    request.current = null
    authorization.current?.abort()
    authorization.current = null
  }

  useEffect(() => cancelLookup, [])

  async function handleSubmit(event) {
    event.preventDefault()
    if (!interactive || request.current) return
    const form = event.currentTarget
    const fields = new FormData(form)
    const reference = String(fields.get('reference')).trim()
    const statusToken = String(fields.get('statusToken')).trim()
    const errors = {}
    if (!applicationIdFormat.test(reference)) errors.reference = 'Enter the 24-character application reference.'
    if (!applicationTokenFormat.test(statusToken)) errors.statusToken = 'Enter the 64-character tracking token.'
    const invalid = Object.keys(errors)[0]
    if (invalid) {
      setState({ kind: 'invalid', errors })
      form.elements[invalid].focus()
      return
    }
    cancelLookup()
    const lookup = new AbortController()
    request.current = lookup
    setState({ kind: 'loading' })
    const result = await readApplicationStatus({ reference, statusToken }, { signal: lookup.signal })
    if (request.current !== lookup) return
    request.current = null
    if (result.kind === 'ok') {
      authorization.current = lookup
      setState({ ...result, checkoutKey: ++checkoutKey.current, checkout: { credentials: { reference, statusToken }, signal: lookup.signal, attempts: attempts.current } })
    } else setState(result)
  }

  return <div className="container section admissions-content">
    <form method="post" noValidate aria-busy={pending} onSubmit={handleSubmit} onChange={() => {
      cancelLookup()
      setState({ kind: 'idle' })
    }}>
      <noscript><p>Enable JavaScript to check application status.</p></noscript>
      <fieldset className="form-fields" disabled={!interactive}>
        <Field name="reference" label="Application reference" error={state.errors?.reference} autoCapitalize="none" />
        <Field name="statusToken" label="Tracking token" error={state.errors?.statusToken} type="password" />
      </fieldset>
      <div className="form-actions">
        <button className="action" type="submit" disabled={!interactive || pending}>
          {pending ? 'Checking…' : 'Check Status'}
        </button>
      </div>
    </form>
    <div className="form-feedback">
      <p role="status">{pending ? 'Checking application status…' : state.kind === 'ok'
        ? `Application status: ${applicationStatuses[state.data.status]}` : ''}</p>
      <p role="alert" className="form-error">{messages[state.kind]}</p>
      {state.kind === 'ok' && <ApplicantCheckout key={state.checkoutKey} snapshot={state.data} {...state.checkout} adapter={checkoutAdapter} />}
    </div>
    <div className="form-actions">
      <Action href="/contact#enquiry" variant="secondary">Contact the School</Action>
      <Action href="/admissions" variant="secondary">Back to Admissions</Action>
    </div>
  </div>
}
