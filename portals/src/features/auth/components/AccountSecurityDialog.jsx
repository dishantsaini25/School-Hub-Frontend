import { useRef, useState } from 'react'
import { Button, Input, Modal } from '../../../shared/components/ui/index.js'
import { authService } from '../../../app/store.js'

export default function AccountSecurityDialog({ onClose }) {
  const [state, setState] = useState('idle')
  const busy = useRef(false)

  async function submit(event) {
    event.preventDefault()
    if (busy.current) return
    const form = event.currentTarget
    const values = new globalThis.FormData(form)
    busy.current = true
    setState('pending')
    try {
      await authService.requestEmailChange({
        newEmail: String(values.get('email')).trim(),
        currentPassword: String(values.get('password')),
      })
      setState('accepted')
    } catch (error) {
      setState(error.status === 409 ? 'verify-first' : 'error')
    } finally {
      form.reset()
      busy.current = false
    }
  }

  return <Modal open title="Verify or change email" onClose={onClose}>
    <form className="space-y-4" onSubmit={submit} aria-busy={state === 'pending'}>
      <p>To verify your current email, enter the address you use to sign in.</p>
      <Input label="Email address" type="email" name="email" maxLength={160} required />
      <Input label="Current password" type="password" name="password" autoComplete="current-password" required />
      {state === 'accepted' && <p role="status">If the address can be used, you’ll receive a verification link.</p>}
      {state === 'verify-first' && <p role="alert">Verify your current email before requesting a new address.</p>}
      {state === 'error' && <p role="alert">The request could not be confirmed. Check your password or try again later.</p>}
      <Button type="submit" disabled={state === 'pending' || state === 'accepted'}>Request verification</Button>
    </form>
  </Modal>
}
