import { useCallback, useState } from 'react'
import { ApiError } from '../../shared/api/errors.js'
import { Button } from '../../shared/components/ui/index.js'
import { EmptyState } from '../../shared/components/common/EmptyState.jsx'
import { LoadingState } from '../../shared/components/common/LoadingState.jsx'
import OpenConversation from './OpenConversation.jsx'
import WorkflowPagination from './WorkflowPagination.jsx'
import { markConversationRead, readConversations, readMessages, sendMessage } from './api.js'
import { isDenial, matchesSend, trimmedText } from './data.js'
import { clearMessageRecovery, ownsMessageRecovery, readMessageRecovery, startMessageRecovery } from './message-recovery.js'
import { useConversationRead } from './useConversationRead.js'
import { outcomeMessage, useWorkflowWrite } from './useWorkflowWrite.js'

const cleanupMessage = {
  delivered: 'Message delivery was verified.',
  refused: 'The server refused the send.',
  unsent: 'The message was not sent.',
}

export default function ConversationWorkspace({ actorId, role, studentId, ReadError, directory }) {
  const [selectedId, setSelectedId] = useState(null)
  const [page, setPage] = useState(1)
  const [drafts, setDrafts] = useState({})
  const [invalidId, setInvalidId] = useState(null)
  const [recoveries, setRecoveries] = useState({})
  const [cleanups, setCleanups] = useState({})
  const teachers = directory?.data
  const scopeBlocked = directory?.status === 'loading' || isDenial(directory?.error)
  const listRead = useCallback((signal) => scopeBlocked ? [] : readConversations(actorId, role, signal), [actorId, role, scopeBlocked])
  const conversations = useConversationRead(listRead)
  const rows = !scopeBlocked && conversations.status === 'ready'
    ? conversations.data.filter((row) => role !== 'parent' || row.studentId === studentId) : null
  const selected = rows?.find(({ _id }) => _id === selectedId)
  const { _id: conversationId, teacherId, otherId } = selected ?? {}
  const historyRead = useCallback((signal) => conversationId
    ? readMessages({ _id: conversationId, teacherId, otherId }, page, signal) : null,
  [conversationId, teacherId, otherId, page])
  const history = useConversationRead(historyRead)
  const ready = Boolean(selected && history.status === 'ready' && history.data)
  const messages = ready ? history.data.rows : []
  const sendKey = 'send/' + selectedId
  const readKey = 'read/' + selectedId

  function refresh() {
    conversations.retry()
    history.retry()
  }

  const action = useWorkflowWrite(selectedId ?? actorId, (error) => {
    if (isDenial(error)) {
      refresh()
      directory?.retry()
    }
    else {
      setPage(1)
      history.retry()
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

  function select(id) {
    setSelectedId(id)
    setPage(1)
    setInvalidId(null)
    if (id) syncRecovery(id)
    // Check current membership and discard any prior history before exposing a selection.
    refresh()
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

  return <section className="min-w-0 space-y-4">
    {role !== 'parent' && <h1 className="text-3xl font-semibold">Communication</h1>}
    {directory && <>
      {directory.status === 'loading' && <LoadingState label="Loading available teachers…" />}
      {directory.status === 'error' && <ReadError resource="available teachers" read={directory} />}
      {directory.status === 'ready' && teachers.length === 0 &&
        <EmptyState title="No teachers available" description="There are no teacher allocations for this student in the current session." />}
      <OpenConversation actorId={actorId} role={role} studentId={studentId} teachers={teachers}
        rows={selectedId && !ready ? null : rows} refresh={refresh} select={select} refreshTeachers={directory.retry}
        writePending={Boolean(action.pending)} />
    </>}
    {!scopeBlocked && conversations.status === 'loading' && <LoadingState label="Loading conversations…" />}
    {!scopeBlocked && conversations.status === 'error' && <ReadError resource="conversations" read={conversations} retry={refresh} />}
    {rows && <>
      {!rows.length && <EmptyState title="No conversations" description="Authorized conversations will appear here." />}
      {role !== 'teacher' && <Button variant="outline" onClick={refresh}>Refresh conversations</Button>}
      <nav aria-label="Conversations" className="flex flex-wrap gap-2">
        {rows.filter((row) => row._id !== selectedId || ready).map((row) => <Button key={row._id}
          className="h-auto max-w-full whitespace-normal break-all text-left" aria-pressed={row._id === selectedId}
          variant="outline" onClick={() => select(row._id)}>
          {role === 'teacher'
            ? (row.otherId === row.studentId ? 'Student ' : 'Parent ') + row.otherId
            : teachers?.find(({ id }) => id === row.teacherId)?.name ?? 'Teacher ' + row.teacherId}
        </Button>)}
      </nav>
    </>}
    {selectedId && <section className="space-y-3" aria-labelledby="conversation-messages-heading">
      <h2 id="conversation-messages-heading" className="text-xl font-semibold">Messages</h2>
      <Button variant="outline" onClick={() => select(null)}>Back to conversations</Button>
      {rows && !selected &&
        <p role="alert">This conversation is no longer in your authorized list.</p>}
      {selected && history.status === 'loading' && <LoadingState label="Loading message history…" />}
      {selected && history.status === 'error' && <>
        <ReadError resource="message history" read={history} retry={() => {
          refresh()
          if (isDenial(history.error)) directory?.retry()
        }} />
        <WorkflowPagination page={page} onPageChange={setPage} disabled={Boolean(action.pending)} />
      </>}
      {sendOutcome && !cleanup && <p role="status">{outcomeMessage(sendOutcome.kind)}</p>}
      {marker && !cleanup && !action.pending && <p role="status">
        {matched ? (originalPayload ? 'Authorized history contains a message with this exact request identifier and content.'
          : 'Authorized history contains a message with this exact request identifier, sender and conversation.')
          : matchingKey ? 'The request identifier is already associated with different content.'
            : 'A previous send is unresolved. This history page cannot establish that it failed.'}
      </p>}
      {readOutcome && <p role="status">{outcomeMessage(readOutcome.kind)}</p>}
      {ready && <>
        <p className="break-all">Student ID {selected.studentId} · Participant ID {role === 'teacher' ? selected.otherId : selected.teacherId}</p>
        <Button variant="outline" disabled={Boolean(action.pending)} onClick={history.retry}>Refresh message history</Button>
        {!messages.length && <EmptyState title="No messages on this page" description="Messages are listed newest first." />}
        <ol aria-label="Message history, newest first" className="space-y-2">
          {messages.map((message) => <li key={message._id} className="space-y-1 rounded-card border border-silver-linen bg-porcelain p-3">
            <p className="font-semibold">{message.senderId === actorId ? 'You' : 'Other participant'}</p>
            <p className="whitespace-pre-wrap break-words">{message.text}</p>
            <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString()}</time>
            {message.senderId !== actorId && <p>{message.read ? 'Read' : 'Unread'}</p>}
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
        {(canCompose || action.pending === sendKey) && <form className="space-y-2" noValidate onSubmit={(event) => { event.preventDefault(); send() }}>
          <label htmlFor="teacher-message">Message</label>
          <textarea id="teacher-message" className="block w-full rounded-control border border-silver-linen p-2"
            value={draft} maxLength={2000} disabled={Boolean(action.pending)} required
            aria-invalid={invalidId === selectedId} aria-describedby={invalidId === selectedId ? 'teacher-message-error' : undefined}
            onChange={(event) => { changeDraft(event.target.value); setInvalidId(null) }} />
          {invalidId === selectedId && <p id="teacher-message-error" role="alert">Enter a message using 1 to 2000 characters.</p>}
          <Button type="submit" disabled={Boolean(action.pending)}>Send message</Button>
        </form>}
      </>}
    </section>}
  </section>
}
