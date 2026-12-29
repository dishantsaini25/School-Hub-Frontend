import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import {
  readAdmissionClasses, readApplicationStatus, recoverApplication, submitApplication,
} from '../lib/api.js'
import {
  createApplicationSubmission, createSubmissionCredentials, recoveryGuardKey,
  recoveryKey, recoveryLifetime, validateApplication,
} from '../lib/admissions.js'

const reference = '1'.repeat(24)
const statusToken = 'a'.repeat(64)
const submissionKey = 'b'.repeat(64)
const pair = { submissionKey, statusToken }
const classes = [{ _id: '2'.repeat(24), name: 'Class Two' }]
const body = { studentName: 'Synthetic Student', guardianName: 'Synthetic Guardian',
  email: 'synthetic@example.test', classId: classes[0]._id }
const received = { kind: 'success', applicationId: reference }
const success = (data, status = 200) => Response.json({ success: true, message: 'OK', data }, { status })
const reject = (status, code, message = code) => Response.json({
  success: false, code, message, fieldErrors: {},
}, { status })

function stub(response) {
  const calls = []
  return { calls, options: {
    baseUrl: 'https://api.example.test',
    fetcher: async (...args) => {
      calls.push(args)
      if (response instanceof Error) throw response
      return response
    },
  } }
}

function storage() {
  const data = new Map()
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  }
}

function setup(t, { session = storage(), ...options } = {}) {
  const states = []
  const app = createApplicationSubmission(state => states.push(state), {
    getStorage: () => session, createCredentials: () => pair, ...options,
  })
  t.after(() => app.stop())
  app.restore()
  return { app, session, current: () => states.at(-1) }
}

test('admissions retains its CMS page and existing navigation entry with both admissions actions', async () => {
  const page = await readFile(new URL('../app/admissions/page.jsx', import.meta.url), 'utf8')
  const cms = await readFile(new URL('../components/cms-page.jsx', import.meta.url), 'utf8')
  assert.match(page, /<CmsPage name="admissions"/)
  for (const [path, label] of [['apply', 'Apply Now'], ['track', 'Track Application']]) {
    assert.match(cms, new RegExp(`href="/admissions/${path}"[^>]*>${label}`))
    assert.match(await readFile(new URL(`../app/admissions/${path}/page.jsx`, import.meta.url), 'utf8'), /export default function/)
  }
})

test('application validation normalizes input and enforces required fields, formats and limits', () => {
  assert.deepEqual(validateApplication({ ...body, studentName: '  Synthetic Student ',
    email: ' Synthetic@EXAMPLE.TEST ' }, classes), { body, errors: {} })
  assert.deepEqual(Object.keys(validateApplication({}, classes).errors),
    ['studentName', 'guardianName', 'email', 'classId'])
  const longEmail = 'a'.repeat(147) + '@example.test'
  assert.equal(longEmail.length, 160)
  assert.deepEqual(validateApplication({ ...body, studentName: 'x'.repeat(180), email: longEmail }, classes).errors, {})
  assert.deepEqual(Object.keys(validateApplication({
    ...body, guardianName: 'x'.repeat(181), email: 'a' + longEmail, classId: 'f'.repeat(24),
  }, classes).errors), ['guardianName', 'email', 'classId'])
  assert.match(validateApplication({ ...body, email: 'a..b@example.test' }, classes).errors.email, /valid email/)
})

test('browser credential generation uses two independent 32-byte secure random draws', () => {
  const sizes = []
  const generated = createSubmissionCredentials({
    getRandomValues(bytes) { sizes.push(bytes.length); return bytes.fill(sizes.length) },
  })
  assert.deepEqual(sizes, [32, 32])
  assert.deepEqual(generated, { submissionKey: '01'.repeat(32), statusToken: '02'.repeat(32) })
  assert.throws(() => createSubmissionCredentials({ getRandomValues: bytes => bytes }), /Invalid submission/)
})

test('class discovery validates projections and handles empty, rate-limited and failed reads', async () => {
  for (const data of [classes, []]) {
    const { options, calls } = stub(success(data))
    assert.deepEqual(await readAdmissionClasses(options), { kind: 'ok', data })
    assert.equal(calls[0][0], 'https://api.example.test/api/v1/public/classes')
    assert.equal(calls[0][1].method, 'GET')
  }
  for (const [response, kind] of [
    [success([{ _id: 'invalid', name: 'Class' }]), 'unavailable'],
    [new Error('offline'), 'unavailable'],
    [reject(429, 'LIMIT'), 'rate-limit'],
  ]) assert.deepEqual(await readAdmissionClasses(stub(response).options), { kind })
})

test('creation accepts 201 and 200 with an exact ID-only response and sends credentials only in headers', async () => {
  for (const status of [201, 200]) {
    const { calls, options } = stub(success({ applicationId: reference }, status))
    assert.deepEqual(await submitApplication(body, pair, options), received)
    assert.equal(calls.length, 1)
    const [[url, init]] = calls
    assert.equal(url, 'https://api.example.test/api/v1/public/applications')
    assert.deepEqual(init.headers, { Accept: 'application/json', 'Content-Type': 'application/json',
      'Idempotency-Key': submissionKey, 'X-Status-Token': statusToken })
    assert.equal(init.method, 'POST')
    assert.deepEqual(JSON.parse(init.body), body)
    assert.equal(init.cache, 'no-store')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'error')
    assert.equal(init.referrerPolicy, 'no-referrer')
  }
})

test('creation distinguishes definitive rejection, conflict, and ambiguous writes without replay or error disclosure', async () => {
  for (const [response, kind, definitive] of [
    [reject(400, 'INVALID'), 'invalid', true],
    [reject(404, 'NOT_FOUND', 'Record unavailable'), 'class-unavailable', true],
    [reject(404, 'NOT_FOUND', 'No current academic session'), 'session-unavailable', true],
    [reject(409, 'CONFLICT', 'Academic session changed'), 'session-unavailable', true],
    [reject(409, 'CONFLICT', 'Use a fresh demo email'), 'email-unavailable', true],
    [reject(409, 'CONFLICT', 'Submission details do not match'), 'conflict'],
    [reject(409, 'CONFLICT'), 'uncertain'],
    [reject(429, 'LIMIT'), 'rate-limit'],
    [reject(500, 'INTERNAL', statusToken), 'uncertain'],
    [new Error(statusToken), 'uncertain'],
    [success({ applicationId: 'invalid' }, 201), 'uncertain'],
    [success({ applicationId: reference, statusToken }, 201), 'uncertain'],
    [new Response('not json', { status: 201 }), 'uncertain'],
  ]) {
    const { calls, options } = stub(response)
    assert.deepEqual(await submitApplication(body, pair, options), definitive ? { kind, definitive } : { kind })
    assert.equal(calls.length, 1)
  }
})

test('recovery is a credentialed no-store GET and denied or malformed responses reveal no information', async () => {
  const { calls, options } = stub(success({ applicationId: reference }))
  assert.deepEqual(await recoverApplication(pair, options), received)
  const [[url, init]] = calls
  assert.equal(url, 'https://api.example.test/api/v1/public/applications/recovery')
  assert.equal(init.method, 'GET')
  assert.equal(init.body, undefined)
  assert.deepEqual(init.headers, { Accept: 'application/json', 'Idempotency-Key': submissionKey, 'X-Status-Token': statusToken })
  assert.equal(init.cache, 'no-store')
  assert.equal(init.referrerPolicy, 'no-referrer')
  for (const [response, kind] of [
    [reject(403, 'FORBIDDEN', statusToken), 'denied'],
    [reject(429, 'LIMIT'), 'rate-limit'],
    [success({ applicationId: reference, email: body.email }), 'unavailable'],
    [new Error('offline'), 'unavailable'],
  ]) assert.deepEqual(await recoverApplication(pair, stub(response).options), { kind })
})

test('tracking validates IDs, tokens, all statuses and the exact limited invoice projection', async () => {
  const invoice = { _id: '3'.repeat(24), amountPaise: 225000, paid: true }
  const details = { reference, statusToken }
  for (const data of [
    { status: 'submitted', invoice: null }, { status: 'approved', invoice: { ...invoice, paid: false } },
    { status: 'approved', invoice, paymentId: '4'.repeat(24) }, { status: 'rejected', invoice: null },
    { status: 'enrolled', invoice, paymentId: '4'.repeat(24) },
  ]) {
    const { calls, options } = stub(success(data))
    assert.deepEqual(await readApplicationStatus(details, options), { kind: 'ok', data })
    const [[url, init]] = calls
    assert.equal(url, 'https://api.example.test/api/v1/public/applications/' + reference + '/status')
    assert.deepEqual(init.headers, { Accept: 'application/json', 'X-Status-Token': statusToken })
    assert.equal(init.cache, 'no-store')
    assert.equal(init.referrerPolicy, 'no-referrer')
  }
  for (const data of [
    { status: 'pending', invoice: null }, { status: 'approved', invoice: { ...invoice, providerId: 'private' } },
    { status: 'rejected', invoice: null, note: 'private' }, { status: 'enrolled', invoice: null, paymentId: reference },
    { status: 'approved', invoice: { ...invoice, paid: false }, paymentId: reference },
  ]) assert.deepEqual(await readApplicationStatus(details, stub(success(data)).options), { kind: 'unavailable' })
  for (const [response, kind] of [
    [reject(403, 'FORBIDDEN'), 'denied'], [reject(429, 'LIMIT'), 'rate-limit'], [new Error(), 'unavailable'],
  ]) assert.deepEqual(await readApplicationStatus(details, stub(response).options), { kind })
  const { options, calls } = stub(reject(403, 'FORBIDDEN'))
  assert.deepEqual(await readApplicationStatus({ ...details, reference: '../recovery' }, options), { kind: 'invalid' })
  assert.deepEqual(await readApplicationStatus({ ...details, statusToken: 'invalid' }, options), { kind: 'invalid' })
  assert.equal(calls.length, 0)
})

test('submission records both credentials before POST and synchronously blocks duplicates across mounts', async t => {
  const pending = Promise.withResolvers()
  const session = storage()
  let calls = 0
  const options = { session, submit: (sent, credentials) => {
    calls++
    assert.deepEqual(sent, body)
    const stored = session.getItem(recoveryKey)
    assert.deepEqual(JSON.parse(stored), credentials)
    assert.deepEqual(Object.keys(JSON.parse(stored)).sort(), ['createdAt', 'statusToken', 'submissionKey'])
    assert.equal(session.getItem(recoveryGuardKey), 'unresolved')
    assert.ok(!stored.includes(body.email))
    return pending.promise
  } }
  const { app, current } = setup(t, options)
  const first = app.start(body)
  app.start(body)
  const other = setup(t, options)
  other.app.start(body)
  assert.equal(other.current().kind, 'uncertain')
  assert.equal(calls, 1)
  pending.resolve(received)
  await first
  assert.deepEqual(current(), { kind: 'confirmed', applicationId: reference, statusToken })
  app.start(body)
  assert.equal(calls, 1)
  app.saved()
  assert.equal(session.getItem(recoveryKey), null)
  assert.equal(current().kind, 'saved')
  app.startAnother()
  assert.equal(current().kind, 'idle')
})

test('same-tab reload ignores old responses and recovers without any POST or replacement credentials', async t => {
  const hung = Promise.withResolvers()
  const first = setup(t, { submit: () => hung.promise })
  const dispatch = first.app.start(body)
  first.app.stop()
  let recoveryCalls = 0
  const second = setup(t, { session: first.session,
    submit: () => assert.fail('POST replayed'), createCredentials: () => assert.fail('Credentials replaced'),
    recover: async credentials => {
      recoveryCalls++
      assert.deepEqual({ submissionKey: credentials.submissionKey, statusToken: credentials.statusToken }, pair)
      return recoveryCalls === 1 ? { kind: 'denied' } : received
    },
  })
  assert.equal(second.current().kind, 'uncertain')
  await second.app.check()
  assert.deepEqual(second.current(), { kind: 'uncertain', feedback: 'denied', canRetry: false })
  second.app.retry()
  second.app.start(body)
  hung.resolve({ kind: 'invalid' })
  await dispatch
  assert.ok(first.session.getItem(recoveryKey))
  await second.app.check()
  assert.deepEqual(second.current(), { kind: 'confirmed', applicationId: reference, statusToken })
})

test('explicit retry is enabled by read-only recovery and uses the original in-memory payload and credentials', async t => {
  const sent = []
  const { app, current } = setup(t, {
    submit: async (...args) => { sent.push(args); return sent.length === 1 ? { kind: 'uncertain' } : { kind: 'rate-limit' } },
    recover: async () => ({ kind: 'denied' }),
  })
  await app.start(body)
  app.retry()
  assert.equal(sent.length, 1)
  await app.check()
  assert.equal(current().canRetry, true)
  await app.retry()
  assert.equal(sent.length, 2)
  assert.deepEqual(sent[1], sent[0])
  assert.deepEqual(current(), { kind: 'uncertain', feedback: 'rate-limit' })
})

test('definitive first rejection clears its attempt, while a verified conflict preserves it', async t => {
  const first = setup(t, { submit: async () => ({ kind: 'invalid', definitive: true }) })
  await first.app.start(body)
  assert.equal(first.session.getItem(recoveryKey), null)
  assert.equal(first.session.getItem(recoveryGuardKey), null)
  assert.deepEqual(first.current(), { kind: 'idle', feedback: 'invalid' })
  const second = setup(t, { submit: async () => ({ kind: 'conflict' }) })
  await second.app.start(body)
  assert.ok(second.session.getItem(recoveryKey))
  assert.deepEqual(second.current(), { kind: 'uncertain', feedback: 'conflict' })
})

test('ambiguous HTTP, network, malformed success, and rate limits preserve the original recovery pair', async t => {
  for (const [response, feedback] of [
    [Response.json({ success: false, code: 'INVALID' }, { status: 400 }), 'uncertain'],
    [reject(409, 'CONFLICT'), 'uncertain'],
    [reject(502, 'INTERNAL'), 'uncertain'],
    [new Error('connection interrupted after dispatch'), 'uncertain'],
    [success({ applicationId: 'invalid' }, 201), 'uncertain'],
    [reject(429, 'LIMIT'), 'rate-limit'],
    [new Response('Too many requests', { status: 429 }), 'uncertain'],
  ]) {
    const { calls, options } = stub(response)
    let recoveries = 0
    const first = setup(t, {
      submit: (payload, credentials) => submitApplication(payload, credentials, options),
      recover: async () => { recoveries++; return { kind: 'denied' } },
    })
    await first.app.start(body)
    assert.deepEqual(first.current(), { kind: 'uncertain', feedback })
    const record = first.session.getItem(recoveryKey)
    assert.deepEqual(JSON.parse(record), { ...pair, createdAt: JSON.parse(record).createdAt })
    assert.equal(first.session.getItem(recoveryGuardKey), 'unresolved')
    await first.app.retry()
    first.app.start(body)
    assert.equal(calls.length, 1)
    assert.equal(recoveries, 0)
    first.app.stop()
    const reloaded = setup(t, { session: first.session, recover: async () => ({ kind: 'denied' }),
      submit: () => { calls.push('unexpected POST') } })
    await reloaded.app.check()
    assert.deepEqual(reloaded.current(), { kind: 'uncertain', feedback: 'denied', canRetry: false })
    reloaded.app.start(body)
    await reloaded.app.retry()
    assert.equal(calls.length, 1)
    assert.equal(first.session.getItem(recoveryKey), record)
  }
})

test('timeout after dispatch and generic unavailable leave an unresolved attempt', async t => {
  let dispatches = 0
  const timed = setup(t, {
    submit: (payload, credentials) => submitApplication(payload, credentials, {
      baseUrl: 'https://api.example.test', timeout: 5,
      fetcher: (_url, { signal }) => new Promise((resolve, reject) => {
        dispatches++
        const timer = setTimeout(() => reject(new Error('Abort was not delivered')), 200)
        signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason) }, { once: true })
      }),
    }),
  })
  await timed.app.start(body)
  assert.equal(dispatches, 1)
  assert.deepEqual(timed.current(), { kind: 'uncertain', feedback: 'uncertain' })
  assert.ok(timed.session.getItem(recoveryKey))
  const unavailable = setup(t, { submit: async () => ({ kind: 'unavailable' }) })
  await unavailable.app.start(body)
  assert.deepEqual(unavailable.current(), { kind: 'uncertain', feedback: 'unavailable' })
  assert.ok(unavailable.session.getItem(recoveryKey))
})

test('missing API configuration is a definitive pre-dispatch failure', async t => {
  const { calls, options } = stub(success({ applicationId: reference }, 201))
  options.baseUrl = ''
  const first = setup(t, { submit: (payload, credentials) => submitApplication(payload, credentials, options) })
  await first.app.start(body)
  assert.equal(calls.length, 0)
  assert.deepEqual(first.current(), { kind: 'idle', feedback: 'unavailable' })
  assert.equal(first.session.getItem(recoveryKey), null)
  assert.equal(first.session.getItem(recoveryGuardKey), null)
})

test('partial storage writes never dispatch before both records are verified', async t => {
  for (const fault of ['credentials write refused', 'guard lost during credentials write']) {
    const session = storage()
    let dispatches = 0
    const first = setup(t, { session: { ...session, setItem(key, value) {
      if (key === recoveryKey && fault === 'credentials write refused') throw new Error('quota')
      session.setItem(key, value)
      if (key === recoveryKey) session.removeItem(recoveryGuardKey)
    } }, submit: () => { dispatches++ } })
    first.app.start(body)
    assert.equal(first.current().kind, 'storage-error')
    assert.equal(dispatches, 0)
    const reloaded = setup(t, { session, submit: () => { dispatches++ } })
    assert.equal(session.getItem(recoveryGuardKey), 'unresolved')
    assert.equal(reloaded.current().kind, fault === 'credentials write refused' ? 'expired' : 'uncertain')
    reloaded.app.start(body)
    assert.equal(dispatches, 0)
  }
})

test('failed guard deletion cannot silently unlock a fresh key after partial cleanup', async t => {
  const session = storage()
  let dispatches = 0
  const first = setup(t, { session: { ...session, removeItem(key) {
    if (key === recoveryGuardKey) throw new Error('guard deletion refused')
    session.removeItem(key)
  } }, submit: async () => { dispatches++; return { kind: 'invalid', definitive: true } } })
  await first.app.start(body)
  assert.equal(first.current().kind, 'storage-error')
  assert.equal(session.getItem(recoveryKey), null)
  assert.equal(session.getItem(recoveryGuardKey), 'unresolved')
  const reloaded = setup(t, { session, submit: () => { dispatches++ } })
  assert.equal(reloaded.current().kind, 'expired')
  reloaded.app.start(body)
  assert.equal(dispatches, 1)
})

test('expiry with a missing guard must restore the guard before deleting the last recovery record', async t => {
  const session = storage()
  let now = 10
  const first = setup(t, { session, now: () => now, submit: async () => ({ kind: 'uncertain' }) })
  await first.app.start(body)
  session.removeItem(recoveryGuardKey)
  now += recoveryLifetime
  first.app.expire()
  assert.equal(session.getItem(recoveryKey), null)
  assert.equal(session.getItem(recoveryGuardKey), 'unresolved')
  assert.equal(setup(t, { session }).current().kind, 'expired')
})

test('storage failure prevents dispatch and expiry removes raw credentials while preserving the unresolved marker', async t => {
  const session = storage()
  const blocked = setup(t, { session: { ...session, setItem() { throw new Error('blocked') } },
    submit: () => assert.fail('POST dispatched without storage') })
  blocked.app.start(body)
  assert.equal(blocked.current().kind, 'storage-error')
  let now = 10
  const first = setup(t, { now: () => now, submit: async () => ({ kind: 'uncertain' }) })
  await first.app.start(body)
  first.app.stop()
  now += recoveryLifetime
  const expired = setup(t, { now: () => now, session: first.session,
    submit: () => assert.fail('Expired attempt replayed'), recover: () => assert.fail('Expired credentials reused') })
  assert.equal(expired.current().kind, 'expired')
  assert.equal(first.session.getItem(recoveryKey), null)
  assert.equal(first.session.getItem(recoveryGuardKey), 'unresolved')
  expired.app.start(body)
  await expired.app.check()
})

test('expiry during an in-flight POST retires the credentials and ignores a late result', async t => {
  let now = 10
  const pending = Promise.withResolvers()
  const attempt = setup(t, { now: () => now, submit: () => pending.promise })
  const dispatched = attempt.app.start(body)
  now += recoveryLifetime
  attempt.app.expire()
  pending.resolve(received)
  await dispatched
  assert.equal(attempt.current().kind, 'expired')
  assert.equal(attempt.session.getItem(recoveryKey), null)
  assert.equal(attempt.session.getItem(recoveryGuardKey), 'unresolved')
})
