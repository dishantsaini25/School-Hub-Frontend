import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAuthProxy } from '../api/auth-proxy.js'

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
