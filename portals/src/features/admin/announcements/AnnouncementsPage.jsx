import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { Button, Modal, Select } from '../../../shared/components/ui/index.js'
import { sendAnnouncement } from './api.js'
import { audiences, prepareAnnouncement } from './data.js'
import { announcementRecoveryKey, clearAnnouncementRecovery, readAnnouncementRecovery, startAnnouncementRecovery } from './recovery.js'

function AnnouncementsContent({ actorId }) {
  const textId = useId()
  const [role, setRole] = useState('')
  const [text, setText] = useState('')
  const [errors, setErrors] = useState({})
  const [result, setResult] = useState(null)
  const [confirmation, setConfirmation] = useState(null)
  const [pending, setPending] = useState(false)
  const [denied, setDenied] = useState(false)
  const [recovery, setRecovery] = useState(() => readAnnouncementRecovery(actorId))
  const [acknowledgedAttempt, setAcknowledgedAttempt] = useState(null)
  const [needsCleanup, setNeedsCleanup] = useState(null)
  const mounted = useRef(false)
  const sending = useRef(false)
  const approved = useRef(null)
  const cancelButton = useRef(null)
  const audienceInput = useRef(null)
  const messageInput = useRef(null)
  const reviewButton = useRef(null)
  const heading = useRef(null)
  const restoreFocus = useRef(false)
  const blocked = pending || denied || Boolean(recovery)
  const messageLength = text.trim().length
  const audienceLabel = audiences.find((option) => option.value === role)?.label

  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (confirmation || !restoreFocus.current) return
    restoreFocus.current = false
    if (reviewButton.current && !reviewButton.current.disabled) reviewButton.current.focus()
    else heading.current?.focus()
  }, [confirmation])

  useEffect(() => {
    function handleStorage(event) {
      if (!sending.current && (event.key === null || event.key === announcementRecoveryKey(actorId))) {
        const current = readAnnouncementRecovery(actorId)
        setRecovery((previous) => current ?? (previous?.attemptId ? previous : null))
        setAcknowledgedAttempt(null)
      }
    }
    globalThis.addEventListener('storage', handleStorage)
    return () => globalThis.removeEventListener('storage', handleStorage)
  }, [actorId])

  function review(event) {
    event.preventDefault()
    if (blocked || sending.current || approved.current) return
    const current = readAnnouncementRecovery(actorId)
    if (current) {
      setRecovery(current)
      return
    }
    const draft = prepareAnnouncement(role, text)
    setErrors(draft.errors)
    setResult(null)
    if (!draft.payload) {
      const field = draft.errors.role ? audienceInput : messageInput
      field.current?.focus()
      return
    }
    approved.current = draft.payload
    setConfirmation(draft)
  }

  function closeConfirmation() {
    if (sending.current) return
    approved.current = null
    restoreFocus.current = true
    setConfirmation(null)
  }

  async function confirm() {
    const payload = approved.current
    if (!payload || sending.current || blocked) return
    approved.current = null
    sending.current = true
    const marker = startAnnouncementRecovery(actorId)
    if (!marker) {
      sending.current = false
      setRecovery(readAnnouncementRecovery(actorId) ?? { unavailable: true })
      setResult({ error: 'The recovery marker could not be saved. No announcement was sent.' })
      closeConfirmation()
      return
    }

    setPending(true)
    let sent
    let error
    try {
      sent = await sendAnnouncement(actorId, payload)
    } catch (failure) {
      error = failure
    } finally {
      sending.current = false
    }
    if (!mounted.current) return

    const resolved = !error || error.definitive
    const cleared = resolved && clearAnnouncementRecovery(actorId, marker)
    const current = cleared ? null : readAnnouncementRecovery(actorId)
    setRecovery(cleared ? null : resolved ? current ?? { unavailable: true } : current?.attemptId ? current : marker)
    setNeedsCleanup(resolved && !cleared ? marker : null)
    setAcknowledgedAttempt(null)
    setPending(false)
    if ([401, 403].includes(error?.status) || ['UNAUTHORIZED', 'FORBIDDEN'].includes(error?.code)) setDenied(true)
    if (!error) {
      setResult({ sent })
      setRole('')
      setText('')
    } else if (error.definitive) {
      if ([401, 403].includes(error.status)) setResult(null)
      else if (error.status === 429) setResult({ error: 'Too many requests. Try again later.' })
      else setResult({ error: 'The server rejected the announcement. Review the form before trying again.' })
    }
    closeConfirmation()
  }

  function checkStorage() {
    const current = readAnnouncementRecovery(actorId)
    if (needsCleanup && current?.attemptId === needsCleanup.attemptId) clearAnnouncementRecovery(actorId, needsCleanup)
    const remaining = readAnnouncementRecovery(actorId)
    if (!remaining || (remaining.attemptId && remaining.attemptId !== needsCleanup?.attemptId)) setNeedsCleanup(null)
    setRecovery(remaining)
    setAcknowledgedAttempt(null)
  }

  function acknowledge() {
    if (!recovery?.attemptId || acknowledgedAttempt !== recovery.attemptId || sending.current || needsCleanup) return
    if (readAnnouncementRecovery(actorId) === null || clearAnnouncementRecovery(actorId, recovery)) {
      setRecovery(null)
      setResult({ notice: 'Risk acknowledged. Review and confirm any new announcement separately.' })
    } else {
      const current = readAnnouncementRecovery(actorId)
      setRecovery(current?.attemptId ? current : recovery)
      setResult({ error: 'The recovery marker could not be cleared. Sending remains blocked.' })
    }
    setAcknowledgedAttempt(null)
  }

  return (
    <section className="min-w-0 max-w-3xl space-y-4">
      <header className="space-y-2">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold sm:text-3xl">Announcements</h1>
        <p className="text-sm text-accessible-muted">Send a notification to active accounts in one audience role.</p>
      </header>
      {denied && <ErrorState title="Announcement access denied" message="Sign in again with an authorized administrator account to send announcements." />}
      {result?.sent !== undefined && <p role="status" className="rounded-control border border-success/30 bg-porcelain p-3 font-medium text-success">Announcement sent to {result.sent} {result.sent === 1 ? 'recipient' : 'recipients'}.</p>}
      {result?.notice && <p role="status" className="rounded-control bg-ivory-mist p-3">{result.notice}</p>}
      {result?.error && <p className="rounded-control border border-error/30 bg-porcelain p-3 text-error" role="alert">{result.error}</p>}
      {recovery && <section aria-label="Announcement recovery" className="space-y-3 rounded-card border border-silver-linen bg-porcelain p-4">
        <h2 className="text-lg font-semibold">Review previous send</h2>
        {needsCleanup || recovery.unavailable ? <>
          <p role="alert">{needsCleanup ? 'The server outcome is known, but the recovery marker could not be cleared.'
            : 'Recovery storage is unavailable or invalid. Sending is blocked until it can be checked.'}</p>
          <Button variant="outline" onClick={checkStorage}>Check recovery storage</Button>
        </> : <>
          <p role="alert">A previous announcement may already have been delivered.</p>
          <p>The server provides no announcement history or duplicate protection for a new send, so the earlier delivery cannot be verified here. No announcement will be resent automatically.</p>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={acknowledgedAttempt === recovery.attemptId}
              onChange={(event) => setAcknowledgedAttempt(event.target.checked ? recovery.attemptId : null)} />
            <span>I understand a new announcement may duplicate an earlier delivery.</span>
          </label>
          <Button variant="outline" disabled={acknowledgedAttempt !== recovery.attemptId} onClick={acknowledge}>Acknowledge duplicate risk</Button>
        </>}
      </section>}
      {!denied && <form aria-labelledby="announcement-compose" noValidate onSubmit={review} className="space-y-4 rounded-card border border-silver-linen bg-porcelain p-4 sm:p-6">
        <h2 id="announcement-compose" className="text-xl font-semibold">Compose announcement</h2>
        <div className="max-w-sm">
          <Select ref={audienceInput} label="Audience" required options={audiences} placeholder="Select a role" value={role}
            disabled={blocked} error={errors.role}
            helperText={audienceLabel ? `Audience: ${audienceLabel}` : 'Choose the role that should receive this message.'}
            onChange={(event) => { setRole(event.target.value); setErrors((current) => ({ ...current, role: undefined })) }} />
        </div>
        <div className="min-w-0 space-y-2">
          <label htmlFor={textId} className="block text-sm font-semibold">Announcement message</label>
          <textarea ref={messageInput} id={textId} className="portal-field min-h-32 w-full resize-y [overflow-wrap:anywhere]" required value={text} disabled={blocked}
            aria-invalid={Boolean(errors.text) || undefined} aria-describedby={`${textId}-help${errors.text ? ` ${textId}-error` : ''}`}
            onChange={(event) => { setText(event.target.value); setErrors((current) => ({ ...current, text: undefined })) }} />
          <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm">
            <p id={`${textId}-help`} className="text-accessible-muted">Use 1 to 2000 characters.</p>
            <p className={messageLength > 2000 ? 'font-medium text-error' : 'text-accessible-muted'}>{messageLength} / 2000 characters</p>
          </div>
          {errors.text && <p id={`${textId}-error`} className="text-sm text-error" role="alert">{errors.text}</p>}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-silver-linen pt-4">
          <Button ref={reviewButton} type="submit" disabled={blocked}>Review announcement</Button>
        </div>
      </form>}
      {confirmation && <Modal open title="Confirm announcement" onClose={closeConfirmation} initialFocusRef={cancelButton}
        description={`This announcement will notify active users in the selected audience: ${confirmation.audience}.`}
        dismissOnEscape={!pending} dismissOnBackdrop={!pending} footer={<>
          <Button ref={cancelButton} variant="outline" disabled={pending} onClick={closeConfirmation}>Cancel</Button>
          <Button loading={pending} disabled={blocked && !pending} onClick={confirm}>Send announcement</Button>
        </>}>
        <div role="region" aria-label="Message preview" tabIndex={0}
          className="max-h-48 overflow-auto whitespace-pre-wrap rounded-control bg-ivory-mist p-3 [overflow-wrap:anywhere]">{confirmation.payload.text}</div>
        {pending && <p role="status" className="mt-3 rounded-control bg-ivory-mist p-3 text-sm">Sending announcement…</p>}
      </Modal>}
    </section>
  )
}

export default function AnnouncementsPage() {
  const actorId = useSelector(({ auth }) => auth.status === 'authenticated' && auth.user?.role === 'admin' ? auth.user.id : null)
  return actorId ? <AnnouncementsContent key={actorId} actorId={actorId} />
    : <ErrorState title="Administrator access required" message="Sign in as an administrator to send announcements." />
}
