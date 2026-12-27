import { createServer } from 'node:http'
import { EventEmitter } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import { expect, test as base } from '@playwright/test'
import { createLiveNetworkGuard, liveChromiumArgs } from './helpers/portal.js'

const first = 'synthetic-session-first'
const rotated = 'synthetic-session-rotated'
const cookie = (value, age = 3600) => `school=${value}; Path=/api/v1; HttpOnly; SameSite=Strict; Max-Age=${age}`
const guardError = /^Native verification network guard failed\.$/

async function listen(handler, upgrade) {
  const server = createServer(handler)
  server.on('upgrade', (req, socket) => {
    upgrade?.(req)
    socket.destroy()
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    async close() {
      const closed = new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
      server.closeAllConnections()
      await closed
    },
  }
}

async function fixtures(use) {
  const servers = []
  const requests = []
  async function start(handler, upgrade) {
    const server = await listen(handler, upgrade)
    servers.push(server)
    return server.origin
  }
  function record(req, destination) {
    const cookies = req.headers.cookie?.split('; ') ?? []
    requests.push({
      destination, path: req.url, method: req.method, origin: req.headers.origin,
      received: cookies.includes(`school=${first}`) ? 'first' : cookies.includes(`school=${rotated}`) ? 'rotated' : 'none',
    })
  }
  function send(res, status, headers = {}, body = '') {
    res.writeHead(status, headers)
    res.end(body)
  }
  try {
    const denied = await start((req, res) => {
      record(req, 'denied')
      send(res, 200)
    }, (req) => record(req, 'denied'))
    const portal = await start((req, res) => {
      record(req, 'portal')
      if (req.url === '/redirect-denied') return send(res, 302, { Location: denied + '/redirected' })
      if (req.url === '/redirect-allowed') return send(res, 307, { Location: portal + '/redirected' })
      if (req.url === '/redirect-api-path') return send(res, 308, { Location: backend + '/outside-api' })
      if (req.url === '/not-modified') return send(res, 304)
      return send(res, 200, { 'Content-Type': 'text/html' },
        '<!doctype html><title>Synthetic portal</title><a href="/popup-link" target="_blank">Open popup</a>')
    }, (req) => record(req, 'portal'))
    // Different ports on 127.0.0.1 exercise CORS within one site. Serving
    // the same portal on localhost supplies a genuinely different site.
    const crossSite = portal.replace('127.0.0.1', 'localhost')
    const backend = await start((req, res) => {
      record(req, 'backend')
      const path = req.url
      const allowedOrigin = [portal, crossSite].includes(req.headers.origin) ? req.headers.origin : portal
      const cors = { 'Access-Control-Allow-Origin': allowedOrigin, 'Access-Control-Allow-Credentials': 'true' }
      if (req.method === 'OPTIONS') {
        return send(res, 204, {
          ...cors, 'Access-Control-Allow-Methods': 'POST',
          'Access-Control-Allow-Headers': path === '/api/v1/preflight-denied' ? 'x-other' : 'x-probe',
        })
      }
      if (path === '/api/v1/no-cors') return send(res, 200, {}, 'missing CORS')
      if (path === '/api/v1/wildcard') {
        return send(res, 200, { ...cors, 'Access-Control-Allow-Origin': '*' }, 'invalid credentialed CORS')
      }
      if (path === '/api/v1/cookie-page') return send(res, 200, { 'Content-Type': 'text/html' }, '<!doctype html><title>Cookie scope</title>')
      const headers = { ...cors, 'Content-Type': 'text/plain' }
      if (path === '/api/v1/login') headers['Set-Cookie'] = cookie(first)
      if (path === '/api/v1/refresh') headers['Set-Cookie'] = cookie(rotated)
      if (path === '/api/v1/logout') headers['Set-Cookie'] = cookie('expired', 0)
      return send(res, 200, headers, 'fixture')
    })
    await use({
      addresses: { portalOrigin: portal, apiBase: backend + '/api/v1' },
      portal, crossSite, backend, denied,
      seen(destination, path) {
        return requests.filter((entry) => entry.destination === destination && (path === undefined || entry.path === path))
      },
    })
  } finally {
    await Promise.all(servers.map((server) => server.close()))
  }
}

const test = base.extend({
  fixtures: async ({ browserName }, use) => {
    expect(browserName).toBe('chromium')
    await fixtures(use)
  },
  guard: async ({ context, fixtures }, use) => {
    const guard = await createLiveNetworkGuard(context, fixtures.addresses)
    try { await use(guard) }
    finally { await guard.close() }
  },
  page: async ({ guard }, use) => { await use(await guard.newPage()) },
})
test.use({ launchOptions: { args: liveChromiumArgs } })

function request(page, url, options = {}) {
  return page.evaluate(async ({ url, options }) => {
    try {
      const response = await globalThis.fetch(url, options)
      return { status: response.status }
    } catch {
      return { blocked: true }
    }
  }, { url, options })
}

test('allows live origin boundaries and 304 while denying direct traffic and every redirect before the next dispatch',
  async ({ page, fixtures: { portal, backend, denied, seen } }) => {
    expect((await page.goto(portal)).status()).toBe(200)
    expect(await request(page, backend + '/api/v1/ok')).toEqual({ status: 200 })
    expect(await request(page, backend + '/api/v1-other')).toEqual({ blocked: true })
    expect(await request(page, backend + '/api/v1')).toEqual({ blocked: true })
    expect(await request(page, backend.replace('127.0.0.1', 'localhost') + '/api/v1/wrong-host')).toEqual({ blocked: true })
    expect(await request(page, denied + '/direct')).toEqual({ blocked: true })
    expect(await request(page, denied + '/api/v1/wrong-port')).toEqual({ blocked: true })
    expect(await request(page, 'http://[invalid')).toEqual({ blocked: true })
    expect(await request(page, portal + '/redirect-denied')).toEqual({ blocked: true })
    expect(await request(page, portal + '/redirect-allowed')).toEqual({ blocked: true })
    expect(await request(page, portal + '/redirect-api-path')).toEqual({ blocked: true })
    expect(await request(page, portal + '/not-modified', { cache: 'no-store' })).toEqual({ status: 304 })
    expect(seen('backend').map(({ path }) => path)).toEqual(['/api/v1/ok'])
    expect(seen('denied')).toHaveLength(0)
    for (const path of ['/redirect-denied', '/redirect-allowed', '/redirect-api-path', '/not-modified']) {
      expect(seen('portal', path)).toHaveLength(1)
    }
    expect(seen('portal', '/redirected')).toHaveLength(0)
  })

test('preserves Chromium CORS checks for credentialed responses and both preflight outcomes',
  async ({ page, fixtures: { portal, backend, seen } }) => {
    await page.goto(portal)
    const credentialed = { credentials: 'include' }
    const preflight = { ...credentialed, method: 'POST', headers: { 'X-Probe': 'synthetic' } }
    expect(await request(page, backend + '/api/v1/ok', credentialed)).toEqual({ status: 200 })
    expect(await request(page, backend + '/api/v1/preflight-ok', preflight)).toEqual({ status: 200 })
    expect(await request(page, backend + '/api/v1/preflight-denied', preflight)).toEqual({ blocked: true })
    expect(await request(page, backend + '/api/v1/no-cors', credentialed)).toEqual({ blocked: true })
    expect(await request(page, backend + '/api/v1/wildcard', credentialed)).toEqual({ blocked: true })
    expect(seen('backend', '/api/v1/preflight-ok').map(({ method }) => method)).toEqual(['OPTIONS', 'POST'])
    expect(seen('backend', '/api/v1/preflight-denied').map(({ method }) => method)).toEqual(['OPTIONS'])
    for (const path of ['/api/v1/ok', '/api/v1/no-cors', '/api/v1/wildcard']) {
      expect(seen('backend', path).map(({ origin }) => origin)).toEqual([portal])
    }
  })

async function nativeCookie(context, backend) {
  const entry = (await context.cookies(backend + '/api/v1/refresh')).find(({ name }) => name === 'school')
  expect(Boolean(entry?.value) && entry.httpOnly && entry.sameSite === 'Strict' && entry.path === '/api/v1').toBe(true)
  return entry.value
}

test('uses native cookie acceptance, withholding, rotation and expiration across real origins and sites',
  async ({ browser, context, page, fixtures: { portal, crossSite, backend, seen } }) => {
    await page.goto(portal)
    const credentialed = { credentials: 'include', method: 'POST' }
    expect(await request(page, backend + '/api/v1/login', credentialed)).toEqual({ status: 200 })
    const original = await nativeCookie(context, backend)
    await page.goto(backend + '/api/v1/cookie-page')
    expect(await page.evaluate(() => document.cookie.includes('school='))).toBe(false)
    expect(seen('backend', '/api/v1/cookie-page').map(({ received }) => received)).toEqual(['first'])
    await page.goto(portal)

    expect(await request(page, backend + '/api/v1/with-cookie', credentialed)).toEqual({ status: 200 })
    expect(await request(page, backend + '/api/v1/omit-cookie', { credentials: 'omit' })).toEqual({ status: 200 })
    const foreignContext = await browser.newContext({ serviceWorkers: 'block' })
    const guard = await createLiveNetworkGuard(foreignContext, { portalOrigin: crossSite, apiBase: backend + '/api/v1' })
    try {
      const foreignTab = await guard.newPage()
      // Seed the second context by native first-party navigation to the API.
      expect((await foreignTab.goto(backend + '/api/v1/login')).status()).toBe(200)
      await nativeCookie(foreignContext, backend)
      expect((await foreignTab.goto(crossSite)).status()).toBe(200)
      expect(await request(foreignTab, backend + '/api/v1/cross-site', credentialed)).toEqual({ status: 200 })
      await nativeCookie(foreignContext, backend)
    } finally {
      await guard.close()
    }

    expect(await request(page, backend + '/api/v1/refresh', credentialed)).toEqual({ status: 200 })
    expect((await nativeCookie(context, backend)) !== original).toBe(true)
    expect(await request(page, backend + '/api/v1/rotated', credentialed)).toEqual({ status: 200 })
    expect(await request(page, backend + '/api/v1/logout', credentialed)).toEqual({ status: 200 })
    expect((await context.cookies(backend + '/api/v1/refresh')).some(({ name }) => name === 'school')).toBe(false)
    expect(await request(page, backend + '/api/v1/after-logout', credentialed)).toEqual({ status: 200 })
    for (const [path, expected] of [
      ['with-cookie', 'first'], ['omit-cookie', 'none'], ['cross-site', 'none'],
      ['refresh', 'first'], ['rotated', 'rotated'], ['logout', 'rotated'], ['after-logout', 'none'],
    ]) {
      expect(seen('backend', '/api/v1/' + path).map(({ received }) => received)).toEqual([expected])
    }
    expect(seen('backend', '/api/v1/cross-site').map(({ origin }) => origin)).toEqual([crossSite])
  })

test('guards the second tab before navigation and blocks popup, frame, WebSocket and worker escapes',
  async ({ context, guard, page, fixtures: { portal, crossSite, backend, denied, seen } }) => {
    await page.goto(portal)
    const second = await guard.newPage()
    expect((await second.goto(portal + '/second')).status()).toBe(200)
    await expect(second.goto(denied + '/second')).rejects.toThrow()
    expect(await page.evaluate((url) => globalThis.open(url, '_blank') === null, portal + '/popup')).toBe(true)
    await page.getByRole('link', { name: 'Open popup' }).click()
    expect(context.pages()).toHaveLength(2)
    for (const [origin, path] of [[portal, '/iframe'], [crossSite, '/cross-site-iframe']]) {
      const url = origin + path
      const iframeFailure = context.waitForEvent('requestfailed', (entry) => entry.url() === url)
      await page.evaluate((url) => {
        const frame = document.createElement('iframe')
        frame.src = url
        document.body.append(frame)
      }, url)
      await iframeFailure
      expect(seen('portal', path)).toHaveLength(0)
    }
    const workerChecks = await page.evaluate(async ({ blocked, allowed, socketUrl }) => {
      const probeSocket = (url) => new Promise((resolve) => {
        const socket = new globalThis.WebSocket(url)
        socket.onopen = () => { socket.close(); resolve(false) }
        socket.onclose = () => resolve(true)
        socket.onerror = () => resolve(true)
      })
      const source = `Promise.all([... ${JSON.stringify([blocked, allowed])}.map(url =>
        fetch(url).then(response => response.ok, () => false)),
        (${probeSocket.toString()})(${JSON.stringify(socketUrl + '-worker')})]).then(result => postMessage(result))`
      const worker = new globalThis.Worker(URL.createObjectURL(new globalThis.Blob([source], { type: 'text/javascript' })))
      const workerResults = await new Promise((resolve) => { worker.onmessage = (event) => resolve(event.data) })
      worker.terminate()
      const websocketBlocked = await probeSocket(socketUrl)
      const serviceWorkerBlocked = await globalThis.navigator.serviceWorker.register('/service-worker.js').then(
        (registration) => !registration || (!registration.active && !registration.installing && !registration.waiting),
        () => true,
      )
      return { workerResults, sharedWorkerDisabled: typeof SharedWorker === 'undefined', websocketBlocked, serviceWorkerBlocked }
    }, {
      blocked: denied + '/worker', allowed: backend + '/api/v1/worker', socketUrl: denied.replace('http:', 'ws:') + '/socket',
    })
    expect(workerChecks).toEqual({
      workerResults: [false, true, true], sharedWorkerDisabled: true, websocketBlocked: true, serviceWorkerBlocked: true,
    })
    expect(seen('denied')).toHaveLength(0)
    expect(seen('portal', '/popup')).toHaveLength(0)
    expect(seen('portal', '/popup-link')).toHaveLength(0)
    expect(seen('portal', '/service-worker.js')).toHaveLength(0)
    expect(seen('backend', '/api/v1/worker')).toHaveLength(1)
  })

test('guard initialization fails closed when Chromium cannot arm an approved page',
  async ({ browser, fixtures: { addresses, seen } }) => {
    const context = await browser.newContext({ serviceWorkers: 'block' })
    const guard = await createLiveNetworkGuard(context, addresses)
    const { newCDPSession } = context
    context.newCDPSession = async () => { throw new Error('Synthetic setup failure') }
    try {
      await expect(guard.newPage()).rejects.toThrow(guardError)
      await expect(context.newPage()).rejects.toThrow()
      expect(seen('denied')).toHaveLength(0)
    } finally {
      context.newCDPSession = newCDPSession
      await expect(guard.close()).rejects.toThrow(guardError)
    }
  })

test('an additional automation tab is guarded before its first navigation',
  async ({ browser, fixtures: { addresses, denied, seen } }) => {
    const context = await browser.newContext({ serviceWorkers: 'block' })
    const guard = await createLiveNetworkGuard(context, addresses)
    try {
      const tab = await context.newPage()
      await expect(tab.goto(denied + '/unexpected')).rejects.toThrow()
      expect(seen('denied')).toHaveLength(0)
    } finally {
      await guard.close()
    }
  })

test('unexpected CDP detachment terminates the context with a sanitized guard failure',
  async ({ browser, fixtures: { addresses, portal, denied, seen } }) => {
    const context = await browser.newContext({ serviceWorkers: 'block' })
    const guard = await createLiveNetworkGuard(context, addresses)
    const attach = context.newCDPSession.bind(context)
    let session
    context.newCDPSession = async (page) => { session = await attach(page); return session }
    try {
      const page = await guard.newPage()
      await page.goto(portal)
      const closed = context.waitForEvent('close')
      await session.detach()
      await closed
      await expect(page.goto(denied + '/after-detach')).rejects.toThrow()
      expect(seen('denied')).toHaveLength(0)
    } finally {
      await expect(guard.close()).rejects.toThrow(guardError)
    }
  })

for (const method of ['GET', 'HEAD']) {
  test('a correlated cancelled ' + method + ' read retires an obsolete continuation and keeps the actual guard active',
  async ({ browser, fixtures: { addresses, portal, backend, denied, seen } }) => {
    const context = await browser.newContext({ serviceWorkers: 'block' })
    const attach = context.newCDPSession.bind(context)
    const url = backend + '/api/v1/held-read'
    const held = Promise.withResolvers()
    const release = Promise.withResolvers()
    const command = Promise.withResolvers()
    const terminals = new Map()
    let pause
    context.newCDPSession = async (page) => {
      const session = await attach(page)
      const send = session.send.bind(session)
      session.on('Fetch.requestPaused', (event) => {
        if (event.request.url === url && event.responseStatusCode === undefined && !event.responseErrorReason) pause = event
      })
      session.on('Network.loadingFailed', (event) => terminals.set(event.requestId, event))
      // Observe on the guard's session even when testing the original implementation.
      await send('Network.enable')
      session.send = async (method, params) => {
        if (method !== 'Fetch.continueRequest' || !pause || params.requestId !== pause.requestId) return send(method, params)
        held.resolve()
        await release.promise
        try {
          await send(method, params)
          command.resolve('acknowledged')
        } catch (error) {
          command.resolve(/Invalid InterceptionId\.?$/.test(error.message) ? 'obsolete' : 'unexpected')
          throw error
        }
      }
      return session
    }
    const guard = await createLiveNetworkGuard(context, addresses)
    try {
      const page = await guard.newPage()
      await page.goto(portal)
      await page.evaluate(({ target, method }) => {
        const controller = new AbortController()
        const outcome = globalThis.fetch(target, { method, signal: controller.signal }).then(() => 'loaded', (error) => error.name)
        globalThis.cancelHeldRead = () => { controller.abort(); return outcome }
      }, { target: url, method })
      await held.promise
      expect(pause.networkId).toBeTruthy()
      expect(await page.evaluate(() => globalThis.cancelHeldRead())).toBe('AbortError')
      await expect.poll(() => terminals.get(pause.networkId)).toMatchObject({ canceled: true, errorText: 'net::ERR_ABORTED' })
      release.resolve()
      expect(await command.promise).toBe('obsolete')
      expect(seen('backend', '/api/v1/held-read')).toHaveLength(0)
      expect(await request(page, backend + '/api/v1/after-cancellation')).toEqual({ status: 200 })
      expect(await request(page, backend + '/outside-api')).toEqual({ blocked: true })
      expect(await request(page, denied + '/after-cancellation')).toEqual({ blocked: true })
      expect(seen('backend', '/outside-api')).toHaveLength(0)
      expect(seen('denied')).toHaveLength(0)
    } finally {
      release.resolve()
      // Preserve the assertion that exposes the original failure during teardown.
      await guard.close().catch(() => {})
    }
  })
}

for (const stage of ['request', 'response']) {
  test('a cancelled CORS read retires its obsolete ' + stage + '-stage preflight and keeps the actual guard active',
    async ({ browser, fixtures }) => verifyCancelledPreflight(browser, fixtures, stage))
}

async function verifyCancelledPreflight(browser, { addresses, portal, backend, denied, seen }, stage) {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  const attach = context.newCDPSession.bind(context)
  const path = '/api/v1/held-preflight'
  const url = backend + path
  const held = Promise.withResolvers()
  const release = Promise.withResolvers()
  const continuation = Promise.withResolvers()
  const starts = new Map()
  const failures = new Map()
  let pause
  let continuations = 0
  const command = stage === 'request' ? 'Fetch.continueRequest' : 'Fetch.continueResponse'
  context.newCDPSession = async (page) => {
    const session = await attach(page)
    const send = session.send.bind(session)
    session.on('Network.requestWillBeSent', (event) => starts.set(event.requestId, event))
    session.on('Network.loadingFailed', (event) => failures.set(event.requestId, event))
    session.on('Fetch.requestPaused', (event) => {
      const matchesStage = stage === 'request' ? event.responseStatusCode === undefined && !event.responseErrorReason
        : event.responseStatusCode === 204
      if (event.request.url === url && event.request.method === 'OPTIONS' && matchesStage) {
        pause = event
      }
    })
    session.send = async (method, params) => {
      if (method !== command || !pause || params.requestId !== pause.requestId) {
        return send(method, params)
      }
      continuations += 1
      held.resolve()
      await release.promise
      try {
        await send(method, params)
        continuation.resolve('acknowledged')
      } catch (error) {
        continuation.resolve(/Invalid InterceptionId\.?$/.test(error.message) ? 'obsolete' : 'unexpected')
        throw error
      }
    }
    return session
  }
  const guard = await createLiveNetworkGuard(context, addresses)
  try {
    const page = await guard.newPage()
    await page.goto(portal)
    await page.evaluate((target) => {
      const controller = new AbortController()
      const outcome = globalThis.fetch(target, { headers: { 'x-probe': '1' }, signal: controller.signal })
        .then(() => 'loaded', (error) => error.name)
      globalThis.cancelHeldRead = () => { controller.abort(); return outcome }
    }, url)
    await held.promise
    // Fetch can pause before Network publishes the corresponding start.
    await expect.poll(() => starts.get(pause.networkId)?.initiator).toMatchObject({ type: 'preflight', requestId: expect.any(String) })
    const ownerId = starts.get(pause.networkId).initiator.requestId
    expect(ownerId).not.toBe(pause.networkId)
    await expect.poll(() => starts.get(ownerId)).toMatchObject({ request: { url, method: 'GET' }, frameId: pause.frameId })
    expect(await page.evaluate(() => globalThis.cancelHeldRead())).toBe('AbortError')
    for (const id of [pause.networkId, ownerId]) {
      await expect.poll(() => failures.get(id)).toMatchObject({ canceled: true, errorText: 'net::ERR_ABORTED' })
    }
    release.resolve()
    expect(await continuation.promise).toBe('obsolete')
    expect(await request(page, backend + '/api/v1/after-preflight-cancellation')).toEqual({ status: 200 })
    expect(await request(page, denied + '/after-preflight-cancellation')).toEqual({ blocked: true })
    expect(seen('denied')).toHaveLength(0)
    expect(continuations).toBe(1)
    expect(seen('backend', path).map((entry) => entry.method)).toEqual(stage === 'request' ? [] : ['OPTIONS'])
  } finally {
    release.resolve()
    await guard.close()
  }
}

const simulatedPortal = 'http://127.0.0.1:5173'
const apiRead = 'http://127.0.0.1:5000/api/v1/read'
const obsolete = new Error('Protocol error (Fetch.continueRequest): Invalid InterceptionId.')
const obsoleteResponse = new Error('Protocol error (Fetch.continueResponse): Invalid InterceptionId.')

async function simulatedGuard({ rejectArming, rejectClose } = {}) {
  const session = new EventEmitter()
  const context = new EventEmitter()
  const commands = []
  let closed = 0
  let browserClosed = 0
  session.send = (method, args) => {
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main' } } }
    if (method === rejectArming) throw new Error('Synthetic arming error')
    if (!method.startsWith('Fetch.') || method === 'Fetch.enable') return undefined
    const outcome = Promise.withResolvers()
    commands.push({ method, args, ...outcome })
    return outcome.promise
  }
  context.pages = () => []
  context.serviceWorkers = () => []
  context.browser = () => ({
    close: async () => { browserClosed += 1 },
    newBrowserCDPSession: async () => ({ send: async () => ({ arguments: liveChromiumArgs }), detach: async () => {} }),
  })
  context.newPage = async () => {
    context.emit('page')
    return { url: () => 'about:blank', evaluate: async () => false }
  }
  context.newCDPSession = async () => session
  context.close = async () => {
    closed += 1
    if (rejectClose) throw new Error('Synthetic context closure error')
    context.emit('close')
  }
  const guard = await createLiveNetworkGuard(context, { portalOrigin: simulatedPortal, apiBase: 'http://127.0.0.1:5000/api/v1' })
  return { guard, session, context, commands, closed: () => closed, browserClosed: () => browserClosed }
}

function syntheticRead(session, { method = 'GET', url = apiRead, networkId = 'n1', requestId = 'f1', frameId = 'main' } = {}) {
  const request = { url, method }
  const event = { requestId, networkId, frameId, request }
  return {
    start(fields = {}) { session.emit('Network.requestWillBeSent', { requestId: networkId, frameId, request, ...fields }) },
    abort(id = networkId, fields = {}) {
      session.emit('Network.loadingFailed', { requestId: id, canceled: true, errorText: 'net::ERR_ABORTED', ...fields })
    },
    finish() { session.emit('Network.loadingFinished', { requestId: networkId }) },
    receive() { session.emit('Network.responseReceived', { requestId: networkId }) },
    pause(fields = {}) { session.emit('Fetch.requestPaused', { ...event, ...fields }) },
    response(fields = {}) { session.emit('Fetch.requestPaused', { ...event, responseStatusCode: 200, ...fields }) },
  }
}

for (const order of ['Network before Fetch', 'Fetch before Network', 'terminal before Fetch']) {
  test(`simulated cancellation correlation with ${order} and a pending command`, async () => {
    const { guard, session, commands, closed } = await simulatedGuard()
    try {
      await guard.newPage()
      const read = syntheticRead(session)
      const other = syntheticRead(session, { networkId: 'n2', requestId: 'f2' })
      if (order === 'Fetch before Network') read.pause()
      read.start()
      if (order === 'terminal before Fetch') read.abort()
      if (order !== 'Fetch before Network') read.pause()
      other.start()
      other.pause()
      expect(commands.map(({ method }) => method)).toEqual(['Fetch.continueRequest', 'Fetch.continueRequest'])
      if (order !== 'terminal before Fetch') read.abort()
      commands[0].reject(obsolete)
      await setImmediate()
      expect(closed()).toBe(0)
      // The second response pause may arrive before its request acknowledgment.
      other.response()
      expect(commands[2].method).toBe('Fetch.continueResponse')
      commands[2].resolve()
      commands[1].resolve()
      other.finish()
      await setImmediate()
      expect(closed()).toBe(0)
      expect(commands).toHaveLength(3)
    } finally {
      await guard.close()
    }
  })
}

const rejectionCases = [
  { name: 'missing cancellation' },
  { name: 'late cancellation', late: true },
  { name: 'cancellation for a different request', evidence: (read) => read.abort('n2') },
  { name: 'reused Network ID', evidence: (read) => { read.start(); read.abort() } },
  { name: 'redirected Network start', start: { redirectResponse: {} }, evidence: (read) => read.abort() },
  { name: 'mismatched frame', start: { frameId: 'other' }, evidence: (read) => read.abort() },
  { name: 'mismatched URL', start: { request: { url: simulatedPortal, method: 'GET' } }, evidence: (read) => read.abort() },
  { name: 'missing Network ID', pause: { networkId: undefined }, evidence: (read) => read.abort() },
  { name: 'contradictory terminals', evidence: (read) => { read.abort(); read.finish() } },
  { name: 'successful completion', evidence: (read) => read.finish() },
  { name: 'Network response received', evidence: (read) => { read.receive(); read.abort() } },
  { name: 'Fetch response paused', evidence: (read) => { read.response(); read.abort() } },
  { name: 'blocked cancellation', evidence: (read) => read.abort('n1', { blockedReason: 'inspector' }) },
  { name: 'CORS failure', evidence: (read) => read.abort('n1', { corsErrorStatus: {} }) },
  { name: 'write request', request: { method: 'POST' }, evidence: (read) => read.abort() },
  { name: 'response command', response: true, evidence: (read) => read.abort(), command: 'Fetch.continueResponse' },
  { name: 'denial command', request: { url: 'http://127.0.0.1:5174/' }, evidence: (read) => read.abort(), command: 'Fetch.failRequest' },
  { name: 'unexpected rejection', evidence: (read) => read.abort(), error: new Error('Unexpected CDP rejection') },
]

for (const scenario of rejectionCases) {
  test(`simulated rejection fails closed with ${scenario.name}`, async () => {
    const { guard, session, context, commands, closed } = await simulatedGuard()
    await guard.newPage()
    const read = syntheticRead(session, scenario.request)
    const stalePause = session.listeners('Fetch.requestPaused')[0]
    const staleFailure = session.listeners('Network.loadingFailed')[0]
    read.start(scenario.start)
    read.pause(scenario.pause)
    if (scenario.response) {
      commands[0].resolve()
      read.response()
    }
    const rejected = commands.at(-1)
    expect(rejected.method).toBe(scenario.command ?? 'Fetch.continueRequest')
    scenario.evidence?.(read)
    rejected.reject(scenario.error ?? obsolete)
    await setImmediate()
    expect(closed()).toBe(1)
    expect(session.eventNames()).toEqual([])
    expect(context.eventNames()).toEqual([])
    await expect(guard.newPage()).rejects.toThrow(guardError)
    if (scenario.late) staleFailure({ requestId: 'n1', canceled: true, errorText: 'net::ERR_ABORTED' })
    const count = commands.length
    await stalePause({ requestId: 'stale', networkId: 'stale', frameId: 'main', request: { url: apiRead, method: 'GET' } })
    expect(commands).toHaveLength(count)
    for (const command of commands) command.resolve()
    await expect(guard.close()).rejects.toThrow(guardError)
  })
}

for (const name of ['duplicate request', 'response without request', 'conflicting Network association', 'second owner for Network ID', 'response after retirement']) {
  test(`simulated ${name} fails closed without another continuation`, async () => {
    const { guard, session, commands, closed } = await simulatedGuard()
    await guard.newPage()
    const read = syntheticRead(session)
    if (name !== 'response without request') {
      read.start()
      read.pause()
    }
    if (name === 'response after retirement') {
      read.abort()
      commands[0].reject(obsolete)
      await setImmediate()
      expect(closed()).toBe(0)
    }
    const count = commands.length
    if (name === 'duplicate request') read.pause()
    if (name === 'response without request' || name === 'response after retirement') read.response()
    if (name === 'conflicting Network association') read.response({ networkId: 'n2' })
    if (name === 'second owner for Network ID') read.pause({ requestId: 'f2' })
    expect(closed()).toBe(1)
    expect(commands).toHaveLength(count)
    for (const command of commands) command.resolve()
    await expect(guard.close()).rejects.toThrow(guardError)
  })
}

const preflightRejections = [
  { name: 'missing initiator', initiator: undefined },
  { name: 'non-preflight initiator', initiator: { type: 'script', requestId: 'read' } },
  { name: 'wrong linked Network ID', initiator: { type: 'preflight', requestId: 'unrelated' } },
  { name: 'duplicate preflight', duplicate: true },
  { name: 'write owner', read: { method: 'POST' } },
  { name: 'redirected owner', readStart: { redirectResponse: {} } },
  { name: 'redirected preflight', response: { responseStatusCode: 302 }, command: 'Fetch.failRequest' },
  { name: 'denied origin', preflight: { url: 'http://127.0.0.1:5174/' }, command: 'Fetch.failRequest' },
  { name: 'denied API path', preflight: { url: 'http://127.0.0.1:5000/outside-api' }, command: 'Fetch.failRequest' },
  { name: 'denied request phase followed by an allowed response URL', deniedStart: true },
  { name: 'wrong owner frame', read: { frameId: 'other' } },
  { name: 'wrong preflight frame', response: { frameId: 'other' }, command: 'Fetch.failRequest' },
  { name: 'different owner URL', read: { url: simulatedPortal + '/other' } },
  { name: 'missing owner cancellation', omitOwnerCancellation: true },
  { name: 'missing preflight cancellation', omitPreflightCancellation: true },
  { name: 'contradictory owner completion', finishOwner: true },
  { name: 'preflight response already received', preflightReceived: true },
  { name: 'unexpected continuation error', error: new Error('Unexpected CDP rejection') },
]

for (const scenario of preflightRejections) {
  test('an obsolete preflight response fails closed with ' + scenario.name, async () => {
    const { guard, session, commands, closed } = await simulatedGuard()
    await guard.newPage()
    const read = syntheticRead(session, { networkId: 'read', requestId: 'read-fetch', ...scenario.read })
    const preflight = syntheticRead(session, { method: 'OPTIONS', ...scenario.preflight })
    const initiator = { type: 'preflight', requestId: 'read' }
    read.start(scenario.readStart)
    preflight.start({ frameId: undefined, initiator: Object.hasOwn(scenario, 'initiator') ? scenario.initiator : initiator })
    if (scenario.duplicate) {
      syntheticRead(session, { method: 'OPTIONS', networkId: 'other', requestId: 'other-fetch' }).start({ initiator })
    }
    preflight.pause(scenario.deniedStart ? { request: { method: 'OPTIONS', url: simulatedPortal + '0/' } } : {})
    commands[0].resolve()
    preflight.response({ responseStatusCode: 204, ...scenario.response })
    const rejected = commands.at(-1)
    expect(rejected.method).toBe(scenario.command ?? 'Fetch.continueResponse')
    if (!scenario.omitOwnerCancellation) read.abort()
    if (!scenario.omitPreflightCancellation) preflight.abort()
    if (scenario.finishOwner) read.finish()
    if (scenario.preflightReceived) preflight.receive()
    const commandCount = commands.length
    rejected.reject(scenario.error ?? obsoleteResponse)
    await setImmediate()
    expect(closed()).toBe(1)
    expect(commands).toHaveLength(commandCount)
    await expect(guard.close()).rejects.toThrow(guardError)
  })
}

const requestPreflightRejections = [
  ...preflightRejections.filter((scenario) => !scenario.response && !scenario.deniedStart),
  { name: 'redirected preflight pause', pause: { redirectedRequestId: 'prior-fetch' } },
  { name: 'wrong preflight frame', preflight: { frameId: 'other' }, command: 'Fetch.failRequest' },
  { name: 'late owner cancellation', omitOwnerCancellation: true, lateOwner: true },
  { name: 'response pause while continuation is pending', responseArrived: true },
  { name: 'explicit CORS failure on the owner', ownerFailure: { corsErrorStatus: {} } },
]

for (const scenario of requestPreflightRejections) {
  test('an obsolete preflight request fails closed with ' + scenario.name, async () => {
    const { guard, session, commands, closed } = await simulatedGuard()
    await guard.newPage()
    const read = syntheticRead(session, { networkId: 'read', requestId: 'read-fetch', ...scenario.read })
    const preflight = syntheticRead(session, { method: 'OPTIONS', ...scenario.preflight })
    const initiator = { type: 'preflight', requestId: 'read' }
    read.start(scenario.readStart)
    preflight.start({ frameId: undefined, initiator: Object.hasOwn(scenario, 'initiator') ? scenario.initiator : initiator })
    if (scenario.duplicate) {
      syntheticRead(session, { method: 'OPTIONS', networkId: 'other', requestId: 'other-fetch' }).start({ initiator })
    }
    preflight.pause(scenario.pause)
    const rejected = commands[0]
    expect(rejected.method).toBe(scenario.command ?? 'Fetch.continueRequest')
    if (scenario.responseArrived) preflight.response({ responseStatusCode: 204 })
    if (!scenario.omitOwnerCancellation) read.abort('read', scenario.ownerFailure)
    if (!scenario.omitPreflightCancellation) preflight.abort()
    if (scenario.finishOwner) read.finish()
    if (scenario.preflightReceived) preflight.receive()
    const commandCount = commands.length
    rejected.reject(scenario.error ?? obsolete)
    await setImmediate()
    expect(closed()).toBe(1)
    if (scenario.lateOwner) read.abort()
    expect(commands).toHaveLength(commandCount)
    for (const command of commands) command.resolve()
    await expect(guard.close()).rejects.toThrow(guardError)
  })
}

for (const stage of ['request', 'response']) {
  test('preflight ' + stage + ' retirement accepts CDP starts and cancellations in supported order', async () => {
    const { guard, session, commands, closed } = await simulatedGuard()
    await guard.newPage()
    const read = syntheticRead(session, { method: 'HEAD', networkId: 'read', requestId: 'read-fetch' })
    const preflight = syntheticRead(session, { method: 'OPTIONS' })
    try {
      preflight.pause()
      preflight.start({ frameId: undefined, initiator: { type: 'preflight', requestId: 'read' } })
      read.start()
      if (stage === 'response') preflight.response({ responseStatusCode: 204 })
      preflight.abort()
      read.abort()
      const rejected = commands.at(-1)
      expect(rejected.method).toBe(stage === 'request' ? 'Fetch.continueRequest' : 'Fetch.continueResponse')
      rejected.reject(stage === 'request' ? obsolete : obsoleteResponse)
      await setImmediate()
      expect(closed()).toBe(0)
      expect(commands).toHaveLength(stage === 'request' ? 1 : 2)
      for (const command of commands) command.resolve()
    } finally {
      await guard.close()
    }
  })
}

for (const kind of ['Network', 'Fetch']) {
  test(`simulated ${kind} lifecycle record overflow closes the context`, async () => {
    const { guard, session, commands, closed } = await simulatedGuard()
    await guard.newPage()
    for (let index = 0; index <= 16_384; index += 1) {
      if (kind === 'Network') syntheticRead(session, { networkId: `n${index}` }).start()
      else syntheticRead(session, { requestId: `f${index}` }).pause({ networkId: undefined })
    }
    expect(closed()).toBe(1)
    expect(commands).toHaveLength(kind === 'Fetch' ? 16_384 : 0)
    expect(session.eventNames()).toEqual([])
    for (const command of commands) command.resolve()
    await expect(guard.close()).rejects.toThrow(guardError)
  })
}

test('simulated Network arming and context-close failures stop before the page is usable', async () => {
  const { guard, session, closed, browserClosed } = await simulatedGuard({ rejectArming: 'Network.enable', rejectClose: true })
  await expect(guard.newPage()).rejects.toThrow(guardError)
  expect(closed()).toBe(1)
  expect(browserClosed()).toBe(1)
  expect(session.eventNames()).toEqual([])
  await expect(guard.close()).rejects.toThrow(guardError)
})
