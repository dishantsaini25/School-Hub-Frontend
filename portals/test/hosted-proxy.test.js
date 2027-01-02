import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { env } from 'node:process'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import handler, { createAuthProxy } from '../api/auth-proxy.js'

const portal = 'https://portal.example.test'
const render = 'https://render.example.test'
const secret = 's'.repeat(40)
const config = { PORTAL_ORIGIN: portal, PORTAL_AUTH_UPSTREAM: render, PORTAL_PROXY_SECRET: secret }
const { Request, Response, Headers } = globalThis
const mockCookie = 'school=' + 'a'.repeat(64) + '; Path=/api/v1/auth; HttpOnly; Secure; SameSite=Strict'

function request(path, { headers, body = '{}', method = 'POST' } = {}) {
  return new Request(portal + path, {
    method, body: method === 'GET' ? undefined : body,
    headers: { Origin: portal, 'X-Portal': '1', 'Content-Type': 'application/json',
      'x-vercel-forwarded-for': '192.0.2.5', ...headers },
  })
}

test('fixed auth routes preserve secure cookie issuance and clearing with no cache', async () => {
  const calls = []
  const handler = createAuthProxy(config, async (url, options) => {
    calls.push([url, options])
    const headers = new Headers({ 'Content-Type': 'application/json' })
    headers.append('Set-Cookie', calls.length === 1 ? mockCookie : 'school=; Path=/api/v1/auth; HttpOnly; Secure; SameSite=Strict')
    return new Response('{}', { headers })
  })
  const login = await handler(request('/api/v1/auth/login'))
  assert.equal(login.headers.get('cache-control'), 'private, no-store')
  assert.equal(login.headers.getSetCookie()[0], mockCookie)
  const logout = await handler(request('/api/auth-proxy?__operation=logout', {
    headers: { Cookie: 'theme=blue; school=' + 'a'.repeat(64), 'x-forwarded-for': '198.51.100.5' },
  }))
  assert.match(logout.headers.getSetCookie()[0], /^school=;/)
  assert.equal(calls[0][0].href, render + '/api/v1/auth/login')
  assert.equal(calls[1][0].href, render + '/api/v1/auth/logout')
  assert.equal(calls[1][1].headers.get('x-schoolhub-client-ip'), '192.0.2.5')
  assert.equal(calls[1][1].headers.get('x-forwarded-for'), null)
  assert.equal(calls[1][1].headers.get('cookie'), 'school=' + 'a'.repeat(64))
  assert.equal(calls[1][1].headers.get('x-schoolhub-proxy-secret'), secret)
})

test('rejects foreign origins, internal headers, duplicate routes and unsafe upstream cookies', async () => {
  const handler = createAuthProxy(config, async () => new Response('{}', {
    headers: { 'content-type': 'application/json', 'set-cookie': mockCookie + '; Domain=example.test' },
  }))
  assert.equal((await handler(request('/api/v1/auth/login', { headers: { Origin: 'https://other.test' } }))).status, 403)
  assert.equal((await handler(request('/api/v1/auth/login', { headers: { 'X-SchoolHub-Client-IP': '192.0.2.5' } }))).status, 403)
  assert.equal((await handler(request('/api/v1/auth/login', { headers: { 'x-vercel-forwarded-for': '192.0.2.5, 192.0.2.6' } }))).status, 403)
  assert.equal((await handler(request('/api/auth-proxy?__operation=me&__operation=login'))).status, 404)
  assert.equal((await handler(request('/api/v1/admin/users'))).status, 404)
  assert.equal((await handler(request('/api/v1/auth/login'))).status, 502)
})

async function nativeRequest({ path = '/api/v1/auth/login', input = [Buffer.from('{}')],
  headers = [], changeHeaders = () => {} } = {}) {
  const headerPairs = [
    ['host', new URL(portal).host], ['origin', portal], ['x-portal', '1'],
    ['content-type', 'application/json'], ['x-vercel-forwarded-for', '192.0.2.5'], ...headers,
  ]
  const req = Readable.from(input)
  req.url = path
  req.method = 'POST'
  req.rawHeaders = headerPairs.flat()
  req.headers = Object.fromEntries(headerPairs)
  changeHeaders(req.headers)
  const response = { headers: {}, setHeader(name, value) { this.headers[name] = value }, end(body) { this.body = body } }
  await handler(req, response)
  assert.equal(response.headers['cache-control'], 'private, no-store')
  assert.equal(response.headers['cdn-cache-control'], 'no-store')
  assert.equal(response.headers['vercel-cdn-cache-control'], 'no-store')
  return response
}

test('exported adapter rejects ambiguous singletons, oversized bytes and invalid reads before upstream', async (t) => {
  Object.assign(env, config, { VERCEL: '1', NODEJS_HELPERS: '0' })
  const fetcher = t.mock.method(globalThis, 'fetch', async () => assert.fail('Request reached upstream'))
  for (const name of ['origin', 'host', 'x-vercel-forwarded-for', 'content-type']) {
    const result = await nativeRequest({ headers: [[name.toUpperCase(), 'repeated']] })
    assert.equal(result.statusCode, 403, name)
  }
  for (const headers of [
    [['authorization', 'Bearer a'], ['Authorization', 'Bearer b']],
    [['cookie', 'theme=blue'], ['Cookie', 'theme=red']],
    [['x-schoolhub-proxy-secret', 'untrusted']],
    [['x-schoolhub-client-ip', '192.0.2.1']],
    [['authorization', 'Bearer invalid value']],
  ]) assert.equal((await nativeRequest({ headers })).statusCode, 403)
  assert.equal((await nativeRequest({ changeHeaders: (headers) => { headers.origin = [portal] } })).statusCode, 403)
  assert.equal((await nativeRequest({ headers: [['content-length', 'bad']] })).statusCode, 400)
  assert.equal((await nativeRequest({ input: [Buffer.alloc(4095, ' '), Buffer.from('{}')] })).statusCode, 413)
  assert.equal((await nativeRequest({ headers: [['content-length', '4097']] })).statusCode, 413)
  assert.equal((await nativeRequest({ input: [Buffer.from('{broken')] })).statusCode, 400)
  assert.equal((await nativeRequest({ input: [Buffer.from([0xff])] })).statusCode, 400)
  assert.equal((await nativeRequest({ input: (async function* () {
    yield Buffer.from('{')
    throw new Error('Synthetic interrupted input')
  })() })).statusCode, 400)
  env.NODEJS_HELPERS = '1'
  assert.equal((await nativeRequest()).statusCode, 503)
  env.NODEJS_HELPERS = '0'
  assert.equal(fetcher.mock.callCount(), 0)
})

test('exported adapter sends allowed raw JSON, forwards only the session cookie and denies redirects', async (t) => {
  Object.assign(env, config, { VERCEL: '1', NODEJS_HELPERS: '0' })
  const clear = 'school=; Path=/api/v1/auth; HttpOnly; Secure; SameSite=Strict; Max-Age=0'
  const fetcher = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.origin, render)
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers.get('x-forwarded-for'), null)
    assert.equal(options.headers.get('x-schoolhub-client-ip'), '192.0.2.5')
    if (url.pathname.endsWith('/refresh')) throw new TypeError('Synthetic redirect rejection')
    if (url.pathname.endsWith('/logout')) {
      assert.equal(options.headers.get('cookie'), 'school=' + 'a'.repeat(64))
      return Response.json({ success: true, data: null }, { headers: { 'Set-Cookie': clear } })
    }
    assert.equal(url.pathname, '/api/v1/auth/login')
    assert.equal(options.body, ' {}'.padEnd(4096))
    return Response.json({ success: true }, { headers: { 'Set-Cookie': mockCookie } })
  })
  const login = await nativeRequest({ input: [Buffer.from(' {}'.padEnd(4096))], headers: [['content-length', '4096']] })
  assert.equal(login.statusCode, 200)
  assert.equal(login.headers['set-cookie'], mockCookie)
  const logout = await nativeRequest({ path: '/api/auth-proxy?__operation=logout',
    headers: [['cookie', 'theme=blue; school=' + 'a'.repeat(64)], ['x-forwarded-for', '198.51.100.5']] })
  assert.equal(logout.statusCode, 200)
  assert.equal(logout.headers['set-cookie'], clear)
  const redirect = await nativeRequest({ path: '/api/v1/auth/refresh' })
  assert.equal(redirect.statusCode, 503)
  assert.equal(redirect.headers['set-cookie'], undefined)
  assert.equal(fetcher.mock.callCount(), 3)
})
