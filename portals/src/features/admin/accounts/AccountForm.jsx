import { useEffect, useRef, useState } from 'react'
import { Button, Input, Modal, Select } from '../../../shared/components/ui/index.js'
import {
  accountMutationContext, accountPayload, accountRoles, accountScopes, archiveAccount, archivePayload,
  createAccount, reconcileAccount, relatedAccountMutations, resetAccountPassword, resetPasswordPayload,
  restoreAccount, restorePayload, updateAccount, invitationsEnabled, sendAccountInvitation,
} from './api.js'

const roles = accountRoles.map((role) => ({ value: role, label: role }))
const fieldSpecs = [
  ['name', 'Name', 'text'],
  ['email', 'Email', 'email'],
  ['code', 'Code', 'text'],
  ['phone', 'Phone', 'tel'],
]
const titles = {
  create: 'Add account', edit: 'Edit account', archive: 'Archive account',
  restore: 'Restore account', reset: 'Reset password',
}
const buttonLabels = { ...titles, create: 'Create account', edit: 'Save changes' }
const conflicts = {
  archive: 'Archive blocked. You cannot archive your own account or an account with active dependencies.',
  restore: 'Restore blocked. The account may already be active or there may be a concurrent change.',
  reset: 'Reset blocked by a concurrent change. Review the account before trying again.',
}
const unconfirmedReset = 'The password reset remains unconfirmed. Account details cannot verify it.'
const sessionEnded = (error) => error?.code === 'STALE_SESSION' || error?.code === 'DISPLACED'

export default function AccountForm({ mode, scope, account, onClose, unresolved, onUncertain }) {
  const [values, setValues] = useState({
    name: account?.name ?? '', email: account?.email ?? '', code: account?.code ?? '',
    phone: account?.phone ?? '', role: '', password: '', reason: '', newPassword: '', confirmation: '',
  })
  const [errors, setErrors] = useState({})
  const [pending, setPending] = useState(false)
  const [uncertain, setUncertain] = useState(null)
  const [findings, setFindings] = useState(() => new Map())
  const [acknowledged, setAcknowledged] = useState(false)
  const request = useRef(null)
  const firstField = useRef(null)
  const creating = mode === 'create'
  const archiving = mode === 'archive'
  const restoring = mode === 'restore'
  const resetting = mode === 'reset'
  const lifecycle = archiving || restoring
  const fixedRole = account?.role ?? accountScopes[scope].role
  const related = relatedAccountMutations(unresolved, account, values.email)
  const needsAcknowledgement = related.length > 0 && !acknowledged

  useEffect(() => () => request.current?.abort(), [])

  function change(field, value) {
    setValues((current) => ({ ...current, [field]: value }))
    setErrors((current) => ({ ...current, [field]: undefined, form: undefined }))
    if (field === 'email') setAcknowledged(false)
  }

  async function checkOutcome(operation, signal) {
    if (operation.mode === 'reset') return
    let message
    try {
      message = await reconcileAccount(operation, signal)
    } catch (error) {
      if (sessionEnded(error)) return
      message = 'The reconciliation read could not confirm the outcome. Check again before attempting another change.'
    }
    if (!signal.aborted) setFindings((current) => new Map(current).set(operation, message))
  }

  async function checkAgain(operation) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setPending(true)
    try {
      await checkOutcome(operation, controller.signal)
    } finally {
      if (!controller.signal.aborted) {
        request.current = null
        setPending(false)
      }
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (request.current || uncertain || needsAcknowledgement) return
    const submission = resetting ? resetPasswordPayload(values) : lifecycle
      ? (archiving ? archivePayload : restorePayload)(values.reason)
      : accountPayload(scope, values, account)
    if (Object.keys(submission.errors).length) {
      setErrors(submission.errors)
      return
    }

    const controller = new AbortController()
    const { signal } = controller
    request.current = controller
    setPending(true)
    setErrors({})
    setAcknowledged(false)
    if (resetting) setValues((current) => ({ ...current, newPassword: '', confirmation: '' }))
    try {
      if (creating) await createAccount(scope, submission.data, signal)
      else if (archiving) await archiveAccount(scope, account._id, submission.data, signal, account.role)
      else if (restoring) await restoreAccount(scope, account, submission.data, signal)
      else if (resetting) await resetAccountPassword(account._id, submission.data, signal)
      else await updateAccount(scope, account._id, submission.data, signal, account.role)
      if (!signal.aborted) onClose(!resetting, resetting ? 'Password reset. The account must sign in again.' : undefined)
    } catch (error) {
      if (signal.aborted || sessionEnded(error)) return
      if (creating) setValues((current) => ({ ...current, password: '' }))
      if (error?.definitive && [400, 401, 403, 404, 409, 429].includes(error.status)) {
        const message = error.status === 409
          ? conflicts[mode] ?? 'The change conflicts with an existing account or a concurrent update. Check the email and code before retrying.'
          : error.message
        setErrors({ ...error.fieldErrors, form: message })
      } else {
        const operation = accountMutationContext(mode, scope, account, submission.data)
        onUncertain(operation)
        setUncertain(operation)
        await checkOutcome(operation, signal)
      }
    } finally {
      if (!signal.aborted) {
        request.current = null
        setPending(false)
      }
    }
  }

  function dismiss() {
    if (!request.current) onClose(Boolean(uncertain) && !resetting)
  }

  const feedback = (field) => errors[field] ?? errors['body.' + field]
  const fieldProps = (field) => ({
    value: values[field],
    disabled: pending || Boolean(uncertain),
    error: feedback(field),
    onChange: (event) => change(field, event.target.value),
  })
  const description = archiving
    ? 'Archiving removes this account from active workflows and prevents account access.'
    : restoring ? 'Restoring this account requires a fresh sign-in. Previous sessions and related archived records stay inactive.'
      : resetting ? 'Resetting this password revokes the account’s existing sessions. The user must sign in again.' : undefined

  return (
    <Modal open title={titles[mode]} onClose={dismiss} initialFocusRef={firstField}
      dismissOnEscape={!pending} dismissOnBackdrop={!pending}
      description={description}>
      <form className="space-y-4" noValidate onSubmit={submit}>
        {resetting ? (
          <>
            <p className="break-words font-semibold">{account.name} ({account.email})</p>
            <Input {...fieldProps('newPassword')} ref={firstField} label="New password" type="password"
              autoComplete="new-password" required />
            <Input {...fieldProps('confirmation')} label="Confirm new password" type="password"
              autoComplete="new-password" required />
            <Input {...fieldProps('reason')} label="Reset reason" required />
          </>
        ) : lifecycle ? (
          <>
            <p className="break-words font-semibold">{account.name} ({account.email})</p>
            <Input {...fieldProps('reason')} ref={firstField} label={archiving ? 'Archive reason' : 'Restore reason'} required />
          </>
        ) : (
          <>
            {fieldSpecs.map(([field, label, type]) => (
              <Input key={field} {...fieldProps(field)} ref={field === 'name' ? firstField : undefined}
                label={label} type={type} required={field === 'name' || field === 'email'}
                readOnly={field === 'email' && mode === 'edit' &&
                  (invitationsEnabled || account.emailVerified || account.activationState === 'pending')}
                helperText={mode === 'edit' && ['code', 'phone'].includes(field) && account[field]
                  ? 'Clearing this value is not supported.' : undefined} />
            ))}
            {fixedRole ? (
              <p>Role: <span className="capitalize">{fixedRole}</span></p>
            ) : (
              <Select {...fieldProps('role')} label="Role" placeholder="Select a role" options={roles} required />
            )}
            {creating && (
              <Input {...fieldProps('password')} label="Password" type="password" autoComplete="new-password"
                helperText="At least 12 characters and at most 72 UTF-8 bytes." required />
            )}
          </>
        )}
        {errors.form && <p role="alert" className="break-words text-error">{errors.form}</p>}
        {uncertain && (
          <div className="space-y-2 rounded-card border border-silver-linen p-3">
            <p role="alert" className="font-semibold">Outcome unconfirmed. The change may already have been saved.</p>
            {resetting ? <p>{unconfirmedReset}</p> : (
              <>
                <p aria-live="polite">{pending ? 'Checking account records…' : findings.get(uncertain)}</p>
                <Button variant="outline" disabled={pending} onClick={() => checkAgain(uncertain)}>Check outcome again</Button>
              </>
            )}
          </div>
        )}
        {!uncertain && related.length > 0 && (
          <div className="space-y-3 rounded-card border border-silver-linen p-3">
            <p role="alert" className="font-semibold">A previous change for this account has an unconfirmed outcome.</p>
            {related.map((operation, index) => (
              <div key={index} className="space-y-1">
                <p>{titles[operation.mode]} · {accountScopes[operation.scope].label}</p>
                {operation.mode === 'reset' ? <p>{unconfirmedReset}</p> : (
                  <>
                    <p aria-live="polite">{findings.get(operation)}</p>
                    <Button variant="outline" disabled={pending} onClick={() => checkAgain(operation)}>
                      Check previous outcome
                    </Button>
                  </>
                )}
              </div>
            ))}
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={acknowledged} disabled={pending}
                onChange={(event) => setAcknowledged(event.target.checked)} />
              <span>I acknowledge the unconfirmed outcome and want to submit a new attempt.</span>
            </label>
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={pending} onClick={dismiss}>
            {uncertain ? 'Close and review accounts' : 'Cancel'}
          </Button>
          {!uncertain && (
            <Button type="submit" variant={archiving ? 'destructive' : 'primary'} loading={pending}
              disabled={needsAcknowledgement}>
              {buttonLabels[mode]}
            </Button>
          )}
        </div>
      </form>
    </Modal>
  )
}

export function AccountInvitationForm({ account, scope, onClose }) {
  const [state, setState] = useState('idle')
  const [errors, setErrors] = useState({})
  const request = useRef(null)
  const fixedRole = accountScopes[scope].role
  useEffect(() => () => request.current?.abort(), [])

  async function submit(event) {
    event.preventDefault()
    if (request.current || state === 'uncertain') return
    const submission = account ? { data: {}, errors: {} } : accountPayload(
      scope, Object.fromEntries(new globalThis.FormData(event.currentTarget)), null, { invite: true },
    )
    setErrors(submission.errors)
    if (Object.keys(submission.errors).length) return
    const controller = new AbortController()
    request.current = controller
    setState('pending')
    try {
      await sendAccountInvitation(account, submission.data, controller.signal)
      if (!controller.signal.aborted) onClose(true, 'Invitation queued for delivery.')
    } catch (error) {
      if (!controller.signal.aborted) {
        setState(error.definitive ? 'error' : 'uncertain')
        setErrors({ form: error.definitive ? error.message : 'The invitation could not be confirmed. Review the account before requesting another.' })
      }
    } finally {
      request.current = null
    }
  }

  const title = account ? 'Resend invitation' : 'Invite account'
  return <Modal open title={title} onClose={() => { if (!request.current) onClose(state === 'uncertain') }}>
    <form className="space-y-4" onSubmit={submit} aria-busy={state === 'pending'}>
      {account ? <p>Queue a new invitation for {account.name} ({account.email}). The previous link will expire.</p> :
        <>
          {fieldSpecs.map(([field, label, type]) => <Input key={field} name={field} label={label} type={type}
            required={field === 'name' || field === 'email'} error={errors[field]} />)}
          {fixedRole ? <p className="capitalize">Role: {fixedRole}</p>
            : <Select name="role" label="Role" options={roles} placeholder="Select a role" defaultValue="" required error={errors.role} />}
        </>}
      {errors.form && <p role="alert" className="text-error">{errors.form}</p>}
      <Button type="submit" disabled={state === 'pending' || state === 'uncertain'}>{title}</Button>
    </form>
  </Modal>
}
