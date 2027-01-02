import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { ApiError } from '../../shared/api/errors.js'
import { realtimeClient } from '../../app/store.js'
import { useRealtimeUpdates } from '../../shared/realtime/client.js'
import { Button, Input } from '../../shared/components/ui/index.js'
import { EmptyState } from '../../shared/components/common/EmptyState.jsx'
import { LoadingState } from '../../shared/components/common/LoadingState.jsx'
import OpenConversation from './OpenConversation.jsx'
import ConversationPagination from './ConversationPagination.jsx'
import WorkflowPagination from './WorkflowPagination.jsx'
import { findConversation, markConversationRead, readConversations, readMessages, sendMessage } from './api.js'
import { isDenial, matchesSend, trimmedText } from './data.js'
import { clearMessageRecovery, ownsMessageRecovery, readMessageRecovery, startMessageRecovery } from './message-recovery.js'
import { useConversationRead } from './useConversationRead.js'
import { outcomeMessage, useWorkflowWrite } from './useWorkflowWrite.js'

const cleanupMessage = {
  delivered: 'Message delivery was verified.',
  refused: 'The server refused the send.',
  unsent: 'The message was not sent.',
}
const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function participantName(role, studentId, otherId, teacherId, teachers) {
  if (role === 'teacher') return (otherId === studentId ? 'Student ' : 'Parent ') + otherId
  return teachers?.find(({ id }) => id === teacherId)?.name ?? 'Teacher ' + teacherId
}

function useMessageHistory(conversationId, teacherId, otherId, page, onSettled) {
  const read = useCallback((signal) => conversationId
    ? readMessages({ _id: conversationId, teacherId, otherId }, page, signal) : null,
  [conversationId, teacherId, otherId, page])
  return useConversationRead(read, onSettled)
}

export default function ConversationWorkspace(props) {
  const { actorId, role, studentId } = props
  return <ScopedWorkspace key={JSON.stringify([actorId, role, studentId, isDenial(props.directory?.error)])} {...props} />
}

function ScopedWorkspace({ actorId, role, studentId, ReadError, directory }) {
  const [selectedId, setSelectedId] = useState(null)
  const currentSelection = useRef(null)
  const [denial, setDenial] = useState(null)
  const [exactSelection, setExactSelection] = useState(null)
  const [pages, setPages] = useState([{ cursor: undefined, seen: [] }])
  const [search, setSearch] = useState('')
  const listHeading = useRef(null)
  const messagesHeading = useRef(null)
  const composer = useRef(null)
  const moveFocus = useRef(false)
  const [page, setPage] = useState(1)
  const [drafts, setDrafts] = useState({})
  const [invalidId, setInvalidId] = useState(null)
  const [recoveries, setRecoveries] = useState({})
  const [cleanups, setCleanups] = useState({})
  const teachers = directory?.data
  const scopeBlocked = directory?.status === 'loading' || isDenial(directory?.error) || (role === 'parent' && !studentId)
  const { seen } = pages.at(-1)
  const cursor = String(pages.at(-1).cursor ?? '')
  const child = role === 'parent' ? studentId : undefined
  const listRead = useCallback((signal) => scopeBlocked ? null
    : readConversations(actorId, role, { cursor: cursor || undefined, studentId: child }, signal), [actorId, role, scopeBlocked, cursor, child])
  const conversations = useConversationRead(listRead, ({ error }) => {
    if (selectedId && isDenial(error)) revokeSelection(error)
  })
  const listing = !scopeBlocked && conversations.status === 'ready' ? conversations.data : null
  const rows = listing?.rows.filter(({ _id }) => !seen.includes(_id) && _id !== denial?.id) ?? null
  const selected = !scopeBlocked && !denial
    ? exactSelection ?? rows?.find(({ _id }) => _id === selectedId) : null
  const { _id: conversationId, teacherId, otherId } = selected ?? {}
  const exactId = exactSelection?._id
  const exactStudentId = exactSelection?.studentId
  const exactTeacherId = exactSelection?.teacherId
  const lookupExact = useCallback((signal) => exactId && !scopeBlocked
    ? findConversation(actorId, role, exactStudentId, exactTeacherId, signal) : null,
  [scopeBlocked, actorId, role, exactId, exactStudentId, exactTeacherId])
  const exact = useConversationRead(lookupExact, ({ status, data, error }) => {
    if (exactId && !scopeBlocked && (isDenial(error) || (status === 'ready' && data?._id !== exactId)))
      revokeSelection(error)
  })
  const history = useMessageHistory(conversationId, teacherId, otherId, page, ({ error }) => {
    if (conversationId && isDenial(error)) revokeSelection(error)
  })
  const ready = Boolean(selected && history.status === 'ready' && history.data)
  const messages = ready ? history.data.rows : []
  const participant = selected ? participantName(role, selected.studentId, otherId, teacherId, teachers) : ''
  const needle = search.trim().toLowerCase()
  const visibleRows = rows?.filter((row) => row._id !== selectedId || ready)
    .map((row) => ({ id: row._id, label: participantName(role, row.studentId, row.otherId, row.teacherId, teachers) }))
    .filter(({ label }) => label.toLowerCase().includes(needle))
  useLayoutEffect(() => {
    currentSelection.current = selectedId
    if (!moveFocus.current) return
    moveFocus.current = false
    const heading = selectedId ? messagesHeading : listHeading
    heading.current?.focus()
  }, [selectedId])
  const sendKey = 'send/' + selectedId
  const readKey = 'read/' + selectedId

  function refresh() {
    conversations.retry()
    exact.retry()
    history.retry()
  }

  function refreshInBackground() {
    conversations.revalidate()
    exact.revalidate()
    history.revalidate()
  }

  function revokeSelection(error = new ApiError('FORBIDDEN', { status: 403 })) {
    const id = selectedId
    if (!id || currentSelection.current !== id) return
    setDenial({ id, error })
    if (exactSelection) setSelectedId(null)
    setExactSelection(null)
    setInvalidId(null)
    setDrafts((previous) => {
      const next = { ...previous }
      delete next[id]
      return next
    })
    conversations.retry()
  }

  function recheckDenied() {
    setDenial(null)
    refresh()
  }

  const action = useWorkflowWrite(selectedId ?? actorId, (error) => {
    if (isDenial(error)) revokeSelection(error)
    else {
      setPage(1)
      history.revalidate()
    }
  })
  const sendOutcome = action.outcomes[sendKey]
  const readOutcome = action.outcomes[readKey]
  const recovery = recoveries[selectedId]
  const cleanup = cleanups[selectedId]
  const unresolved = sendOutcome?.kind === 'uncertain'
  const marker = recovery?.marker ?? (unresolved ? {
    actorId, conversationId: selectedId, clientMsgId: sendOutcome.payload.clientMsgId,
  } : null)
  const originalPayload = sendOutcome?.kind === 'uncertain' &&
    sendOutcome.payload?.clientMsgId === marker?.clientMsgId ? sendOutcome.payload : null
  const matchingKey = marker && messages.find((row) =>
    row.conversationId === selectedId && row.senderId === actorId && row.clientMsgId === marker.clientMsgId)
  const matched = matchingKey && (!originalPayload || matchesSend(matchingKey, actorId, originalPayload))
  const draft = drafts[selectedId] ?? ''
  const canCompose = recovery?.kind === 'empty' && !unresolved && !cleanup
  const canRetry = recovery?.kind === 'pending' && originalPayload && !matchingKey && !cleanup

  useRealtimeUpdates(realtimeClient, actorId, scopeBlocked || denial ? undefined : selectedId, (event) => {
    if (event.type === 'reconcile') refreshInBackground()
    if (['conversation:catchup', 'message:committed', 'notification:committed'].includes(event.type) && selectedId)
      history.revalidate()
    if (event.type === 'conversation:revoked') revokeSelection()
  })

  function changeDraft(value) {
    setDrafts((previous) => ({ ...previous, [selectedId]: value }))
  }

  function syncRecovery(id, fallback) {
    const next = readMessageRecovery(actorId, id)
    setRecoveries((previous) => ({ ...previous, [id]: next.kind === 'empty' && fallback ? fallback : next }))
  }

  function cleanRecovery(evidence) {
    const { marker: target } = evidence
    const next = clearMessageRecovery(target)
    const settled = next.kind === 'empty' ||
      (next.kind === 'pending' && next.marker.clientMsgId !== target.clientMsgId)
    setRecoveries((previous) => ({ ...previous, [target.conversationId]: next }))
    setCleanups((previous) => ({ ...previous, [target.conversationId]: settled ? null : evidence }))
    return settled
  }

  function acknowledge(evidence) {
    if (!ready || action.pending) return
    if (cleanRecovery(evidence)) {
      action.forget(sendKey)
      if (evidence.kind === 'delivered') changeDraft('')
    }
  }

  function select(value) {
    const id = typeof value === 'object' ? value?._id ?? null : value
    if (id !== selectedId) moveFocus.current = true
    currentSelection.current = id
    setSelectedId(id)
    setDenial(null)
    setExactSelection(typeof value === 'object' ? value : null)
    setPage(1)
    setInvalidId(null)
    if (id) syncRecovery(id)
    // Check current membership and discard any prior history before exposing a selection.
    refresh()
  }

  function changeConversationPage(direction) {
    const nextCursor = listing?.pagination.nextCursor
    if (direction === 'next' && (!nextCursor || pages.some(({ cursor }) => cursor === nextCursor))) return
    currentSelection.current = null
    setSelectedId(null)
    setDenial(null)
    setExactSelection(null)
    if (direction === 'previous') setPages(pages.slice(0, -1))
    else setPages([...pages, { cursor: nextCursor, seen: [...seen, ...rows.map(({ _id }) => _id)] }])
  }

  function send(retry = false) {
    if (!selected || !ready || action.pending) return
    if (!(retry ? canRetry : canCompose)) return
    const text = trimmedText(draft, 2000)
    if (!retry && !text) { setInvalidId(selectedId); return }
    setInvalidId(null)
    const payload = retry ? originalPayload : { text, clientMsgId: globalThis.crypto.randomUUID() }
    void action.run(sendKey, payload, async () => {
      const owned = retry ? (ownsMessageRecovery(marker) ? marker : null)
        : startMessageRecovery(actorId, selectedId, payload.clientMsgId)
      if (!owned) {
        if (!retry) {
          // A failed verification may leave a marker even though no POST ran.
          setCleanups((previous) => ({ ...previous, [selectedId]: {
            kind: 'unsent', marker: { actorId, conversationId: selectedId, clientMsgId: payload.clientMsgId },
          } }))
        }
        syncRecovery(selectedId, { kind: 'blocked' })
        throw new ApiError('RECOVERY_REQUIRED', { definitive: true })
      }
      syncRecovery(selectedId, { kind: 'blocked' })
      try {
        const result = await sendMessage(selected, payload, actorId)
        cleanRecovery({ marker: owned, kind: 'delivered' })
        return result
      } catch (error) {
        // A refused retry cannot establish the outcome of the original request.
        if (!retry && error?.definitive) cleanRecovery({ marker: owned, kind: 'refused' })
        else syncRecovery(selectedId)
        throw error
      }
    }, {
      retry,
      onSuccess: () => setDrafts((previous) => {
        if (trimmedText(previous[selectedId], 2000) !== payload.text) return previous
        const next = { ...previous }
        delete next[selectedId]
        return next
      }),
    })
  }

  return <section className="min-w-0 max-w-6xl space-y-5">
    {role !== 'parent' && <h1 className="text-2xl font-semibold text-royal-midnight sm:text-3xl">Communication</h1>}
    {directory?.status === 'loading' && <LoadingState label="Loading available teachers…" />}
    {directory?.status === 'error' && <ReadError resource="available teachers" read={directory} />}
    {denial && <>
      <p role="alert">This conversation is no longer in your authorized list.</p>
      <ReadError resource="message history" read={denial} retry={recheckDenied} />
    </>}
    {!scopeBlocked && conversations.status === 'loading' && <LoadingState label="Loading conversations…" />}
    {!scopeBlocked && conversations.status === 'error' && <ReadError resource="conversations" read={conversations} retry={refresh} />}
    <div className="min-w-0 gap-5 xl:grid xl:grid-cols-[minmax(15rem,1fr)_minmax(0,2fr)]">
      <aside className={`min-w-0 space-y-4 ${selectedId ? 'hidden md:block' : ''}`} aria-labelledby="conversation-list-heading">
        <h2 ref={listHeading} id="conversation-list-heading" tabIndex={-1} className="text-xl font-semibold">Conversations</h2>
        {directory && <>
          {directory.status === 'ready' && teachers.length === 0 &&
            <EmptyState title="No teachers available" description="There are no teacher allocations for this student in the current session." />}
          <OpenConversation actorId={actorId} role={role} studentId={studentId} teachers={teachers}
            rows={selectedId && !ready ? null : rows} refresh={refresh} select={select} refreshTeachers={directory.retry}
            writePending={Boolean(action.pending)} />
        </>}
        {rows && <>
          {!rows.length && <EmptyState title={listing.pagination.hasMore ? 'No authorized conversations on this page' : 'No conversations'}
            description={listing.pagination.hasMore ? 'Continue to check the next page.' : 'Authorized conversations will appear here.'} />}
          {role !== 'teacher' && <Button variant="outline" onClick={refresh}>Refresh conversations</Button>}
          {rows.length > 0 && <Input label="Find a conversation" type="search" value={search}
            onChange={(event) => setSearch(event.target.value)} placeholder="Participant name" />}
          {rows.length > 0 && !visibleRows.length && needle && <p role="status" className="text-sm text-accessible-muted">No conversations on this page match your search.</p>}
          <nav aria-label="Conversations" className="grid min-w-0 gap-2">
            {visibleRows.map(({ id, label }) => <Button key={id}
              className="h-auto w-full justify-start whitespace-normal text-left [overflow-wrap:anywhere]" aria-pressed={id === selectedId}
              variant={id === selectedId ? 'primary' : 'outline'} onClick={() => select(id)}>
              {label}
            </Button>)}
          </nav>
        </>}
        <ConversationPagination page={pages.length} hasNext={Boolean(listing?.pagination.hasMore)}
          disabled={Boolean(action.pending)} onPrevious={() => changeConversationPage('previous')}
          onNext={() => changeConversationPage('next')} />
      </aside>
      {selectedId && <section className="min-w-0 space-y-4" aria-labelledby="conversation-messages-heading">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h2 ref={messagesHeading} id="conversation-messages-heading" tabIndex={-1} className="text-xl font-semibold text-royal-midnight">Messages</h2>
          <Button variant="outline" onClick={() => select(null)}>Back to conversations</Button>
        </header>
        {rows && !selected && !denial &&
          <p role="alert">This conversation is no longer in your authorized list.</p>}
        {selected && history.status === 'loading' && <LoadingState label="Loading message history…" />}
        {selected && history.status === 'error' && <>
          <ReadError resource="message history" read={history} retry={() => {
            refresh()
            if (isDenial(history.error)) directory?.retry()
          }} />
          <WorkflowPagination page={page} onPageChange={setPage} disabled={Boolean(action.pending)} />
        </>}
        {action.pending === sendKey && <p role="status" className="rounded-control bg-ivory-mist p-3 text-sm">Sending message…</p>}
        {sendOutcome && !cleanup && action.pending !== sendKey &&
          <p role="status" className="rounded-control bg-ivory-mist p-3 text-sm">{outcomeMessage(sendOutcome.kind)}</p>}
        {marker && !cleanup && !action.pending && <p role="status">
          {matched ? (originalPayload ? 'Authorized history contains a message with this exact request identifier and content.'
            : 'Authorized history contains a message with this exact request identifier, sender and conversation.')
            : matchingKey ? 'The request identifier is already associated with different content.'
              : 'A previous send is unresolved. This history page cannot establish that it failed.'}
        </p>}
        {readOutcome && <p role="status">{outcomeMessage(readOutcome.kind)}</p>}
        {ready && <>
          <p className="font-semibold [overflow-wrap:anywhere]">{participant}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={Boolean(action.pending)} onClick={history.retry}>Refresh message history</Button>
            {canCompose && messages.length > 0 && <Button variant="ghost" disabled={Boolean(action.pending)}
              onClick={() => composer.current?.focus()}>Jump to message composer</Button>}
          </div>
          {!messages.length && <EmptyState title="No messages on this page" description="Messages are listed newest first." />}
          <ol aria-label="Message history, newest first" className="min-w-0 space-y-3">
            {messages.map((message) => <li key={message._id} className={`min-w-0 space-y-2 rounded-card border border-silver-linen p-3 sm:p-4 ${message.senderId === actorId ? 'bg-ivory-mist sm:ml-8' : 'bg-porcelain sm:mr-8'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 font-semibold [overflow-wrap:anywhere]">{message.senderId === actorId ? 'You' : participant}</p>
                <time className="text-sm text-accessible-muted" dateTime={message.createdAt}>{timestamp.format(new Date(message.createdAt))}</time>
              </div>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.text}</p>
              {message.senderId !== actorId && <p className="text-sm text-accessible-muted">{message.read ? 'Read' : 'Unread'}</p>}
            </li>)}
          </ol>
          <WorkflowPagination label="Message pages" page={page} pagination={history.data.pagination}
            onPageChange={setPage} disabled={Boolean(action.pending)} />
          {messages.some((row) => row.senderId !== actorId && !row.read) &&
            <Button variant="outline" disabled={Boolean(action.pending)} onClick={() => void action.run(
              readKey, null, () => markConversationRead(selected), { retry: readOutcome?.kind === 'uncertain' },
            )}>Mark incoming messages as read</Button>}
          {cleanup && <>
            <p role="alert">{cleanupMessage[cleanup.kind]} Recovery cleanup could not be verified. Sending is paused.</p>
            <Button variant="outline" disabled={Boolean(action.pending)} onClick={() => acknowledge(cleanup)}>Retry recovery cleanup</Button>
          </>}
          {!cleanup && recovery?.kind === 'blocked' && <>
            <p role="alert">Message recovery storage could not be verified. Sending is paused.</p>
            <Button variant="outline" onClick={() => { syncRecovery(selectedId); refresh() }}>Recheck message recovery</Button>
          </>}
          {marker && !cleanup && recovery?.kind !== 'blocked' && !matched && !action.pending && <Button variant="outline"
            onClick={() => { syncRecovery(selectedId); refresh() }}>Recheck message recovery</Button>}
          {marker && !cleanup && (matched ? <Button disabled={Boolean(action.pending)}
            onClick={() => acknowledge({ marker, kind: 'delivered' })}>Acknowledge history result</Button> : canRetry &&
            <Button disabled={Boolean(action.pending)} onClick={() => send(true)}>Retry with the same message ID</Button>)}
          {(canCompose || action.pending === sendKey) && <form className="min-w-0 space-y-3 rounded-card border border-silver-linen bg-porcelain p-4" noValidate onSubmit={(event) => { event.preventDefault(); send() }}>
            <label htmlFor="teacher-message" className="block text-sm font-semibold text-royal-midnight">Message</label>
            <textarea ref={composer} id="teacher-message" className="portal-field min-h-28 w-full resize-y [overflow-wrap:anywhere]"
              value={draft} maxLength={2000} disabled={Boolean(action.pending)} required
              aria-invalid={invalidId === selectedId} aria-describedby={invalidId === selectedId ? 'teacher-message-error' : undefined}
              onChange={(event) => { changeDraft(event.target.value); setInvalidId(null) }} />
            {invalidId === selectedId && <p id="teacher-message-error" className="text-sm text-error" role="alert">Enter a message using 1 to 2000 characters.</p>}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button type="submit" loading={action.pending === sendKey} disabled={Boolean(action.pending)}>Send message</Button>
              <span className="text-sm text-accessible-muted">{draft.length} / 2000</span>
            </div>
          </form>}
        </>}
      </section>}
    </div>
  </section>
}
