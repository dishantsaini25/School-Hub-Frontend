import { createServer } from 'node:http'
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
