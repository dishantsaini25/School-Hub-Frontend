import { useLayoutEffect, useRef, useState } from 'react'
import { useSelector, useStore } from 'react-redux'
import { normalizeError } from '../../../shared/api/errors.js'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { Button } from '../../../shared/components/ui/Button.jsx'
import { Field } from '../../../shared/components/ui/Field.jsx'
import { useField } from '../../../shared/hooks/useField.js'
import { queryParentPolicy } from '../api.js'
import { selectParentSession } from '../childSlice.js'
import { validatePolicyQuestion } from '../policyData.js'

const instructions = 'Ask about general school policies. Leave out names, contact details and student information.'
const emptyForm = (session) => ({ session, question: '', fieldError: '', outcome: null })

function PolicyResult({ outcome, retry }) {
  if (!outcome) return null
  if (outcome.kind === 'loading') return <LoadingState label="Checking school policies…" />
  if (outcome.kind === 'error') {
    const { error } = outcome
    if (['UNAUTHORIZED', 'FORBIDDEN', 'STALE_SESSION', 'DISPLACED'].includes(error.code)) {
      return <ErrorState title="Policy access unavailable" message="Sign in again to ask a policy question." />
    }
    return <ErrorState title="Policy assistance is unavailable"
      message={error.code === 'INVALID_RESPONSE' || error.code === 'LIMIT' ? error.message : 'Please try again later.'}
      onRetry={retry} />
  }
  const { answer, grounded, sources } = outcome.data
  if (!grounded) return <EmptyState title="No verified answer" description={answer} />
  return (
    <section aria-label="Verified policy answer" aria-live="polite"
      className="min-w-0 space-y-3 rounded-card border border-silver-linen p-4">
      <h2 className="text-lg font-semibold">Verified policy answer</h2>
      <p className="whitespace-pre-wrap break-words">{answer}</p>
      <h3 className="font-semibold">Sources</h3>
      <ul className="space-y-2">
        {sources.map(({ docId, title, excerpt }) => (
          <li key={docId} className="min-w-0 space-y-1 break-words">
            <p className="font-medium">{title}</p>
            <blockquote className="whitespace-pre-wrap border-l-2 border-silver-linen pl-3">{excerpt}</blockquote>
          </li>
        ))}
      </ul>
    </section>
  )
}

export default function PolicyAssistancePage() {
  const session = useSelector(selectParentSession)
  const store = useStore()
  const request = useRef(null)
  const input = useRef(null)
  const [form, setForm] = useState(() => emptyForm(session))
  if (form.session !== session) setForm(emptyForm(session))
  const field = useField(undefined, instructions, form.fieldError)

  useLayoutEffect(() => () => {
    request.current?.abort()
    request.current = null
  }, [session])

  function change(event) {
    request.current?.abort()
    request.current = null
    setForm({ ...emptyForm(session), question: event.target.value })
  }

  async function ask() {
    if (request.current || selectParentSession(store.getState()) !== session) return
    let question
    try {
      question = validatePolicyQuestion(form.question)
    } catch (error) {
      setForm({ ...form, fieldError: error.fieldErrors.question, outcome: null })
      input.current?.focus()
      return
    }

    const controller = new AbortController()
    request.current = controller
    setForm({ ...form, fieldError: '', outcome: { kind: 'loading' } })
    // The session object changes on account changes and same-account resets.
    const current = () => !controller.signal.aborted && request.current === controller &&
      selectParentSession(store.getState()) === session

    try {
      const data = await queryParentPolicy(question, controller.signal)
      if (current()) setForm({ ...form, fieldError: '', outcome: { kind: 'answer', data } })
    } catch (failure) {
      if (!current()) return
      const error = normalizeError(failure)
      if (error.code === 'INVALID') {
        setForm({ ...form, fieldError: 'Check that your question is anonymous and asks about a general policy.', outcome: null })
        input.current?.focus()
      } else {
        setForm({ ...form, fieldError: '', outcome: { kind: 'error', error } })
      }
    } finally {
      if (request.current === controller) request.current = null
    }
  }

  if (!session || form.session !== session) return null
  const loading = form.outcome?.kind === 'loading'
  return (
    <div className="min-w-0 space-y-4">
      <h1 className="text-2xl font-semibold">Policy Assistance</h1>
      <form noValidate onSubmit={(event) => { event.preventDefault(); void ask() }}
        className="space-y-3 rounded-card border border-silver-linen p-4">
        <Field field={field} label="Policy question" required helperText={instructions} error={form.fieldError}>
          <textarea id={field.controlId} ref={input} className="portal-field w-full" rows={3}
            required value={form.question} onChange={change} aria-describedby={field.description}
            aria-invalid={Boolean(form.fieldError)} />
        </Field>
        <Button type="submit" disabled={loading}>Ask a question</Button>
      </form>
      <PolicyResult outcome={form.outcome} retry={ask} />
    </div>
  )
}
