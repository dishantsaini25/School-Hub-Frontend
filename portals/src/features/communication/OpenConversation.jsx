import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { Button, SearchableSelect } from '../../shared/components/ui/index.js'
import { exactConversation } from './data.js'
import { findConversation, openConversation } from './api.js'
import { useConversationRead } from './useConversationRead.js'
import { clearCreation, creationKey, ownsCreation, readCreation, startCreation } from './creation-recovery.js'

// Route or child remounts in this document share the same pending-write guard.
const pendingCreations = new Set()

export default function OpenConversation({ actorId, role, studentId, teachers, rows, refresh, select, refreshTeachers, writePending }) {
  const [teacherId, setTeacherId] = useState('')
  const [search, setSearch] = useState('')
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
  const marker = recovery.kind === 'pending' ? recovery.marker : null
  const pendingTeacher = marker?.teacherId
  const lookup = useCallback((signal) => pendingTeacher
    ? findConversation(actorId, role, studentId, pendingTeacher, signal) : null,
  [actorId, role, studentId, pendingTeacher])
  const exact = useConversationRead(lookup)
  const match = marker && exact.status === 'ready' ? exact.data : null
  const key = creationKey(actorId, studentId)
  const creationPending = busy || pendingCreations.has(key)
  const eligible = teachers?.some(({ id }) => id === teacherId)
  const teacherOptions = (teachers ?? []).map(({ id, name, subjects }) => ({ value: id, label: name, subjects }))
  const searching = search.trim().toLowerCase()
  const matchingTeachers = teacherOptions.filter(({ label, subjects }) =>
    [label, ...subjects].some((value) => value.toLowerCase().includes(searching)))
  const teacherOption = eligible ? teacherOptions.find(({ value }) => value === teacherId) : undefined
  const canRetry = !creationPending && !writePending && rows && marker?.actorId === actorId && marker.studentId === studentId &&
    exact.status === 'ready' && !match && teachers?.some(({ id }) => id === marker.teacherId)

  function refreshAccess() {
    exact.retry()
    refreshTeachers()
    refresh()
  }

  function updateRecovery(current, unresolved) {
    // Unavailable or unexpectedly missing storage cannot settle an unresolved POST.
    setRecovery(unresolved && current.kind !== 'pending' ? { kind: 'blocked', marker: unresolved } : current)
  }

  function recheckStorage() {
    updateRecovery(readCreation(actorId, studentId), recovery.marker)
    refreshAccess()
  }

  function finish(marker) {
    const next = clearCreation(marker)
    if (mounted.current) {
      setRecovery(next)
      setCleanup(next.kind === 'blocked' || next.marker?.attemptId === marker.attemptId ? marker : null)
    }
  }

  function initiate(event) {
    event.preventDefault()
    if (lock.current || pendingCreations.has(key) || writePending || cleanup || recovery.kind !== 'empty' || !rows || !eligible) return
    const target = { actorId, studentId, teacherId }
    const existing = exactConversation(rows, target)
    if (existing) { select(existing._id); return }

    const marker = { ...target, attemptId: globalThis.crypto.randomUUID() }
    const state = startCreation(marker)
    setRecovery(state)
    if (!state.started) {
      if (state.kind === 'blocked') setCleanup(marker)
      setNotice('The request was not sent because recovery storage could not be verified.')
      refreshAccess()
      return
    }
    void submit(marker, false)
  }

  function retryOriginal() {
    if (lock.current || pendingCreations.has(key) || !canRetry) return
    const current = readCreation(actorId, studentId)
    if (!ownsCreation(current, marker)) {
      updateRecovery(current, marker)
      refreshAccess()
      return
    }
    void submit(marker, true)
  }

  async function submit(marker, retrying) {
    lock.current = true
    pendingCreations.add(key)
    setBusy(true)
    setNotice('')
    try {
      const conversation = await openConversation(marker.actorId, role, marker.studentId, marker.teacherId)
      finish(marker)
      if (mounted.current) select(conversation)
    } catch (error) {
      if (!retrying && error?.definitive && error.status !== 409) finish(marker)
      if (!mounted.current) return
      if (error?.definitive && error.status !== 409) setNotice(error.message)
      refreshAccess()
    } finally {
      lock.current = false
      pendingCreations.delete(key)
      if (mounted.current) setBusy(false)
    }
  }

  return <section aria-labelledby="open-conversation-heading" className="min-w-0 space-y-3 rounded-card border border-silver-linen bg-porcelain p-4 sm:p-5">
    <h2 id="open-conversation-heading" className="text-xl font-semibold text-royal-midnight">Start a conversation</h2>
    {notice && <p role="status" className="rounded-control bg-ivory-mist p-3 text-sm [overflow-wrap:anywhere]">{notice}</p>}
    {cleanup ? <>
      <p role="status">The request no longer needs to be retried. Verify browser recovery storage before starting another conversation.</p>
      <Button variant="outline" disabled={busy || !rows} onClick={() => finish(cleanup)}>Retry conversation cleanup</Button>
    </> : recovery.kind === 'blocked' ? <>
      <p role="alert">Conversation recovery storage could not be verified. Starting a conversation is paused.</p>
      <Button variant="outline" disabled={busy || writePending} onClick={recheckStorage}>Recheck conversation recovery</Button>
    </> : recovery.kind === 'pending' ? <>
      <p role="status">{busy ? 'Opening conversation…' : match
        ? 'An authorized conversation is available. The earlier request outcome is unknown.'
        : 'The earlier request outcome is unknown. Check for an exact conversation match.'}</p>
      {!busy && <Button variant="outline" disabled={writePending} onClick={match ? () => { finish(marker); select(match) } : refreshAccess}>
        {match ? 'Open available conversation' : 'Check for conversation'}
      </Button>}
      {canRetry && <Button variant="outline" onClick={retryOriginal}>Retry original conversation</Button>}
    </> : <form onSubmit={initiate} className="space-y-3">
      <div className="min-w-0">
        <SearchableSelect label="Teacher" value={eligible ? teacherId : ''} search={search} options={matchingTeachers}
          emptyMessage="No available teachers match your search" selectedOption={teacherOption}
          disabled={!teachers?.length || !rows || creationPending || writePending}
          onSearchChange={(value) => { setSearch(value); setTeacherId('') }}
          onChange={(value) => { setTeacherId(value); setSearch('') }} />
      </div>
      {teacherOption && <p className="text-sm text-accessible-muted [overflow-wrap:anywhere]">Subjects: {teacherOption.subjects.join(', ')}</p>}
      <Button type="submit" loading={creationPending} disabled={!eligible || !rows || creationPending || writePending}>Open conversation</Button>
    </form>}
  </section>
}
