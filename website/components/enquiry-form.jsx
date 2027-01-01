'use client'

import { useRef, useState, useSyncExternalStore } from 'react'
import { createEnquirySubmission, fieldRules } from '../lib/enquiry.js'

const messages = {
  validation: 'Check the highlighted fields.',
  invalid: 'The school could not accept these details. Check your entries and try again.',
  'rate-limit': 'Too many enquiries were sent. Wait a minute before trying again.',
  unavailable: 'The enquiry service is unavailable. Please try again later.',
  uncertain: 'We could not confirm receipt. The school may already have received your enquiry.',
  expired: 'Receipt recovery has expired. The school may already have received your enquiry.',
}
const retryMessages = {
  invalid: 'The retry was rejected. Check the original receipt or dismiss this attempt to edit your details.',
  'rate-limit': 'The retry was rate-limited. Wait a minute before trying again.',
  unavailable: 'The enquiry service could not accept the retry. Please try again later.',
  rejected: 'The enquiry service rejected this request. You can still check the original receipt.',
}
const subscribe = () => () => {}
const browserSnapshot = () => true
const serverSnapshot = () => false

export function EnquiryForm() {
  const [submission] = useState(() => createEnquirySubmission())
  const [state, setState] = useState({ kind: 'idle' })
  const buttons = useRef(null)
  const interactive = useSyncExternalStore(subscribe, browserSnapshot, serverSnapshot)
  const pending = state.kind === 'pending'
  const uncertain = state.kind === 'uncertain' || (interactive && state.kind === 'idle' && submission.hasPending())
  const expired = state.kind === 'expired'
  const unresolved = uncertain || expired

  const fieldErrors = state.errors ?? Object.fromEntries(
    (state.fields ?? []).map(key => [key, `Check your ${fieldRules[key].label.toLowerCase()}.`]),
  )

  async function handleSubmit(event) {
    event.preventDefault()
    const form = event.currentTarget
    const values = Object.fromEntries(new FormData(form))

    await submission.submit(values, outcome => {
      setState(outcome)
      if (outcome.kind === 'success') form.reset()
      if (outcome.kind === 'validation') form.elements[Object.keys(outcome.errors)[0]].focus()
    })
  }

  return (
    <form className="enquiry-form" method="post" onSubmit={handleSubmit} noValidate>
      <noscript><p>Enable JavaScript to send an enquiry.</p></noscript>
      <fieldset className="form-fields" disabled={!interactive} aria-busy={pending}>
        {Object.entries(fieldRules).map(([key, { label, ...rules }]) => {
          const Input = key === 'message' ? 'textarea' : 'input'
          const id = 'enquiry-' + key
          return <div key={key} className="form-field">
            <label htmlFor={id}>{label}</label>
            <Input {...rules} id={id} name={key} required readOnly={pending || unresolved}
              rows={key === 'message' ? 6 : undefined}
              aria-invalid={fieldErrors[key] ? true : undefined}
              aria-describedby={fieldErrors[key] ? id + '-error' : undefined} />
            {fieldErrors[key] && <p id={id + '-error'} className="form-error">{fieldErrors[key]}</p>}
          </div>
        })}
      </fieldset>
      <div className="form-feedback">
        <p role="status">{pending ? 'Sending your enquiry…' : state.kind === 'success'
          ? `Enquiry received. Your reference is ${state.ticketId}.` : ''}</p>
        <p role="alert" className="form-error">{messages[uncertain ? 'uncertain' : state.kind]}</p>
        {state.feedback && <p role="alert" className="form-error">{retryMessages[state.feedback]}</p>}
      </div>
      <div ref={buttons} className="form-actions">
        <button className="action" type="submit" disabled={!interactive || pending || unresolved}>
          {pending ? 'Sending…' : 'Send enquiry'} <span aria-hidden="true">→</span>
        </button>
        {uncertain && <button type="button" className="action action--secondary"
          onClick={() => submission.check(setState)}>Check enquiry receipt</button>}
        {uncertain && submission.canRetry() && <button type="button" className="action action--secondary"
          onClick={() => submission.retry(setState)}>Retry the same enquiry</button>}
        {unresolved && <button type="button" className="action action--secondary" onClick={() => {
          submission.acknowledge()
          setState({ kind: 'idle' })
          requestAnimationFrame(() => buttons.current?.querySelector('button')?.focus())
        }}>Dismiss unresolved enquiry</button>}
      </div>
    </form>
  )
}
