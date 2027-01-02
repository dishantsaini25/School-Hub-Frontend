import { useEffect, useEffectEvent } from 'react'
import { io } from 'socket.io-client'

const isId = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)
const exact = (payload, fields) => payload && typeof payload === 'object' && !Array.isArray(payload) &&
  Object.keys(payload).length === fields.length && fields.every((field) => Object.hasOwn(payload, field) && isId(payload[field]))

export function createRealtimeClient({
  origin, observeCredentials, connect = io,
  schedule = globalThis.setTimeout, cancel = globalThis.clearTimeout, random = Math.random,
}) {
  const listeners = new Set()
  const seen = new Set()
  let stopCredentials
  let credentials
  let socket
  let subscribedId
  let sequence = 0
  let deniedId
  let reconnectTimer
  let subscribeTimer
  let connectionFailures = 0
  let subscriptionFailures = 0
  let dialing = false
  let invalidated = false

  function delay(failures) {
    const ceiling = Math.min(30_000, 1000 * 2 ** Math.min(5, failures))
    // Jitter within half to full delay, with a 30-second maximum.
    return Math.floor(ceiling * (0.5 + 0.5 * random()))
  }

  function clearReconnect() {
    cancel(reconnectTimer)
    reconnectTimer = undefined
  }

  function clearSubscribe() {
    cancel(subscribeTimer)
    subscribeTimer = undefined
  }

  function dial(active) {
    if (socket !== active || invalidated || dialing || active.connected || !listeners.size) return
    dialing = true
    active.connect()
  }

  function reconnect(active) {
    if (socket !== active || invalidated || reconnectTimer !== undefined || !listeners.size) return
    reconnectTimer = schedule(() => {
      reconnectTimer = undefined
      dial(active)
    }, delay(connectionFailures))
    connectionFailures = Math.min(5, connectionFailures + 1)
  }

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

  function revoke(conversationId) {
    deniedId = conversationId
    clearSubscribe()
    subscribedId = undefined
    sequence++
    dispatch({ type: 'conversation:revoked', conversationId }, true)
  }

  function invalidateConnection(active) {
    if (invalidated) return
    invalidated = true
    subscribedId = undefined
    clearReconnect()
    clearSubscribe()
    sequence++
    dispatch({ type: 'reconcile' })
    active.disconnect()
  }

  function requestSubscription(active, conversationId) {
    if (socket !== active || !active.connected || !listeners.size || invalidated ||
        subscribedId !== conversationId || deniedId === conversationId) return
    const attempt = ++sequence
    active.timeout(5000).emit('conversation:subscribe', { conversationId }, (error, ack) => {
      if (socket !== active || sequence !== attempt || subscribedId !== conversationId || !active.connected) return
      if (!error && ack?.ok === true) {
        subscriptionFailures = 0
        dispatch({ type: 'conversation:catchup', conversationId }, true)
        return
      }
      if (!error && ack?.code === 'FORBIDDEN') return revoke(conversationId)
      if (!error && ack?.code === 'SESSION_EXPIRED') return invalidateConnection(active)
      dispatch({ type: 'conversation:catchup', conversationId }, true)
      if (!error && ack?.code === 'INVALID') return
      clearSubscribe()
      subscribeTimer = schedule(() => {
        subscribeTimer = undefined
        requestSubscription(active, conversationId)
      }, delay(subscriptionFailures))
      subscriptionFailures = Math.min(5, subscriptionFailures + 1)
    })
  }

  function updateSubscription() {
    if (!socket?.connected || invalidated) return
    const next = [...listeners].find(({ actorId, conversationId }) =>
      actorId === credentials.actorId && isId(conversationId))?.conversationId
    const target = next === deniedId ? undefined : next
    if (target === subscribedId) return
    const active = socket
    const previous = subscribedId
    clearSubscribe()
    sequence++
    subscriptionFailures = 0
    subscribedId = target
    if (previous) active.timeout(5000).emit('conversation:unsubscribe', { conversationId: previous }, () => {})
    if (target) requestSubscription(active, target)
  }

  function stopSocket() {
    const previous = socket
    socket = undefined
    subscribedId = undefined
    deniedId = undefined
    dialing = false
    invalidated = false
    connectionFailures = 0
    subscriptionFailures = 0
    clearReconnect()
    clearSubscribe()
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
      reconnection: false, timeout: 8000,
      auth: { accessToken: next.accessToken },
    })
    socket = active

    active.on('connect', () => {
      if (socket !== active) return
      dialing = false
      clearReconnect()
      connectionFailures = 0
      subscribedId = undefined
      dispatch({ type: 'reconcile' })
      updateSubscription()
    })
    active.on('session:invalidated', (payload) => {
      if (socket !== active || !payload || Object.keys(payload).length !== 1 ||
        !['SESSION_EXPIRED', 'SESSION_REVOKED', 'SESSION_ROTATED'].includes(payload.code)) return
      invalidateConnection(active)
    })
    active.on('disconnect', (reason) => {
      if (socket !== active) return
      dialing = false
      subscribedId = undefined
      clearSubscribe()
      sequence++
      if (invalidated) return
      if (reason === 'io server disconnect') dispatch({ type: 'reconcile' })
      reconnect(active)
    })
    active.on('connect_error', (error) => {
      if (socket !== active) return
      dialing = false
      if (error?.data?.code === 'UNAUTHORIZED') return invalidateConnection(active)
      reconnect(active)
    })
    active.on('conversation:revoked', (payload) => {
      if (socket === active && exact(payload, ['conversationId']) && subscribedId === payload.conversationId) {
        revoke(payload.conversationId)
      }
    })
    active.on('message:committed', (payload) => {
      if (socket === active && exact(payload, ['conversationId', 'messageId']) && subscribedId === payload.conversationId)
        accept('message:' + payload.messageId, { type: 'message:committed', ...payload }, true)
    })
    active.on('notification:committed', (payload) => {
      if (socket === active && !invalidated && exact(payload, ['notificationId']))
        accept('notification:' + payload.notificationId, { type: 'notification:committed', ...payload }, false)
    })
    dial(active)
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
