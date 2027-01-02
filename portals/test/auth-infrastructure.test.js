import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Buffer } from 'node:buffer'
import { test } from 'node:test'
import { AxiosError } from 'axios'
import { createElement } from 'react'
import { useSelector } from 'react-redux'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformWithOxc } from 'vite'
import { createPortalStore } from '../src/app/store.js'
import { createAuthService } from '../src/features/auth/authService.js'
import { childSelected } from '../src/features/parent/childSlice.js'
import { apiBaseUrl } from '../src/shared/config/env.js'
import { sidebarChanged } from '../src/shared/state/uiSlice.js'

const base = 'http://localhost:5000/api/v1'
const credentials = { email: 'synthetic@school.test', password: 'synthetic-example-password' }
const user = { _id: 'first', name: 'First user', role: 'parent', phone: 'private', email: 'private' }

const success = (data) => ({ success: true, message: 'OK', data })
const issued = (accessToken = 'private-bearer', identity = user) => success({ user: identity, accessToken })
const rejection = (status, code, fieldErrors = {}) => ({ status, data: { success: false, code, message: credentials.password, fieldErrors } })
const denial = rejection(401, 'UNAUTHORIZED')

function deferred() {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}

function setup(handler) {
  const store = createPortalStore()
  const actions = []
  const dispatch = store.dispatch
  store.dispatch = (action) => { actions.push(action); return dispatch(action) }
  let queue = Promise.resolve()
  let suppressed = false
  let displace
  let released = false
  const mutations = []
  const coordinator = {
    onDisplaced: (fn) => { displace = fn },
    coordinate(work) {
      const task = queue.then(work)
      queue = task.catch(() => {})
      return task
    },
    acquire: async () => 'test-epoch',
    assertOwner: () => {},
    currentEpoch: () => 'test-epoch',
    mutate: async (_epoch, kind, send) => { mutations.push(kind); return send() },
    restoreSuppressed: () => suppressed,
    suppressRestore: () => { suppressed = true },
    allowRestore: () => { suppressed = false },
    release: () => { released = true },
  }
  const calls = []
  const adapter = async (config) => {
    const path = config.url.slice(base.length)
    const request = {
      path, method: config.method, signal: config.signal, body: config.data,
      bearer: config.headers.get('Authorization'), portal: config.headers.get('X-Portal'),
      credentials: config.withCredentials, redirect: config.fetchOptions.redirect,
      contentType: config.headers.getContentType(),
    }
    calls.push(request)
    const reply = await handler?.(request, calls) ?? (
      path === '/auth/me' ? success(user) :
      path === '/auth/logout' ? success(null) :
      path === '/auth/refresh' ? issued('rotated-bearer') :
      path === '/auth/login' ? issued() : success([])
    )
    if (reply === 'offline') throw new AxiosError('sensitive transport detail', 'ERR_NETWORK', config)
    if (reply.status) throw new AxiosError('raw exception', 'ERR_BAD_REQUEST', config, null, { ...reply, config })
    return { status: 200, data: reply, config }
  }
  return {
    store, actions, calls, coordinator, mutations,
    displace: () => displace(), released: () => released,
    service: createAuthService({ store, coordinator, getBaseUrl: () => apiBaseUrl(base), adapter }),
  }
}

const count = (calls, path) => calls.filter((call) => call.path === path).length

function syntheticUpload() {
  const form = new globalThis.FormData()
  form.append('file', new globalThis.Blob(['fixture image'], { type: 'image/png' }), 'fixture.png')
  return form
}

test('protected multipart keeps native FormData while JSON preserves serialization and headers', async () => {
  const { service, calls } = setup()
  await service.login(credentials)
  const form = syntheticUpload()
  await service.client.post('/admin/media', form)
  await service.client.post('/admin/example', { name: 'fixture' })
  const upload = calls.find(({ path }) => path === '/admin/media')
  assert.equal(upload.body, form)
  assert.equal(upload.contentType, false)
  assert.equal(upload.bearer, 'Bearer private-bearer')
  assert.equal(upload.credentials, 'omit')
  assert.equal(upload.redirect, 'error')
  const json = calls.find(({ path }) => path === '/admin/example')
  assert.equal(json.contentType, 'application/json')
  assert.deepEqual(JSON.parse(json.body), { name: 'fixture' })
  assert.equal(json.bearer, upload.bearer)
})

test('protected multipart respects cancellation and rejects stale session settlement', async () => {
  const started = deferred()
  const finish = deferred()
  const { service, calls, displace } = setup(async ({ path }) => {
    if (path !== '/admin/media') return
    started.resolve()
    await finish.promise
    return success(null)
  })
  await service.login(credentials)
  const caller = new AbortController()
  caller.abort()
  await assert.rejects(service.client.post('/admin/media', syntheticUpload(), { signal: caller.signal }), { code: 'CANCELLED' })
  assert.equal(count(calls, '/admin/media'), 0)
  const late = assert.rejects(service.client.post('/admin/media', syntheticUpload()), { code: 'STALE_SESSION' })
  await started.promise
  displace()
  finish.resolve()
  await late
  assert.equal(count(calls, '/admin/media'), 1)
})

test('protected multipart never retries an uncertain upload or refreshes on mutation denial', async () => {
  for (const failure of ['offline', denial]) {
    const { service, calls } = setup(({ path }) => path === '/admin/media' ? failure : undefined)
    await service.login(credentials)
    await assert.rejects(service.client.post('/admin/media', syntheticUpload()))
    assert.equal(count(calls, '/admin/media'), 1)
    assert.equal(count(calls, '/auth/refresh'), 0)
  }
})

test('a queued password change cancelled before dispatch leaves the session and marker state intact', async () => {
  const { service, store, calls, coordinator, mutations } = setup()
  await service.login(credentials)
  const finish = deferred()
  const lock = coordinator.coordinate(() => finish.promise)
  const caller = new AbortController()
  const pending = service.changePassword({
    currentPassword: credentials.password, newPassword: 'synthetic-next-password',
  }, { signal: caller.signal })
  const cancelled = assert.rejects(pending, { code: 'CANCELLED' })
  caller.abort()
  finish.resolve()
  await lock
  await cancelled
  assert.equal(count(calls, '/auth/password'), 0)
  assert.deepEqual(mutations, ['login'])
  assert.equal(store.getState().auth.status, 'authenticated')
  assert.equal(coordinator.restoreSuppressed(), false)
})

test('queued password change cannot dispatch after displacement', async () => {
  const { service, store, calls, coordinator, displace } = setup()
  await service.login(credentials)
  const finish = deferred()
  const lock = coordinator.coordinate(() => finish.promise)
  const stale = assert.rejects(service.changePassword({
    currentPassword: credentials.password, newPassword: 'synthetic-next-password',
  }), { code: 'STALE_SESSION' })
  displace()
  finish.resolve()
  await lock
  await stale
  assert.equal(count(calls, '/auth/password'), 0)
  assert.equal(store.getState().auth.status, 'displaced')
})

test('dispatched password change owns settlement, signs out and invalidates old protected reads', async () => {
  const started = deferred()
  const finish = deferred()
  const readStarted = deferred()
  const finishRead = deferred()
  const { service, store, calls, coordinator, released, actions } = setup(async ({ path }) => {
    if (path === '/pending-read') {
      readStarted.resolve()
      await finishRead.promise
    }
    if (path === '/auth/password') {
      started.resolve()
      await finish.promise
      return success(null)
    }
  })
  await service.login(credentials)
  const stale = assert.rejects(service.client.get('/pending-read'), { code: 'STALE_SESSION' })
  await readStarted.promise
  const caller = new AbortController()
  const next = 'synthetic-next-password'
  const pending = service.changePassword({
    currentPassword: credentials.password, newPassword: next, confirmation: 'not-sent',
  }, { signal: caller.signal })
  await started.promise
  caller.abort()
  let competing = false
  const nextLock = coordinator.coordinate(() => { competing = true })
  assert.equal(competing, false)
  const request = calls.find(({ path }) => path === '/auth/password')
  assert.equal(request.signal, undefined)
  assert.equal(request.credentials, 'include')
  assert.equal(request.method, 'patch')
  const body = JSON.parse(request.body)
  assert.deepEqual(Object.keys(body).sort(), ['currentPassword', 'newPassword'])
  assert.ok(body.currentPassword === credentials.password && body.newPassword === next)
  finish.resolve()
  await pending
  await nextLock
  finishRead.resolve()
  await stale
  assert.equal(store.getState().auth.status, 'unauthenticated')
  assert.equal(coordinator.restoreSuppressed(), true)
  assert.equal(released(), true)
  assert.equal(count(calls, '/auth/login'), 1)
  assert.ok(!JSON.stringify(actions).includes(next))
})

test('redacts both password fields from raw and serialized error diagnostics', async () => {
  const currentPassword = 'current-"quoted"-secret'
  const newPassword = 'next-\\-quoted-secret'
  const { service, store, actions } = setup(({ path, body }) => {
    if (!['/auth/password', '/admin/users/example/password'].includes(path)) return
    return rejection(400, 'INVALID', {
      'body.currentPassword': currentPassword,
      'body.newPassword': newPassword,
      'body.serialized': body,
    })
  })
  await service.login(credentials)
  const check = (error) => {
    assert.equal(error.definitive, true)
    assert.equal(error.fieldErrors['body.currentPassword'], '[redacted]')
    assert.equal(error.fieldErrors['body.newPassword'], '[redacted]')
    assert.match(error.fieldErrors['body.serialized'], /\[redacted\]/)
    for (const secret of [currentPassword, newPassword]) {
      assert.ok(!JSON.stringify(error).includes(secret))
      assert.ok(!error.fieldErrors['body.serialized'].includes(JSON.stringify(secret).slice(1, -1)))
    }
    assert.ok(!Object.hasOwn(error, 'config'))
    return true
  }
  const body = { currentPassword, newPassword }
  await assert.rejects(service.changePassword(body), check)
  await assert.rejects(service.client.patch('/admin/users/example/password', JSON.stringify(body)), check)
  assert.equal(store.getState().auth.status, 'authenticated')
  assert.ok(!JSON.stringify(actions).includes('quoted'))
})

test('store wiring and provider render the initial Redux state without an HTTP server', async () => {
  const file = new URL('../src/app/providers.jsx', import.meta.url)
  const { code } = await transformWithOxc(await readFile(file, 'utf8'), file.pathname)
  const linked = code.replaceAll(/from "([^"]+)"/g, (_, specifier) =>
    `from "${specifier === './store.js' ? new URL('./store.js', file).href : import.meta.resolve(specifier)}"`)
  const { default: AppProviders } = await import(`data:text/javascript;base64,${Buffer.from(linked).toString('base64')}`)
  function Status() {
    return createElement('span', null, useSelector((state) => state.auth.status))
  }
  assert.equal(renderToStaticMarkup(createElement(AppProviders, null, createElement(Status))), '<span>initializing</span>')
})

test('login checks identity via me and keeps credentials and tokens out of Redux and returned user', async () => {
  const { store, actions, calls, service } = setup()
  const projected = await service.login(credentials)
  assert.deepEqual(projected, { id: user._id, name: user.name, role: user.role })
  assert.deepEqual(store.getState().auth, { status: 'authenticated', user: projected, error: null })
  assert.deepEqual(calls.map((call) => call.path), ['/auth/login', '/auth/me'])
  assert.deepEqual(JSON.parse(calls[0].body), credentials)
  assert.equal(calls[0].credentials, 'include')
  assert.equal(calls[1].bearer, 'Bearer private-bearer')
  assert.doesNotMatch(JSON.stringify([actions, store.getState()]), /private-bearer|synthetic-example-password|@school.test|"phone"/)
})

test('invalid credentials preserve the error code and redact validation details', async () => {
  const { store, actions, calls, service } = setup(() =>
    rejection(401, 'UNAUTHORIZED', { password: 'Rejected ' + credentials.password }))
  await assert.rejects(service.login(credentials), (error) => {
    assert.equal(error.code, 'UNAUTHORIZED')
    assert.deepEqual(error.fieldErrors, { password: 'Rejected [redacted]' })
    assert.equal(error.config, undefined)
    return true
  })
  assert.equal(store.getState().auth.status, 'unauthenticated')
  assert.equal(store.getState().auth.error.actionable, true)
  assert.equal(count(calls, '/auth/refresh'), 0)
  assert.doesNotMatch(JSON.stringify(actions), /synthetic-example-password/)
})

test('protected requests attach a bearer only to safe API paths and omit cookies', async () => {
  const { calls, service } = setup()
  await service.login(credentials)
  await service.client.get('/students', { baseURL: 'https://external.test', headers: { Authorization: 'wrong' } })
  assert.equal(calls.at(-1).bearer, 'Bearer private-bearer')
  assert.equal(calls.at(-1).credentials, 'omit')
  assert.equal(calls.at(-1).redirect, 'error')
  for (const path of ['https://external.test/users', '//external.test', '/../../users', '/%2fexternal.test', '/auth/me']) {
    await assert.rejects(service.client.get(path), { code: 'UNSAFE_DESTINATION' })
  }
  assert.equal(calls.length, 3)
  for (const url of ['http://external.test/api/v1', 'https://name:secret@example.com/api/v1', 'https://example.com/other']) {
    assert.throws(() => apiBaseUrl(url), { code: 'INVALID_API_URL' })
  }
})

test('restoration sends X-Portal and cookies and initialization is StrictMode-idempotent', async () => {
  const { calls, service, store } = setup()
  const first = service.initialize()
  assert.equal(first, service.initialize())
  await first
  assert.equal(first, service.initialize())
  assert.equal(store.getState().auth.status, 'authenticated')
  assert.deepEqual(calls.map((call) => call.path), ['/auth/refresh', '/auth/me'])
  assert.equal(calls[0].body, '{}')
  assert.equal(calls[0].portal, '1')
  assert.equal(calls[0].credentials, 'include')
  assert.equal(calls[1].bearer, 'Bearer rotated-bearer')
})

test('definitive refresh rejection is unauthenticated but me network failure is unavailable', async () => {
  const rejected = setup(({ path }) => path === '/auth/refresh' ? denial : undefined)
  await rejected.service.initialize()
  assert.equal(rejected.store.getState().auth.status, 'unauthenticated')
  assert.equal(rejected.store.getState().auth.error, null)
  const unavailable = setup(({ path }) => path === '/auth/me' ? 'offline' : undefined)
  await unavailable.service.initialize()
  assert.equal(unavailable.store.getState().auth.status, 'unavailable')
  assert.equal(unavailable.store.getState().auth.error.code, 'NETWORK')
  assert.equal(unavailable.store.getState().auth.user, null)
})

test('refresh does not authenticate a user whose me identity disagrees with the issued identity', async () => {
  const { service, store } = setup(({ path }) => path === '/auth/me' ? success({ ...user, _id: 'different' }) : undefined)
  await service.initialize()
  assert.equal(store.getState().auth.status, 'displaced')
  assert.equal(store.getState().auth.user, null)
  await assert.rejects(service.client.get('/records'), { code: 'UNAUTHORIZED' })
})

test('concurrent GET and HEAD 401s share a single refresh and retry with the replacement', async () => {
  const refreshStarted = deferred()
  const refreshRelease = deferred()
  const { calls, service } = setup(async ({ path, bearer }) => {
    if (path === '/auth/refresh') {
      refreshStarted.resolve()
      await refreshRelease.promise
    }
    if (path === '/items' && bearer === 'Bearer private-bearer') return denial
  })
  await service.login(credentials)
  const requests = [service.client.get('/items'), service.client.head('/items')]
  await refreshStarted.promise
  refreshRelease.resolve()
  await Promise.all(requests)
  assert.equal(count(calls, '/auth/refresh'), 1)
  assert.equal(count(calls, '/items'), 4)
  const retried = calls.filter(({ path, bearer }) => path === '/items' && bearer === 'Bearer rotated-bearer')
  assert.deepEqual(retried.map(({ method }) => method).sort(), ['get', 'head'])
})

test('a late 401 uses the newer token revision without refreshing again', async () => {
  const late = deferred()
  const started = deferred()
  const { calls, service } = setup(async ({ path, bearer }) => {
    if (path === '/late' && bearer === 'Bearer private-bearer') {
      started.resolve()
      await late.promise
      return denial
    }
    if (path === '/early' && bearer === 'Bearer private-bearer') return denial
  })
  await service.login(credentials)
  const pending = service.client.get('/late')
  await started.promise
  await service.client.get('/early')
  late.resolve()
  await pending
  assert.equal(count(calls, '/auth/refresh'), 1)
  assert.equal(count(calls, '/late'), 2)
})

test('automatic replay stops after one retry and never replays mutations', async () => {
  const { calls, service } = setup(({ path }) => path === '/items' ? denial : undefined)
  await service.login(credentials)
  for (const method of ['post', 'patch', 'put', 'delete']) {
    await assert.rejects(service.client[method]('/items'), { code: 'UNAUTHORIZED' })
  }
  assert.equal(count(calls, '/items'), 4)
  assert.equal(count(calls, '/auth/refresh'), 0)
  await assert.rejects(service.client.get('/items'), { code: 'UNAUTHORIZED' })
  assert.equal(count(calls, '/items'), 6)
  assert.equal(count(calls, '/auth/refresh'), 1)
})

test('403, validation and network failures do not refresh', async () => {
  const { calls, service } = setup(({ path }) => ({
    '/forbidden': rejection(403, 'FORBIDDEN'),
    '/invalid': rejection(400, 'INVALID', { name: 'Required' }),
    '/offline': 'offline',
  })[path])
  await service.login(credentials)
  await assert.rejects(service.client.get('/forbidden'), { code: 'FORBIDDEN' })
  await assert.rejects(service.client.get('/invalid'), { fieldErrors: { name: 'Required' } })
  await assert.rejects(service.client.get('/offline'), { code: 'NETWORK' })
  assert.equal(count(calls, '/auth/refresh'), 0)
})

test('logout immediately clears local state and sends the captured bearer with an empty body', async () => {
  const response = deferred()
  const { store, calls, service } = setup(async ({ path }) => {
    if (path === '/auth/logout') {
      await response.promise
      return success(null)
    }
  })
  await service.login(credentials)
  store.dispatch(childSelected('child-a'))
  store.dispatch(sidebarChanged(true))
  const logout = service.logout()
  assert.equal(store.getState().auth.status, 'unauthenticated')
  assert.equal(store.getState().child.selectedId, null)
  assert.equal(store.getState().ui.sidebarOpen, false)
  await assert.rejects(service.client.get('/items'), { code: 'UNAUTHORIZED' })
  response.resolve()
  assert.deepEqual(await logout, { revoked: true })
  assert.equal(store.getState().auth.error, null)
  assert.equal(calls.at(-1).bearer, 'Bearer private-bearer')
  assert.equal(calls.at(-1).body, '{}')
  assert.equal(calls.at(-1).credentials, 'include')
  await service.initialize()
  assert.deepEqual(store.getState().auth.error, {
    code: 'RESTORE_SUPPRESSED',
    message: 'Sign in explicitly to start a new session.',
    fieldErrors: {},
    actionable: false,
  })
  assert.equal(count(calls, '/auth/refresh'), 0)
})

test('logout failure does not report revocation and suppresses restoration', async () => {
  const { calls, service, store } = setup(({ path }) => path === '/auth/logout' ? denial : undefined)
  await service.login(credentials)
  await assert.rejects(service.logout(), { code: 'UNAUTHORIZED' })
  assert.equal(store.getState().auth.error.actionable, true)
  assert.match(store.getState().auth.error.message, /server did not confirm sign-out/)
  await service.initialize()
  assert.equal(count(calls, '/auth/refresh'), 0)
  assert.equal(store.getState().auth.status, 'unauthenticated')
})

test('a rejected identity verification after refresh remains actionable', async () => {
  const { service, store, calls } = setup(({ path }) => path === '/auth/me' ? denial : undefined)
  await service.initialize()
  assert.equal(count(calls, '/auth/refresh'), 1)
  assert.equal(store.getState().auth.status, 'unauthenticated')
  assert.equal(store.getState().auth.error.code, 'UNAUTHORIZED')
  assert.equal(store.getState().auth.error.actionable, true)
})

test('old responses are rejected after identity change and caller cancellation is honored', async () => {
  const oldResponse = deferred()
  const started = deferred()
  const other = { ...user, _id: 'second', name: 'Second user' }
  let identity = user
  const { service, store, calls } = setup(async ({ path }) => {
    if (path === '/items') {
      started.resolve()
      await oldResponse.promise
    }
    if (path === '/auth/login') return issued('session-token', identity)
    if (path === '/auth/me') return success(identity)
  })
  await service.login(credentials)
  store.dispatch(childSelected('old-child'))
  const old = service.client.get('/items')
  const rejected = assert.rejects(old, { code: 'STALE_SESSION' })
  await started.promise
  identity = other
  await service.login(credentials)
  oldResponse.resolve()
  await rejected
  assert.equal(store.getState().auth.user.id, 'second')
  assert.equal(store.getState().child.selectedId, null)
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(service.client.get('/cancelled', { signal: controller.signal }), { code: 'CANCELLED' })
  assert.equal(count(calls, '/cancelled'), 0)
})

test('realtime credentials follow the existing login, REST refresh and displacement lifecycle', async () => {
  const { service, store, displace, actions, calls } = setup(({ path, bearer }) => {
    if (path === '/example' && bearer === 'Bearer private-bearer') return denial
  })
  const revisions = []
  const stop = service.observeRealtimeCredentials((snapshot) => revisions.push(snapshot))
  assert.deepEqual(revisions, [null])
  await service.login(credentials)
  const initial = revisions.at(-1)
  assert.equal(initial.actorId, user._id)
  assert.equal(initial.accessToken, 'private-bearer')
  await service.client.get('/example')
  assert.equal(count(calls, '/auth/refresh'), 1)
  assert.equal(revisions.at(-1).accessToken, 'rotated-bearer')
  assert.equal(revisions.at(-1).generation, initial.generation)
  assert.ok(revisions.at(-1).revision > initial.revision)
  assert.doesNotMatch(JSON.stringify([store.getState(), actions]), /private-bearer|rotated-bearer/)
  displace()
  assert.equal(revisions.at(-1), null)
  stop()
  const observed = revisions.length
  await service.takeover()
  assert.equal(store.getState().auth.status, 'authenticated')
  assert.equal(revisions.length, observed)
})
