import { useEffect, useEffectEvent } from 'react'
import { io } from 'socket.io-client'

const isId = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)
const exact = (payload, fields) => payload && typeof payload === 'object' && !Array.isArray(payload) &&
  Object.keys(payload).length === fields.length && fields.every((field) => Object.hasOwn(payload, field) && isId(payload[field]))

export function createRealtimeClient({ origin, observeCredentials, connect = io }) {
  const listeners = new Set()
  const seen = new Set()
  let stopCredentials
  let credentials
  let socket
  let subscribedId
  let sequence = 0

  function dispatch(event, specific = false) {
    if (!credentials) return
    for (const entry of listeners) {
      if (entry.actorId === credentials.actorId && (!specific || entry.conversationId === event.conversationId))
        entry.receive(event)
    }
  }

  function accept(key, event, specific) {
    if (seen.has(key)) return
    if (seen.size >= 256) seen.delete(seen.values().next().value)
    seen.add(key)
    dispatch(event, specific)
  }

  function updateSubscription() {
    if (!socket?.connected) return
    const next = [...listeners].find(({ actorId, conversationId }) =>
      actorId === credentials.actorId && isId(conversationId))?.conversationId
    if (next === subscribedId) return
    const active = socket
    const previous = subscribedId
    const attempt = ++sequence
    subscribedId = next
    if (previous) active.timeout(5000).emit('conversation:unsubscribe', { conversationId: previous }, () => {})
    if (!next) return
    active.timeout(5000).emit('conversation:subscribe', { conversationId: next }, (error, ack) => {
      if (socket !== active || sequence !== attempt || subscribedId !== next || !active.connected) return
      if (!error && ack?.ok === false && ack.code === 'FORBIDDEN') {
        subscribedId = undefined
        dispatch({ type: 'conversation:revoked', conversationId: next }, true)
        return
      }
      // Verify the visible history via REST whether or not realtime subscribed successfully.
      dispatch({ type: 'conversation:catchup', conversationId: next }, true)
    })
  }

  function stopSocket() {
    const previous = socket
    socket = undefined
    subscribedId = undefined
    sequence++
    previous?.removeAllListeners()
    previous?.disconnect()
  }

  function start(next) {
    if (next && credentials?.revision === next.revision && credentials.generation === next.generation) return
    stopSocket()
    credentials = next
    seen.clear()
    if (!next) return
    const active = connect(origin, {
      path: '/socket.io', autoConnect: false, forceNew: true,
      reconnectionAttempts: 5, timeout: 8000,
      auth: { accessToken: next.accessToken },
    })
    socket = active

    active.on('connect', () => {
      if (socket !== active) return
      subscribedId = undefined
      dispatch({ type: 'reconcile' })
      updateSubscription()
    })
    let invalidated = false
    active.on('session:invalidated', (payload) => {
      if (socket !== active || !payload || Object.keys(payload).length !== 1 ||
        !['SESSION_EXPIRED', 'SESSION_REVOKED', 'SESSION_ROTATED'].includes(payload.code)) return
      invalidated = true
      dispatch({ type: 'reconcile' })
    })
    active.on('disconnect', (reason) => {
      if (socket !== active) return
      subscribedId = undefined
      sequence++
      // Socket.IO reconnects after a network failure. A server invalidation can
      // only recover through the existing REST auth lifecycle and a new revision.
      if (reason === 'io server disconnect' && !invalidated) dispatch({ type: 'reconcile' })
      invalidated = false
    })
    active.on('connect_error', (error) => {
      if (socket === active && error?.data?.code === 'UNAUTHORIZED') dispatch({ type: 'reconcile' })
    })
    active.on('conversation:revoked', (payload) => {
      if (socket === active && exact(payload, ['conversationId']) && subscribedId === payload.conversationId) {
        subscribedId = undefined
        sequence++
        dispatch({ type: 'conversation:revoked', ...payload }, true)
      }
    })
    active.on('message:committed', (payload) => {
      if (socket === active && exact(payload, ['conversationId', 'messageId']) && subscribedId === payload.conversationId)
        accept('message:' + payload.messageId, { type: 'message:committed', ...payload }, true)
    })
    active.on('notification:committed', (payload) => {
      if (socket === active && exact(payload, ['notificationId']))
        accept('notification:' + payload.notificationId, { type: 'notification:committed', ...payload }, false)
    })
    active.connect()
  }

  return {
    subscribe(actorId, conversationId, receive) {
      if (!origin) return () => {}
      const entry = { actorId, conversationId, receive }
      listeners.add(entry)
      if (!stopCredentials) stopCredentials = observeCredentials(start)
      updateSubscription()
      return () => {
        listeners.delete(entry)
        if (listeners.size) updateSubscription()
        else void Promise.resolve().then(() => {
          if (listeners.size) return
          stopCredentials?.()
          stopCredentials = undefined
          credentials = undefined
          seen.clear()
          stopSocket()
        })
      }
    },
  }
}

export function useRealtimeUpdates(client, actorId, conversationId, receive) {
  const onUpdate = useEffectEvent(receive)
  useEffect(() => client.subscribe(actorId, conversationId, (event) => onUpdate(event)), [client, actorId, conversationId])
}
