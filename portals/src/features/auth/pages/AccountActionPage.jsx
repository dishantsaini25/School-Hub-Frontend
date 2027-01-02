import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { authService } from '../../../app/store.js'
import { Button, Input } from '../../../shared/components/ui/index.js'
import { newPasswordErrors } from '../api.js'

const actions = {
  '/activate': { title: 'Activate account', submit: authService.acceptInvitation, password: true, success: 'Your account is active. Sign in to continue.' },
  '/reset-password': { title: 'Reset password', submit: authService.resetPassword, password: true, success: 'Your password was reset. Sign in again.' },
  '/confirm-email-change': { title: 'Verify email address', submit: ({ token }) => authService.confirmEmailChange(token), success: 'Your email address is verified.' },
}

function captureAction() {
  const { location, history } = globalThis
  const path = location?.pathname
  if (!Object.hasOwn(actions, path)) return null
  const matches = /^#token=([a-f0-9]{64})$/.exec(location.hash)
  if (location.hash || location.search) history.replaceState(history.state, '', path)
  return matches ? { path, token: matches[1] } : null
}

// Remove the fragment before the portal renders, including on a direct deep link.
let initialAction = captureAction()

export default function AccountActionPage({ path }) {
  const action = actions[path]
  const [status, setStatus] = useState('idle')
  const [error, setError] = useState('')
  const [fields, setFields] = useState({})
  const busy = useRef(false)
  const token = initialAction?.path === path ? initialAction.token : null

  async function submit(event) {
    event.preventDefault()
    if (!token || busy.current || status === 'success') return
    const form = event.currentTarget
    const data = new globalThis.FormData(form)
    const newPassword = String(data.get('newPassword') ?? '')
    if (action.password) {
      const errors = newPasswordErrors(newPassword, data.get('confirmation'))
      setFields(errors)
      if (Object.values(errors).some(Boolean)) return
    }
    busy.current = true
    setStatus('pending')
    setError('')
    form.reset()
    try {
      const result = await action.submit({ token, ...(action.password && { newPassword }) })
      if (result.data !== null) throw new Error('Unconfirmed response')
      initialAction = null
      setStatus('success')
    } catch (failure) {
      const invalid = failure.definitive && failure.status === 400 && failure.code === 'INVALID'
      const rejectedFields = Object.keys(failure.fieldErrors ?? {})
      if (invalid && action.password && rejectedFields.length === 1 && rejectedFields[0] === 'newPassword') {
        setFields({ newPassword: failure.fieldErrors.newPassword || 'Choose a password that meets the password requirements.' })
        setStatus('error')
        return
      }
      const invalidLink = invalid && (rejectedFields.length === 0 || rejectedFields.includes('token'))
      if (invalidLink) initialAction = null
      setError(invalidLink ? 'This link is unavailable. Request a new one.' :
        failure.status === 429 ? 'Too many attempts. Wait and try again.' :
          'The result could not be confirmed. If the change was saved, this link may already be used.')
      setStatus('error')
    } finally {
      busy.current = false
    }
  }

  return <section className="space-y-5">
    <h1 className="text-3xl font-semibold">{action.title}</h1>
    {status === 'success' && <p role="status">{action.success}</p>}
    {error && <p role="alert" className="text-error">{error}</p>}
    {!token && !error && status !== 'success' && <p role="alert">This link is unavailable. Request a new one.</p>}
    {token && status !== 'success' && <form onSubmit={submit} aria-busy={status === 'pending'} className="space-y-4">
      {action.password && <>
        <Input name="newPassword" label="New password" type="password" autoComplete="new-password" required error={fields.newPassword} />
        <Input name="confirmation" label="Confirm new password" type="password" autoComplete="new-password" required error={fields.confirmation} />
      </>}
      <Button type="submit" disabled={status === 'pending'}>{status === 'pending' ? 'Submitting…' : action.title}</Button>
    </form>}
    <Link className="underline" to="/login">Go to sign in</Link>
  </section>
}
