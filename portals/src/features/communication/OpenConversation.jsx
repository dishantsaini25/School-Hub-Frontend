import { useLayoutEffect, useRef, useState } from 'react'
import { Button, Select } from '../../shared/components/ui/index.js'
import { isDenial, exactConversation } from './data.js'
import { openConversation } from './api.js'
import { clearCreation, readCreation, startCreation } from './creation-recovery.js'

export default function OpenConversation({ actorId, role, studentId, teachers, rows, refresh, select, refreshTeachers }) {
  const [teacherId, setTeacherId] = useState('')
  const [recovery, setRecovery] = useState(() => readCreation(actorId, studentId))
  const [cleanup, setCleanup] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const lock = useRef(false)
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const match = recovery.marker && exactConversation(rows, recovery.marker)
  const eligible = teachers?.some(({ id }) => id === teacherId)

  function finish(marker) {
    const next = clearCreation(marker)
    if (mounted.current) {
      setRecovery(next)
      setCleanup(next.kind === 'blocked' || next.marker?.attemptId === marker.attemptId ? marker : null)
    }
  }

  async function initiate(event) {
    event.preventDefault()
    if (lock.current || cleanup || recovery.kind !== 'empty' || !rows || !eligible) return
    const target = { actorId, studentId, teacherId }
    const existing = exactConversation(rows, target)
    if (existing) { select(existing._id); return }

    lock.current = true
    setBusy(true)
    setNotice('')
    const marker = { ...target, attemptId: globalThis.crypto.randomUUID() }
    const state = startCreation(marker)
    setRecovery(state)
    if (!state.started) {
      if (state.kind === 'blocked') setCleanup(marker)
      setNotice('The request was not sent because recovery storage could not be verified.')
      lock.current = false
      setBusy(false)
      return
    }
    try {
      const conversation = await openConversation(actorId, role, studentId, teacherId)
      finish(marker)
      if (mounted.current) select(conversation._id)
    } catch (error) {
      if (error?.definitive && error.status !== 409) finish(marker)
      if (!mounted.current) return
      if (isDenial(error)) refreshTeachers()
      if (error?.definitive && error.status !== 409) setNotice(error.message)
      refresh()
    } finally {
      lock.current = false
      if (mounted.current) setBusy(false)
    }
  }

  return <section aria-labelledby="open-conversation-heading" className="min-w-0 space-y-3">
    <h2 id="open-conversation-heading" className="text-xl font-semibold">Start a conversation</h2>
    {notice && <p role="status">{notice}</p>}
    {cleanup ? <>
      <p role="status">The request no longer needs to be retried. Verify browser recovery storage before starting another conversation.</p>
      <Button variant="outline" disabled={busy || !rows} onClick={() => finish(cleanup)}>Retry conversation cleanup</Button>
    </> : recovery.kind === 'blocked' ? <>
      <p role="alert">Conversation recovery storage could not be verified. Starting a conversation is paused.</p>
      <Button variant="outline" disabled={busy} onClick={() => { setRecovery(readCreation(actorId, studentId)); refresh() }}>Recheck conversation recovery</Button>
    </> : recovery.kind === 'pending' ? <>
      <p role="status">{busy ? 'Opening conversation…' : match
        ? 'An authorized conversation is available. The earlier request outcome is unknown.'
        : 'The earlier request outcome is unknown. Refresh conversations to check for an exact match.'}</p>
      {!busy && <Button variant="outline" onClick={match ? () => { finish(recovery.marker); select(match._id) } : refresh}>
        {match ? 'Open available conversation' : 'Check for conversation'}
      </Button>}
    </> : <form onSubmit={initiate} className="flex flex-wrap items-end gap-3">
      <div className="w-full max-w-sm">
        <Select label="Teacher" value={eligible ? teacherId : ''} placeholder="Select a teacher"
          disabled={!teachers?.length || !rows || busy} options={(teachers ?? []).map(({ id, name }) => ({ value: id, label: name }))}
          onChange={(event) => setTeacherId(event.target.value)} />
      </div>
      <Button type="submit" disabled={!eligible || !rows || busy}>Open conversation</Button>
    </form>}
  </section>
}
