import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { authService } from '../../../app/store.js'
import { Button, Input } from '../../../shared/components/ui/index.js'

export default function ForgotPasswordPage() {
  const [status, setStatus] = useState('idle')
  const busy = useRef(false)
  async function submit(event) {
    event.preventDefault()
    if (busy.current || status === 'success') return
    const email = String(new globalThis.FormData(event.currentTarget).get('email')).trim()
    busy.current = true
    setStatus('pending')
    try {
      if ((await authService.forgotPassword(email)).data?.accepted !== true) throw new Error()
      setStatus('success')
    } catch {
      setStatus('error')
    } finally {
      busy.current = false
    }
  }

  return <section className="space-y-5">
    <h1 className="text-3xl font-semibold">Forgot password</h1>
    {status === 'success' ? <p role="status">If the address belongs to an eligible account, we’ll send a reset link.</p> :
      <form className="space-y-4" onSubmit={submit} aria-busy={status === 'pending'}>
        <Input name="email" label="Email address" type="email" maxLength={160} autoComplete="username" required />
        {status === 'error' && <p role="alert">The request could not be confirmed. Wait and try again.</p>}
        <Button type="submit" disabled={status === 'pending'}>{status === 'pending' ? 'Submitting…' : 'Request reset link'}</Button>
      </form>}
    <Link className="underline" to="/login">Back to sign in</Link>
  </section>
}
