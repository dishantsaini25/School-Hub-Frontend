import assert from 'node:assert/strict'
import test from 'node:test'
import { AxiosError } from 'axios'
import { createPortalStore } from '../../app/store.js'
import { createAuthService } from '../auth/authService.js'
import { parseTeacherProfile } from './profile-api.js'

const teacher = { _id: 'first', name: 'Teacher One', role: 'teacher', email: 'first@school.test',
  code: 'T-01', phone: '0123456789', unexpected: 'hidden' }
const next = { _id: 'second', name: 'Teacher Two', role: 'teacher', email: 'second@school.test' }
const credentials = { email: teacher.email, password: 'synthetic' }

function setup() {
  const store = createPortalStore()
  let displaced
  let restoreSuppressed = false
  let current = teacher
  let read
  let refreshes = 0
  const coordinator = {
    onDisplaced(callback) { displaced = callback },
    coordinate: (work) => work(),
    acquire: async () => 'test-epoch',
    currentEpoch: () => 'test-epoch',
    assertOwner() {},
    mutate: (_epoch, _kind, work) => work(),
    allowRestore() { restoreSuppressed = false },
    suppressRestore() { restoreSuppressed = true },
    restoreSuppressed: () => restoreSuppressed,
    release() {},
  }
  const service = createAuthService({
    store, coordinator, getBaseUrl: () => 'http://localhost:5000/api/v1',
    async adapter(config) {
      const path = new URL(config.url).pathname
      if (path.endsWith('/me') && read) return read(config)
      if (path.endsWith('/refresh')) refreshes++
      const data = path.endsWith('/logout') ? null : path.endsWith('/me') ? current
        : { user: current, accessToken: 'bearer-' + current._id + '-' + refreshes }
      return ok(config, data)
    },
  })
  return { service, store, refreshes: () => refreshes, replace: () => { current = next; displaced() },
    setRead: (handler) => { read = handler }, suppressed: () => restoreSuppressed }
}

const ok = (config, data) => ({ status: 200, data: { success: true, data }, config })
const fail = (config, status, code) => new AxiosError('synthetic error', 'ERR_BAD_REQUEST', config, undefined,
  { status, data: { success: false, code, message: 'synthetic' } })

test('projects only the authenticated Teacher fields and omits absent optional values', async () => {
  const h = setup()
  await h.service.login(credentials)
  const result = await h.service.readTeacherSelf(teacher._id)
  assert.deepEqual(parseTeacherProfile(result, teacher._id), {
    name: teacher.name, role: 'teacher', email: teacher.email, code: teacher.code, phone: teacher.phone,
  })
  assert.deepEqual(parseTeacherProfile(next, next._id), { name: next.name, role: 'teacher', email: next.email })
  assert.throws(() => parseTeacherProfile(teacher, next._id), { code: 'FORBIDDEN' })
  assert.throws(() => parseTeacherProfile({ ...teacher, phone: 123 }, teacher._id), { code: 'INVALID_RESPONSE' })
})

test('rejects unsigned, foreign and non-Teacher profiles and preserves retryable failures', async () => {
  const h = setup()
  await assert.rejects(h.service.readTeacherSelf(teacher._id), { code: 'UNAUTHORIZED' })
  await h.service.login(credentials)
  for (const result of [next, { ...teacher, role: 'student' }]) {
    h.setRead((config) => ok(config, result))
    await assert.rejects(h.service.readTeacherSelf(teacher._id), { code: 'FORBIDDEN' })
  }
  h.setRead((config) => { throw fail(config, 403, 'FORBIDDEN') })
  await assert.rejects(h.service.readTeacherSelf(teacher._id), { code: 'FORBIDDEN' })
  h.setRead((config) => { throw new AxiosError('synthetic network error', 'ERR_NETWORK', config) })
  await assert.rejects(h.service.readTeacherSelf(teacher._id), { code: 'NETWORK' })
  h.setRead(undefined)
  assert.deepEqual(await h.service.readTeacherSelf(teacher._id), teacher)
  assert.equal(h.refreshes(), 0)
})

test('shares the existing coordinated refresh and observes the new bearer only in memory', async () => {
  const h = setup()
  await h.service.login(credentials)
  const observed = []
  const stop = h.service.observeRealtimeCredentials((value) => observed.push(value))
  h.setRead((config) => {
    if (config.headers.get('Authorization') === 'Bearer bearer-first-0')
      throw fail(config, 401, 'UNAUTHORIZED')
    return ok(config, teacher)
  })
  const result = await Promise.all([h.service.readTeacherSelf(teacher._id), h.service.readTeacherSelf(teacher._id)])
  assert.deepEqual(result, [teacher, teacher])
  assert.equal(h.refreshes(), 1)
  assert.equal(observed[0].generation, observed.at(-1).generation)
  assert.equal(observed.at(-1).accessToken, 'bearer-first-1')
  assert.doesNotMatch(JSON.stringify(h.store.getState()), /bearer-first/)
  stop()
})

for (const transition of ['abort', 'logout', 'switch']) {
  test('suppresses obsolete Teacher data on ' + transition, async () => {
    const h = setup()
    await h.service.login(credentials)
    const started = Promise.withResolvers()
    const release = Promise.withResolvers()
    const caller = new AbortController()
    h.setRead(async (config) => {
      started.resolve(config.signal)
      await release.promise
      return ok(config, teacher)
    })
    const pending = assert.rejects(h.service.readTeacherSelf(teacher._id, caller.signal), {
      code: transition === 'abort' ? 'CANCELLED' : 'STALE_SESSION',
    })
    const transportSignal = await started.promise
    if (transition === 'abort') caller.abort()
    if (transition === 'logout') {
      await h.service.logout()
      assert.equal(h.suppressed(), true)
    }
    if (transition === 'switch') {
      h.replace()
      h.setRead(undefined)
      await h.service.takeover()
      assert.deepEqual(await h.service.readTeacherSelf(next._id), next)
    }
    assert.equal(transportSignal.aborted, true)
    release.resolve()
    await pending
  })
}
