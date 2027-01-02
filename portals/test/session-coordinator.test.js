import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { AxiosError } from 'axios'
import { createPortalStore } from '../src/app/store.js'
import { createAuthService } from '../src/features/auth/authService.js'
import { childSelected } from '../src/features/parent/childSlice.js'
import { createSessionCoordinator } from '../src/shared/api/sessionCoordinator.js'

const base = 'https://school.test/api/v1'
const credentials = { email: 'user@school.test', password: 'test-password' }
const identity = { _id: 'id-a', name: 'Synthetic Parent', role: 'parent' }
const success = (data) => ({ success: true, message: 'OK', data })
const operationKey = 'schoolhub.portal.unresolved'

function deferred() {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}

function browser({ dropMessages = false, failWrite = () => false, waitMs = 250 } = {}) {
  const records = new Map()
  const events = []
  const storageWrites = []
  const lockTable = new Map()
  const tabs = new Set()
  let counter = 0

  function pump(name, slot) {
    if (slot.owner || !slot.waiting.length) return
    const candidate = slot.waiting.shift()
    candidate.signal?.removeEventListener('abort', candidate.cancel)
    slot.owner = candidate
    Promise.resolve().then(() => candidate.callback({ name })).then(candidate.resolve, candidate.reject)
      .finally(() => {
        if (slot.owner === candidate) {
          slot.owner = undefined
          pump(name, slot)
        }
      })
  }

  function makeTab(adapter) {
    const tab = { closed: false }
    tabs.add(tab)
    const channel = {
      postMessage(message) {
        events.push({ ...message })
        if (!dropMessages) {
          for (const peer of tabs) {
            if (peer !== tab) void Promise.resolve().then(() => peer.channel.onmessage?.({ data: message }))
          }
        }
      },
    }
    tab.channel = channel
    const locks = {
      request(name, options, callback) {
        const slot = lockTable.get(name) ?? { waiting: [] }
        lockTable.set(name, slot)
        if (options.ifAvailable && slot.owner) return Promise.resolve().then(() => callback(null))
        return new Promise((resolve, reject) => {
          const candidate = { tab, callback, resolve, reject, signal: options.signal }
          candidate.cancel = () => {
            slot.waiting = slot.waiting.filter((request) => request !== candidate)
            reject(options.signal.reason)
          }
          if (options.signal?.aborted) return candidate.cancel()
          options.signal?.addEventListener('abort', candidate.cancel, { once: true })
          slot.waiting.push(candidate)
          pump(name, slot)
        })
      },
    }
    const storage = {
      getItem: (key) => records.get(key) ?? null,
      setItem(key, value) {
        if (failWrite(key)) throw new Error('test storage write failure')
        storageWrites.push([key, value])
        records.set(key, value)
      },
      removeItem: (key) => records.delete(key),
    }
    const coordinator = createSessionCoordinator({
      locks, storage, channel, waitMs, uuid: () => `test-owner-${++counter}`,
    })
    const store = createPortalStore()
    const service = createAuthService({ store, coordinator, getBaseUrl: () => base, adapter })

    return {
      service,
      store,
      async holdTransition() {
        const held = deferred()
        const release = deferred()
        const done = locks.request('schoolhub.portal.transition', {}, () => {
          held.resolve()
          return release.promise
        })
        await held.promise
        return async () => {
          release.resolve()
          await done
        }
      },
      close() {
        tab.closed = true
        tabs.delete(tab)
        // A browser may release both locks when a document goes away, even while HTTP is unresolved.
        for (const [name, slot] of lockTable) {
          if (slot.owner?.tab === tab) {
            slot.owner = undefined
            pump(name, slot)
          }
        }
      },
    }
  }
  return { makeTab, records, events, storageWrites }
}

function backend(handler) {
  let issued = 0
  let cookie
  let bearer
  const calls = []
  function reject(config, status = 401, code = 'UNAUTHORIZED') {
    throw new AxiosError('synthetic error', 'ERR_BAD_REQUEST', config, null, {
      status, data: { success: false, code, message: 'Rejected', fieldErrors: {} },
    })
  }
  const adapter = async (config) => {
    const path = config.url.slice(base.length)
    const authorization = config.headers.get('Authorization')
    calls.push(path)
    const response = await handler?.({ path, authorization, reject: (status, code) => reject(config, status, code) })
    if (response) return { status: 200, data: response, config }

    let data = null
    if (path === '/auth/login' || path === '/auth/refresh') {
      if (path === '/auth/refresh' && !cookie) reject(config)
      cookie = true
      bearer = `secret-test-token-${++issued}`
      data = { user: identity, accessToken: bearer }
    } else if (path.startsWith('/auth/') || path === '/protected') {
      if (authorization !== `Bearer ${bearer}`) reject(config)
      if (path === '/auth/me') data = identity
      if (path === '/auth/logout') {
        cookie = false
        bearer = undefined
      }
    }
    return { status: 200, data: success(data), config }
  }
  return { adapter, calls }
}

test('two-tab startup allows only one refresh and explicit takeover displaces the owner', async () => {
  const realm = browser()
  const server = backend()
  const a = realm.makeTab(server.adapter)
  const b = realm.makeTab(server.adapter)
  await a.service.login(credentials)
  a.store.dispatch(childSelected('selected'))
  await b.service.initialize()
  assert.equal(b.store.getState().auth.status, 'displaced')
  assert.equal(server.calls.filter((path) => path === '/auth/refresh').length, 0)

  await b.service.takeover()
  assert.equal(a.store.getState().auth.status, 'displaced')
  assert.equal(a.store.getState().child.selectedId, null)
  assert.equal(b.store.getState().auth.status, 'authenticated')
  await assert.rejects(a.service.client.get('/protected'), { code: 'UNAUTHORIZED' })
  await assert.rejects(a.service.login(credentials), { code: 'DISPLACED' })
  assert.equal(await a.service.initialize(), undefined)
  assert.equal(server.calls.filter((path) => path === '/auth/refresh').length, 1)

  assert.ok(realm.events.some(({ type }) => type === 'takeover'))
  assert.ok(realm.storageWrites.some(([key]) => key.endsWith('unresolved')))
  assert.doesNotMatch(JSON.stringify([realm.events, realm.storageWrites]), /secret-test-token|Synthetic Parent|test-password|user@school.test/)
})

test('normal reload recovers a released owner lock even when metadata remains and messages are dropped', async () => {
  const realm = browser({ dropMessages: true })
  const server = backend()
  const a = realm.makeTab(server.adapter)
  await a.service.login(credentials)
  assert.ok(realm.records.has('schoolhub.portal.ownership'))
  assert.equal(realm.records.has('schoolhub.portal.unresolved'), false)
  a.close()
  const reloaded = realm.makeTab(server.adapter)
  await reloaded.service.initialize()
  assert.equal(reloaded.store.getState().auth.status, 'authenticated')
  assert.deepEqual(server.calls, ['/auth/login', '/auth/me', '/auth/refresh', '/auth/me'])
})

test('simultaneous startup with a shared cookie dispatches exactly one refresh', async () => {
  const realm = browser()
  const server = backend()
  const original = realm.makeTab(server.adapter)
  await original.service.login(credentials)
  original.close()
  const a = realm.makeTab(server.adapter)
  const b = realm.makeTab(server.adapter)
  await Promise.all([a.service.initialize(), b.service.initialize()])
  assert.deepEqual([a, b].map((tab) => tab.store.getState().auth.status).sort(), [
    'authenticated', 'displaced',
  ])
  assert.equal(server.calls.filter((path) => path === '/auth/refresh').length, 1)
})

test('a definitive refresh rejection clears the mutation marker', async () => {
  const realm = browser()
  const server = backend()
  const tab = realm.makeTab(server.adapter)
  await tab.service.initialize()
  assert.equal(tab.store.getState().auth.status, 'unauthenticated')
  assert.equal(realm.records.has('schoolhub.portal.unresolved'), false)
  await tab.service.login(credentials)
  assert.equal(tab.store.getState().auth.status, 'authenticated')
})

test('concurrent takeovers serialize and the last owner is the only authenticated tab', async () => {
  const realm = browser()
  const server = backend()
  const a = realm.makeTab(server.adapter)
  const b = realm.makeTab(server.adapter)
  const c = realm.makeTab(server.adapter)
  await a.service.login(credentials)
  await Promise.all([b.service.takeover(), c.service.takeover()])
  assert.deepEqual([a, b, c].map((tab) => tab.store.getState().auth.status), [
    'displaced', 'displaced', 'authenticated',
  ])
  assert.equal(server.calls.filter((path) => path === '/auth/refresh').length, 2)
})

test('takeover times out without dispatching refresh when displacement cannot be delivered', async () => {
  const realm = browser({ dropMessages: true, waitMs: 25 })
  const server = backend()
  const a = realm.makeTab(server.adapter)
  const b = realm.makeTab(server.adapter)
  await a.service.login(credentials)
  const keepAlive = delay(50)
  await assert.rejects(b.service.takeover(), { code: 'COORDINATION_BUSY' })
  await keepAlive
  assert.deepEqual(server.calls, ['/auth/login', '/auth/me'])
  assert.equal(a.store.getState().auth.status, 'authenticated')
})

test('takeover waits for a known refresh, and displacement rejects an outstanding protected response', async () => {
  const realm = browser()
  const refreshing = deferred()
  const finish = deferred()
  const protectedStarted = deferred()
  const protectedFinish = deferred()
  let rotation = 0
  const server = backend(async ({ path, authorization, reject }) => {
    if (path === '/auth/refresh' && ++rotation === 1) {
      refreshing.resolve()
      await finish.promise
    }
    if (path === '/protected' && authorization === 'Bearer secret-test-token-1') reject()
    if (path === '/slow') {
      protectedStarted.resolve()
      await protectedFinish.promise
    }
  })
  const a = realm.makeTab(server.adapter)
  const b = realm.makeTab(server.adapter)
  await a.service.login(credentials)
  const pending = a.service.client.get('/slow')
  const stale = assert.rejects(pending, { code: 'STALE_SESSION' })
  await protectedStarted.promise
  const request = a.service.client.get('/protected')
  const settled = Promise.allSettled([request])
  await refreshing.promise
  const takeover = b.service.takeover()
  assert.equal(rotation, 1)
  finish.resolve()
  await takeover
  await settled
  protectedFinish.resolve()
  await stale
  assert.equal(rotation, 2)
  assert.equal(a.store.getState().auth.status, 'displaced')
  assert.equal(b.store.getState().auth.status, 'authenticated')
})

test('logout during refresh clears immediately and cannot restore the invalidated generation', async () => {
  const realm = browser()
  const refreshing = deferred()
  const finish = deferred()
  const server = backend(async ({ path, authorization, reject }) => {
    if (path === '/protected' && authorization === 'Bearer secret-test-token-1') reject()
    if (path === '/auth/refresh') {
      refreshing.resolve()
      await finish.promise
    }
  })
  const a = realm.makeTab(server.adapter)
  await a.service.login(credentials)
  const read = assert.rejects(a.service.client.get('/protected'), { code: 'STALE_SESSION' })
  await refreshing.promise
  const logout = assert.rejects(a.service.logout(), { code: 'UNAUTHORIZED' })
  assert.equal(a.store.getState().auth.status, 'unauthenticated')
  assert.equal(server.calls.includes('/auth/logout'), false)
  finish.resolve()
  await Promise.all([read, logout])
  a.close()
  const reloaded = realm.makeTab(server.adapter)
  await reloaded.service.initialize()
  assert.equal(reloaded.store.getState().auth.error.code, 'RESTORE_SUPPRESSED')
  assert.equal(server.calls.filter((path) => path === '/auth/refresh').length, 1)
})

test('abandoned mutation leaves a durable marker that blocks restoration, login, logout and takeover', async () => {
  const realm = browser()
  const started = deferred()
  const abandoned = deferred()
  const server = backend(async ({ path }) => {
    if (path === '/auth/login') {
      started.resolve()
      await abandoned.promise
    }
  })
  const a = realm.makeTab(server.adapter)
  // The simulated document is destroyed with this request still unresolved.
  void a.service.login(credentials)
  await started.promise
  const marker = realm.records.get('schoolhub.portal.unresolved')
  assert.deepEqual(Object.keys(JSON.parse(marker)).sort(), ['epoch', 'kind'])
  a.close()

  const reloaded = realm.makeTab(server.adapter)
  await reloaded.service.initialize()
  assert.equal(reloaded.store.getState().auth.status, 'recovery-required')
  assert.equal(reloaded.store.getState().auth.error.code, 'RECOVERY_REQUIRED')
  await assert.rejects(reloaded.service.login(credentials), { code: 'RECOVERY_REQUIRED' })
  await assert.rejects(reloaded.service.takeover(), { code: 'RECOVERY_REQUIRED' })
  await assert.rejects(reloaded.service.logout(), { code: 'RECOVERY_REQUIRED' })
  const another = realm.makeTab(server.adapter)
  await assert.rejects(another.service.takeover(), { code: 'RECOVERY_REQUIRED' })
  assert.equal(realm.records.get('schoolhub.portal.unresolved'), marker)
  assert.deepEqual(server.calls, ['/auth/login'])

  const isolated = browser()
  const isolatedBackend = backend()
  const fresh = isolated.makeTab(isolatedBackend.adapter)
  await fresh.service.login(credentials)
  assert.equal(fresh.store.getState().auth.status, 'authenticated')
  assert.equal(realm.records.get('schoolhub.portal.unresolved'), marker)
})

test('an ambiguous HTTP failure retains the marker across tabs', async () => {
  const realm = browser()
  const server = backend(({ path }) => {
    if (path === '/auth/login') throw new AxiosError('network failure', 'ERR_NETWORK')
  })
  const a = realm.makeTab(server.adapter)
  await assert.rejects(a.service.login(credentials), { code: 'RECOVERY_REQUIRED' })
  assert.equal(a.store.getState().auth.status, 'recovery-required')
  a.close()
  const b = realm.makeTab(server.adapter)
  await b.service.initialize()
  assert.equal(b.store.getState().auth.status, 'recovery-required')
  assert.deepEqual(server.calls, ['/auth/login'])
})

test('cancelling a queued login leaves the active operation marker untouched', async () => {
  const realm = browser()
  const started = deferred()
  const finish = deferred()
  const server = backend(async ({ path }) => {
    if (path === '/auth/login') {
      started.resolve()
      await finish.promise
      throw new AxiosError('unknown outcome', 'ERR_NETWORK')
    }
  })
  const a = realm.makeTab(server.adapter)
  const b = realm.makeTab(server.adapter)
  const aResult = assert.rejects(a.service.login(credentials), { code: 'RECOVERY_REQUIRED' })
  await started.promise
  const marker = realm.records.get(operationKey)
  const caller = new AbortController()
  const bResult = assert.rejects(b.service.login(credentials, { signal: caller.signal }), {
    code: 'RECOVERY_REQUIRED',
  })
  caller.abort()
  finish.resolve()
  await Promise.all([aResult, bResult])
  assert.equal(realm.records.get(operationKey), marker)
  assert.equal(realm.storageWrites.filter(([key]) => key === operationKey).length, 1)
  assert.deepEqual(server.calls, ['/auth/login'])
})

test('cancelling before login dispatch does not mark or send the operation', async () => {
  const realm = browser()
  const server = backend()
  const tab = realm.makeTab(server.adapter)
  const caller = new AbortController()
  const result = tab.service.login(credentials, { signal: caller.signal })
  caller.abort()
  await assert.rejects(result, { code: 'CANCELLED' })
  assert.equal(realm.storageWrites.some(([key]) => key === operationKey), false)
  assert.equal(tab.store.getState().auth.status, 'unauthenticated')
  assert.deepEqual(server.calls, [])
})

for (const outcome of ['success', 'rejection', 'malformed']) {
  test(`cancelled caller holds the transition through a ${outcome} login response`, async () => {
    const realm = browser({ waitMs: 25 })
    const started = deferred()
    const finish = deferred()
    const server = backend(async ({ path, reject }) => {
      if (path !== '/auth/login') return
      started.resolve()
      await finish.promise
      if (outcome === 'rejection') reject()
      if (outcome === 'malformed') return success({ user: identity })
    })
    const a = realm.makeTab(server.adapter)
    const b = realm.makeTab(server.adapter)
    const caller = new AbortController()
    const aResult = assert.rejects(a.service.login(credentials, { signal: caller.signal }), {
      code: outcome === 'malformed' ? 'RECOVERY_REQUIRED' : 'CANCELLED',
    })
    await started.promise
    const marker = realm.records.get(operationKey)
    caller.abort()
    const keepAlive = delay(60)
    await b.service.initialize()
    assert.equal(b.store.getState().auth.status, 'coordination-busy')
    assert.equal(realm.records.get(operationKey), marker)
    assert.deepEqual(server.calls, ['/auth/login'])

    finish.resolve()
    await aResult
    assert.equal(realm.records.has(operationKey), outcome === 'malformed')
    assert.equal(a.store.getState().auth.status, outcome === 'malformed' ? 'recovery-required' : 'unauthenticated')
    a.close()
    if (outcome === 'malformed') {
      await assert.rejects(b.service.retryCoordination(), { code: 'RECOVERY_REQUIRED' })
      assert.equal(b.store.getState().auth.status, 'recovery-required')
    } else {
      const retry = b.service.retryCoordination()
      assert.equal(b.service.retryCoordination(), retry)
      await assert.rejects(retry, { code: 'RESTORE_SUPPRESSED' })
      assert.equal(b.store.getState().auth.status, 'unauthenticated')
    }
    await keepAlive
    assert.deepEqual(server.calls, ['/auth/login'])
  })
}

test('retrying a contended login returns to a fresh sign-in without sending credentials', async () => {
  const realm = browser({ waitMs: 25 })
  const started = deferred()
  const finish = deferred()
  const server = backend(async ({ path }) => {
    if (path === '/auth/refresh') {
      started.resolve()
      await finish.promise
    }
  })
  const a = realm.makeTab(server.adapter)
  const b = realm.makeTab(server.adapter)
  const startup = a.service.initialize()
  await started.promise
  const keepAlive = delay(60)
  await assert.rejects(b.service.login(credentials), { code: 'COORDINATION_BUSY' })
  assert.equal(b.store.getState().auth.status, 'coordination-busy')
  finish.resolve()
  await startup
  a.close()
  await b.service.retryCoordination()
  await keepAlive
  assert.equal(b.store.getState().auth.status, 'unauthenticated')
  assert.deepEqual(server.calls, ['/auth/refresh'])
})

test('retrying a contended refresh still requires the original identity', async () => {
  const realm = browser({ waitMs: 25 })
  const otherIdentity = { ...identity, _id: 'id-b' }
  const server = backend(({ path, authorization, reject }) => {
    if (path === '/protected') reject()
    if (path === '/auth/refresh') return success({ user: otherIdentity, accessToken: 'other-bearer' })
    if (path === '/auth/me' && authorization === 'Bearer other-bearer') return success(otherIdentity)
  })
  const tab = realm.makeTab(server.adapter)
  await tab.service.login(credentials)
  const release = await realm.makeTab(server.adapter).holdTransition()
  const keepAlive = delay(60)
  await assert.rejects(tab.service.client.get('/protected'), { code: 'COORDINATION_BUSY' })
  await release()
  await assert.rejects(tab.service.retryCoordination(), { code: 'DISPLACED' })
  await keepAlive
  assert.equal(tab.store.getState().auth.user, null)
  assert.deepEqual(server.calls, ['/auth/login', '/auth/me', '/protected', '/auth/refresh', '/auth/me'])
})

test('retrying a contended logout keeps restoration suppressed and revocation unconfirmed', async () => {
  const realm = browser({ waitMs: 25 })
  const server = backend()
  const tab = realm.makeTab(server.adapter)
  await tab.service.login(credentials)
  const release = await realm.makeTab(server.adapter).holdTransition()
  const keepAlive = delay(60)
  await assert.rejects(tab.service.logout(), { code: 'COORDINATION_BUSY' })
  assert.equal(tab.store.getState().auth.status, 'coordination-busy')
  await release()
  await tab.service.retryCoordination()
  await keepAlive
  assert.equal(tab.store.getState().auth.status, 'unauthenticated')
  assert.match(tab.store.getState().auth.error.message, /did not confirm sign-out/)
  assert.equal(realm.records.get('schoolhub.portal.restore-suppressed'), '1')
  assert.deepEqual(server.calls, ['/auth/login', '/auth/me'])
})

for (const [failure, code] of [['storage', 'COORDINATION_UNAVAILABLE'], ['lock', 'COORDINATION_BUSY']]) {
  test('logout-all with a failed ' + failure + ' does not claim persistent sign-out', async () => {
    let failStorage = false
    const suppressionKey = 'schoolhub.portal.restore-suppressed'
    const realm = browser({ waitMs: 25, failWrite: (key) => failStorage && key === suppressionKey })
    const user = { ...identity, _id: '1'.repeat(24) }
    const claims = { sub: user._id, sid: '2'.repeat(24), exp: Math.floor(Date.now() / 1000) + 2 }
    const accessToken = 'test.' + globalThis.btoa(JSON.stringify(claims)) + '.test'
    const server = backend(({ path }) => {
      if (path === '/auth/login') return success({ user, accessToken })
      if (path === '/auth/me') return success(user)
      assert.fail('Logout-all must not dispatch without persistent suppression')
    })
    const tab = realm.makeTab(server.adapter)
    await tab.service.login(credentials)
    const release = failure === 'lock' ? await realm.makeTab(server.adapter).holdTransition() : undefined
    if (failure === 'storage') failStorage = true
    const keepAlive = delay(60)
    try {
      await assert.rejects(tab.service.logout(true), { code })
    } finally {
      await release?.()
    }
    await keepAlive
    const state = tab.store.getState().auth
    assert.equal(state.status, 'unavailable')
    assert.equal(state.user, null)
    assert.match(state.error.message, /could not be completed/)
    assert.equal(realm.records.has(suppressionKey), false)
    assert.equal(realm.records.has(operationKey), false)
    assert.deepEqual(server.calls, ['/auth/login', '/auth/me'])
  })
}

test('failure to persist the operation marker prevents HTTP dispatch', async () => {
  const realm = browser({ failWrite: (key) => key.endsWith('unresolved') })
  const server = backend()
  const tab = realm.makeTab(server.adapter)
  await assert.rejects(tab.service.login(credentials), { code: 'COORDINATION_UNAVAILABLE' })
  assert.equal(tab.store.getState().auth.status, 'unavailable')
  assert.deepEqual(server.calls, [])
})

test('unsupported coordination fails safely without HTTP dispatch', async () => {
  const server = backend()
  const store = createPortalStore()
  const service = createAuthService({
    store, coordinator: createSessionCoordinator(), getBaseUrl: () => base, adapter: server.adapter,
  })
  await service.initialize()
  assert.equal(store.getState().auth.status, 'unavailable')
  assert.equal(store.getState().auth.error.code, 'COORDINATION_UNAVAILABLE')
  await assert.rejects(service.login(credentials), { code: 'COORDINATION_UNAVAILABLE' })
  assert.deepEqual(server.calls, [])
})
