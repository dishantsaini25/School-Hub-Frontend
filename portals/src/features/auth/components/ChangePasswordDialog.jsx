import { useEffect, useRef, useState } from 'react'
import { authService } from '../../../app/store.js'
import { Button, Input, Modal } from '../../../shared/components/ui/index.js'
import { newPasswordErrors, passwordPolicyError } from '../api.js'

const empty = { currentPassword: '', newPassword: '', confirmation: '' }
const passwordFields = [
  ['currentPassword', 'Current password', 'current-password'],
  ['newPassword', 'New password', 'new-password'],
  ['confirmation', 'Confirm new password', 'new-password'],
]

export default function ChangePasswordDialog({ onClose }) {
  const [values, setValues] = useState(empty)
  const [errors, setErrors] = useState({})
  const [pending, setPending] = useState(false)
  const request = useRef(null)
  const firstField = useRef(null)

  useEffect(() => () => request.current?.abort(), [])

  async function submit(event) {
    event.preventDefault()
    if (request.current) return
    const { currentPassword, newPassword, confirmation } = values
    const validation = { currentPassword: passwordPolicyError(currentPassword), ...newPasswordErrors(newPassword, confirmation) }
    if (Object.values(validation).some(Boolean)) {
      setErrors(validation)
      return
    }

    const controller = new AbortController()
    request.current = controller
    setPending(true)
    setErrors({})
    setValues(empty)
    try {
      await authService.changePassword({ currentPassword, newPassword }, { signal: controller.signal })
    } catch (error) {
      if (controller.signal.aborted || ['STALE_SESSION', 'DISPLACED', 'RECOVERY_REQUIRED'].includes(error.code)) return
      const fields = error.fieldErrors
      setErrors({
        currentPassword: fields?.['body.currentPassword'],
        newPassword: fields?.['body.newPassword'],
        form: error.definitive && error.status === 400 && !Object.keys(fields ?? {}).length
          ? 'Check your current password and try again.'
          : error.message,
      })
    } finally {
      if (!controller.signal.aborted) {
        request.current = null
        setPending(false)
      }
    }
  }

  function dismiss() {
    if (!request.current) onClose()
  }

  return (
    <Modal open title="Change password" onClose={dismiss} initialFocusRef={firstField}
      description="Changing your password signs you out of all sessions. Sign in again with your new password."
      dismissOnEscape={!pending} dismissOnBackdrop={!pending}>
      <form className="space-y-4" noValidate onSubmit={submit}>
        {passwordFields.map(([name, label, autoComplete]) => (
          <Input key={name} ref={name === 'currentPassword' ? firstField : undefined} label={label} type="password"
            autoComplete={autoComplete} value={values[name]} error={errors[name]} disabled={pending} required
            onChange={(event) => {
              setValues((current) => ({ ...current, [name]: event.target.value }))
              setErrors((current) => ({ ...current, [name]: undefined, form: undefined }))
            }} />
        ))}
        {errors.form && <p role="alert" className="break-words text-error">{errors.form}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={pending} onClick={dismiss}>Cancel</Button>
          <Button type="submit" loading={pending}>Change password</Button>
        </div>
      </form>
    </Modal>
  )
}
