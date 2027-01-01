import { Eye, EyeOff } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { Link, Navigate } from 'react-router-dom'
import { authService } from '../../../app/store.js'
import SessionStatus from '../../../shared/components/common/SessionStatus.jsx'
import { navigation } from '../../../shared/config/navigation.js'

export default function LoginPage() {
  const { status, user, error } = useSelector((state) => state.auth)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [pending, setPending] = useState(null)
  const [validation, setValidation] = useState({})
  const submitting = useRef(false)
  const loginRequest = useRef(null)
  const dashboard = status === 'authenticated' && navigation[user?.role]?.dashboard

  useEffect(() => () => loginRequest.current?.abort(), [])

  async function run(kind, action) {
    if (submitting.current) return
    submitting.current = true
    setPending(kind)
    try {
      await action()
    } catch {
      // The service publishes sanitized errors and session status to Redux.
    } finally {
      submitting.current = false
      setPending(null)
    }
  }

  function submit(event) {
    event.preventDefault()
    if (submitting.current) return
    const address = email.trim()
    const errors = {}
    if (!address) errors.email = 'Enter your email address.'
    else if (!event.currentTarget.elements.email.validity.valid) errors.email = 'Enter a valid email address.'
    if (!password) errors.password = 'Enter your password.'
    setValidation(errors)
    const firstInvalidField = Object.keys(errors)[0]
    if (firstInvalidField) {
      event.currentTarget.elements[firstInvalidField].focus()
      return
    }
    setPassword('')
    setVisible(false)
    void run('login', async () => {
      const controller = new AbortController()
      loginRequest.current = controller
      try {
        await authService.login({ email: address, password }, { signal: controller.signal })
      } finally {
        loginRequest.current = null
      }
    })
  }

  if (dashboard) return <Navigate to={dashboard} replace />

  // Keep the form mounted during submission so feedback stays in the same place.
  const signingIn = pending === 'login'
  const showForm = status === 'unauthenticated' || (status === 'initializing' && signingIn)
  const formError = error?.actionable === false ? null : error
  const emailError = validation.email ?? formError?.fieldErrors?.email
  const passwordError = validation.password ?? formError?.fieldErrors?.password
  return (
    <section aria-labelledby="sign-in-heading">
      <h1 id="sign-in-heading" className="mb-5 text-3xl font-semibold">Sign in</h1>
      {showForm ? (
        <form noValidate onSubmit={submit} aria-busy={signingIn} className="space-y-5">
          {formError && <p role="alert" className="text-error">{formError.message}</p>}
          <div className="space-y-2">
            <label className="block font-medium" htmlFor="portal-email">Email address</label>
            <input
              id="portal-email" name="email" type="email" autoComplete="username" required
              className="portal-input" value={email} disabled={signingIn}
              onChange={(event) => {
                setEmail(event.target.value)
                setValidation((current) => ({ ...current, email: '' }))
              }}
              aria-invalid={Boolean(emailError)} aria-describedby={emailError ? 'email-error' : undefined}
            />
            {emailError && <p id="email-error" role="alert" className="text-sm text-error">{emailError}</p>}
          </div>
          <div className="space-y-2">
            <label className="block font-medium" htmlFor="portal-password">Password</label>
            <div className="relative">
              <input
                id="portal-password" name="password" type={visible ? 'text' : 'password'}
                autoComplete="current-password" required disabled={signingIn}
                className="portal-input pr-14" value={password}
                onChange={(event) => {
                  setPassword(event.target.value)
                  setValidation((current) => ({ ...current, password: '' }))
                }}
                aria-invalid={Boolean(passwordError)}
                aria-describedby={passwordError ? 'password-error' : undefined}
              />
              <button
                className="absolute inset-y-0 right-0 grid min-w-11 place-items-center rounded-r-lg"
                type="button" disabled={signingIn} aria-label={visible ? 'Hide password' : 'Show password'}
                onClick={() => setVisible(!visible)}
              >
                {visible ? <EyeOff className="size-5" aria-hidden="true" /> : <Eye className="size-5" aria-hidden="true" />}
              </button>
            </div>
            {passwordError && <p id="password-error" role="alert" className="text-sm text-error">{passwordError}</p>}
          </div>
          <button className="portal-button w-full" type="submit" disabled={signingIn}>
            {signingIn ? 'Signing in…' : 'Sign in'}
          </button>
          <Link to="/forgot-password" className="inline-block underline">Forgot password?</Link>
        </form>
      ) : (
        <SessionStatus
          status={status}
          error={error}
          onTakeover={() => void run('takeover', () => authService.takeover())}
          onRetry={() => void run('retry', () => authService.retryCoordination())}
          retrying={pending === 'retry'}
        />
      )}
    </section>
  )
}
