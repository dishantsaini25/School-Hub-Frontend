import assert from 'node:assert/strict'
import test from 'node:test'
import { parseRealtimeOrigin } from '../src/shared/config/env.js'
import { createRealtimeClient } from '../src/shared/realtime/client.js'

const actor = '1'.repeat(24)
const other = '2'.repeat(24)
const conversationId = '3'.repeat(24)
const otherConversation = '4'.repeat(24)
const messageId = '5'.repeat(24)
const notificationId = '6'.repeat(24)

function harness(origin = 'https://realtime.example.test') {
  let observer
  const sockets = []
  const queue = new Map()
  let timerId = 0
  const client = createRealtimeClient({
    origin,
    random: () => 0.5,
    schedule(callback, delay) {
      queue.set(++timerId, { callback, delay })
      return timerId
    },
    cancel(id) { queue.delete(id) },
    observeCredentials(callback) {
      observer = callback
      callback(null)
      return () => { observer = undefined }
    },
    connect(url, options) {
      const handlers = new Map()
      const requests = []
      const socket = {
        url, options, requests, connected: false,
        on(name, handle) { handlers.set(name, handle) },
        listener(name) { return handlers.get(name) },
        receive(name, value) { handlers.get(name)?.(value) },
        attempts: 0,
        connect() { socket.attempts++ },
        disconnect() { socket.connected = false },
        removeAllListeners() { handlers.clear() },
        enter() {
          socket.connected = true
          socket.receive('connect')
        },
        timeout() {
          return { emit(name, payload, ack) { requests.push({ name, payload, ack }) } }
        },
      }
      sockets.push(socket)
      return socket
    },
  })
  return {
    client, sockets,
    credentials(value) { observer(value) },
    observing() { return Boolean(observer) },
    delays() { return [...queue.values()].map(({ delay }) => delay) },
    fire() {
      const [id, scheduled] = queue.entries().next().value
      queue.delete(id)
      scheduled.callback()
      return scheduled.delay
    },
  }
}

test('realtime origin accepts exact HTTPS and synthetic loopback origins', () => {
  assert.equal(parseRealtimeOrigin('https://portal.example.test'), 'https://portal.example.test')
  assert.equal(parseRealtimeOrigin('http://127.0.0.1:5000'), 'http://127.0.0.1:5000')
  for (const value of ['http://portal.example.test', 'https://portal.example.test/', 'https://portal.example.test/?a=b',
    'https://user:password@portal.example.test', 'https://portal.example.test/path', 'null', '']) {
    assert.equal(parseRealtimeOrigin(value), undefined)
  }
})

test('realtime hints deduplicate, reinstall scope on reconnect, and ignore late acknowledgements', async () => {
  const h = harness()
  const notices = []
  const first = h.client.subscribe(actor, conversationId, (event) => notices.push(event))
  h.credentials({ actorId: actor, generation: 0, revision: 1, accessToken: 'first-memory-bearer' })
  const [socket] = h.sockets
  assert.equal(socket.url, 'https://realtime.example.test')
  assert.equal(socket.options.path, '/socket.io')
  assert.deepEqual(socket.options.auth, { accessToken: 'first-memory-bearer' })
  assert.equal(socket.options.query, undefined)
  socket.enter()
  assert.deepEqual(notices, [{ type: 'reconcile' }])
  const start = socket.requests[0]
  assert.equal(start.name, 'conversation:subscribe')
  assert.deepEqual(start.payload, { conversationId })
  start.ack(null, { ok: true })
  socket.receive('message:committed', { conversationId, messageId, leaked: 'body' })
  socket.receive('message:committed', { conversationId, messageId })
  socket.receive('message:committed', { conversationId, messageId })
  socket.receive('notification:committed', { notificationId })
  socket.receive('notification:committed', { notificationId })
  assert.deepEqual(notices.map(({ type }) => type), [
    'reconcile', 'conversation:catchup', 'message:committed', 'notification:committed',
  ])

  first()
  const second = h.client.subscribe(actor, otherConversation, (event) => notices.push(event))
  await Promise.resolve()
  assert.equal(h.sockets.length, 1)
  assert.deepEqual(socket.requests.slice(-2).map(({ name, payload }) => ({ name, payload })), [
    { name: 'conversation:unsubscribe', payload: { conversationId } },
    { name: 'conversation:subscribe', payload: { conversationId: otherConversation } },
  ])
  start.ack(null, { ok: false, code: 'FORBIDDEN' })
  assert.equal(notices.at(-1).type, 'notification:committed')
  socket.requests.at(-1).ack(new Error('Network failed'))
  assert.deepEqual(notices.at(-1), { type: 'conversation:catchup', conversationId: otherConversation })

  socket.connected = false
  socket.receive('disconnect', 'transport close')
  socket.enter()
  assert.equal(notices.at(-1).type, 'reconcile')
  assert.deepEqual(socket.requests.at(-1).payload, { conversationId: otherConversation })
  socket.receive('conversation:revoked', { conversationId: otherConversation })
  assert.deepEqual(notices.at(-1), { type: 'conversation:revoked', conversationId: otherConversation })
  second()
  await Promise.resolve()
  assert.equal(h.observing(), false)
  assert.equal(socket.connected, false)
})

test('bearer changes replace credentials and stale sessions cannot signal the next actor', async () => {
  const h = harness()
  let seen = 0
  const dispose = h.client.subscribe(actor, conversationId, () => { seen++ })
  h.credentials({ actorId: actor, generation: 0, revision: 1, accessToken: 'first' })
  const original = h.sockets[0]
  original.enter()
  const staleNotification = original.listener('notification:committed')
  h.credentials({ actorId: other, generation: 1, revision: 2, accessToken: 'replacement' })
  assert.equal(original.connected, false)
  assert.equal(h.sockets[1].options.auth.accessToken, 'replacement')
  staleNotification({ notificationId })
  h.sockets[1].enter()
  assert.equal(seen, 1)
  h.credentials(null)
  assert.equal(h.sockets[1].connected, false)
  dispose()
  await Promise.resolve()
})

test('unconfigured realtime leaves REST listeners without a socket or credential observer', () => {
  const h = harness('')
  h.client.subscribe(actor, conversationId, () => assert.fail('Unexpected update'))()
  assert.equal(h.observing(), false)
  assert.deepEqual(h.sockets, [])
})

const credentials = { actorId: actor, generation: 0, revision: 1, accessToken: 'test-bearer' }

test('recovers beyond five outages and temporary server disconnects using one bounded timer', async () => {
  const h = harness()
  const events = []
  const stop = h.client.subscribe(actor, conversationId, (event) => events.push(event))
  h.credentials(credentials)
  const socket = h.sockets[0]
  assert.equal(socket.options.reconnection, false)
  const delays = []
  for (let i = 0; i < 10; i++) {
    socket.receive('connect_error', new Error('Unavailable'))
    socket.receive('connect_error', new Error('Duplicate transport failure'))
    assert.equal(h.delays().length, 1)
    delays.push(h.fire())
  }
  assert.equal(socket.attempts, 11)
  assert.deepEqual(delays, [750, 1500, 3000, 6000, 12000, 22500, 22500, 22500, 22500, 22500])
  socket.enter()
  socket.requests.at(-1).ack(null, { ok: true })
  socket.receive('message:committed', { conversationId, messageId })
  socket.connected = false
  socket.receive('disconnect', 'io server disconnect')
  assert.deepEqual(h.delays(), [750])
  h.fire()
  socket.enter()
  socket.requests.at(-1).ack(null, { ok: true })
  socket.receive('message:committed', { conversationId, messageId })
  assert.equal(events.filter(({ type }) => type === 'message:committed').length, 1)
  assert.equal(events.filter(({ type }) => type === 'conversation:catchup').length, 2)
  assert.equal(h.sockets.length, 1)
  stop()
  await Promise.resolve()
  assert.deepEqual(h.delays(), [])
})

test('retries lost and transient subscription acknowledgements, then stops after revocation', async () => {
  const h = harness()
  const seen = []
  const stop = h.client.subscribe(actor, conversationId, (event) => seen.push(event))
  h.credentials(credentials)
  const socket = h.sockets[0]
  socket.enter()
  const first = socket.requests.at(-1)
  first.ack(new Error('Ack timed out'))
  assert.equal(h.fire(), 750)
  first.ack(null, { ok: false, code: 'FORBIDDEN' })
  assert.ok(!seen.some(({ type }) => type === 'conversation:revoked'))
  socket.requests.at(-1).ack(null, { ok: false, code: 'UNAVAILABLE' })
  assert.equal(h.fire(), 1500)
  socket.requests.at(-1).ack(null, { ok: true })
  assert.deepEqual(h.delays(), [])
  socket.receive('conversation:revoked', { conversationId })
  assert.equal(seen.at(-1).type, 'conversation:revoked')
  socket.connected = false
  socket.receive('disconnect', 'transport close')
  h.fire()
  const requests = socket.requests.length
  socket.enter()
  assert.equal(socket.requests.length, requests)
  stop()
  await Promise.resolve()
})

test('invalidated sessions reconcile through REST and actor changes or logout cancel old reconnects', async () => {
  const h = harness()
  const seen = []
  const stop = h.client.subscribe(actor, conversationId, (event) => seen.push(event))
  h.credentials(credentials)
  const socket = h.sockets[0]
  socket.enter()
  socket.receive('session:invalidated', { code: 'SESSION_EXPIRED' })
  socket.receive('disconnect', 'io server disconnect')
  assert.deepEqual(h.delays(), [])
  assert.deepEqual(seen.map(({ type }) => type), ['reconcile', 'reconcile'])

  const staleAck = socket.requests[0].ack
  h.credentials({ ...credentials, revision: 2 })
  h.sockets[1].receive('connect_error', { data: { code: 'UNAUTHORIZED' } })
  assert.deepEqual(h.delays(), [])
  assert.equal(seen.at(-1).type, 'reconcile')
  h.credentials({ ...credentials, revision: 3 })
  h.sockets[2].receive('connect_error', { data: { code: 'UNAVAILABLE' } })
  assert.equal(h.delays().length, 1)
  h.credentials({ ...credentials, actorId: other, generation: 1, revision: 4 })
  assert.deepEqual(h.delays(), [])
  h.sockets[3].receive('connect_error', new Error('Temporary'))
  h.credentials(null)
  assert.deepEqual(h.delays(), [])
  staleAck(null, { ok: true })
  assert.ok(!seen.some(({ type }) => type === 'conversation:catchup'))
  stop()
  await Promise.resolve()
})
