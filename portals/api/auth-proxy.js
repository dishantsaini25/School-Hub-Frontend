import { validateHeaderValue } from 'node:http'
import { isIP } from 'node:net'
import { Buffer } from 'node:buffer'
import { env } from 'node:process'
import { URL } from 'node:url'

const { Response, Headers, Request, AbortSignal } = globalThis
const maxBodyBytes = 4096
const jsonContentType = /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i

const methods = {
  login: 'POST', refresh: 'POST', logout: 'POST', me: 'GET', password: 'PATCH',
  'accept-invitation': 'POST', 'forgot-password': 'POST', 'reset-password': 'POST',
  'email-change': 'POST', 'confirm-email-change': 'POST', 'logout-all': 'POST',
}
const cookieOps = new Set(['refresh', 'logout', 'password', 'logout-all'])
const setsCookie = new Set(['login', 'refresh', 'logout', 'password', 'logout-all'])
const noStore = {
  'Cache-Control': 'private, no-store',
  'CDN-Cache-Control': 'no-store',
  'Vercel-CDN-Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
}
const errorBody = (code, message) => ({ success: false, code, message, fieldErrors: {} })
const fail = (status, code, message) => Response.json(errorBody(code, message), { status, headers: noStore })
const badBody = () => fail(400, 'INVALID', 'Expected a valid JSON body')
const largeBody = () => fail(413, 'INVALID', 'Request is too large')

function secureOrigin(value) {
  const url = new URL(value)
  if (url.origin !== value || url.protocol !== 'https:') throw new Error('Invalid origin')
  return url
}

function validCookie(value) {
  const parts = value.split(';').map((part) => part.trim().toLowerCase())
  return /^school=(?:[a-f0-9]{64})?$/.test(parts[0]) &&
    parts.includes('httponly') && parts.includes('secure') && parts.includes('samesite=strict') &&
    parts.includes('path=/api/v1/auth') && parts.filter((part) => part.startsWith('path=')).length === 1 &&
    !parts.some((part) => part.startsWith('domain='))
}

export function createAuthProxy(config, fetcher = globalThis.fetch) {
  return async function handle(req) {
    let portal
    let upstream
    try {
      portal = secureOrigin(config.PORTAL_ORIGIN)
      upstream = secureOrigin(config.PORTAL_AUTH_UPSTREAM)
      if (!/^[\x21-\x7e]{32,256}$/.test(config.PORTAL_PROXY_SECRET ?? '')) throw new Error()
    } catch {
      return fail(503, 'UNAVAILABLE', 'Authentication temporarily unavailable')
    }
    const url = new URL(req.url)
    const direct = /^\/api\/v1\/auth\/([a-z-]+)$/.exec(url.pathname)
    const rewritten = url.pathname === '/api/auth-proxy' ? url.searchParams.getAll('__operation') : []
    const operation = direct?.[1] ?? rewritten[0]
    if (!Object.hasOwn(methods, operation) || (direct ? url.search : rewritten.length !== 1 || [...url.searchParams].length !== 1))
      return fail(404, 'NOT_FOUND', 'Unknown auth route')
    if (req.method !== methods[operation]) return fail(405, 'INVALID', 'Method unavailable')
    const origin = req.headers.get('origin')
    const address = req.headers.get('x-vercel-forwarded-for')
    if (url.origin !== portal.origin || !isIP(address ?? '') ||
        (origin !== null && origin !== portal.origin) ||
        (req.method !== 'GET' && (origin !== portal.origin || req.headers.get('x-portal') !== '1')) ||
        req.headers.has('x-schoolhub-proxy-secret') || req.headers.has('x-schoolhub-client-ip'))
      return fail(403, 'FORBIDDEN', 'Request denied')
    const headers = new Headers({
      'X-SchoolHub-Proxy-Secret': config.PORTAL_PROXY_SECRET,
      'X-SchoolHub-Client-IP': address,
      Accept: 'application/json',
    })
    if (origin) headers.set('Origin', origin)
    if (req.method !== 'GET') headers.set('X-Portal', '1')
    const bearer = req.headers.get('authorization')
    if (bearer !== null) {
      if (!/^Bearer [A-Za-z0-9_.-]+$/.test(bearer) || bearer.length > 2048)
        return fail(403, 'FORBIDDEN', 'Request denied')
      headers.set('Authorization', bearer)
    }
    if (cookieOps.has(operation)) {
      const entries = (req.headers.get('cookie') ?? '').split(';').map((part) => part.trim())
        .filter((part) => part.startsWith('school='))
      if (entries.length > 1 || (entries[0] && !/^school=[a-f0-9]{64}$/.test(entries[0])))
        return fail(403, 'FORBIDDEN', 'Request denied')
      if (entries[0]) headers.set('Cookie', entries[0])
    }

    let body
    if (req.method !== 'GET') {
      if (!jsonContentType.test(req.headers.get('content-type') ?? '')) return badBody()
      const length = req.headers.get('content-length')
      if (length !== null && !/^\d+$/.test(length)) return badBody()
      if (Number(length) > maxBodyBytes) return largeBody()
      try {
        const bytes = await req.arrayBuffer()
        if (bytes.byteLength > maxBodyBytes) return largeBody()
        body = new globalThis.TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
        const value = JSON.parse(body)
        if (!value || typeof value !== 'object' || Array.isArray(value)) return badBody()
      } catch {
        return badBody()
      }
      headers.set('Content-Type', 'application/json')
    }
    try {
      const response = await fetcher(new URL('/api/v1/auth/' + operation, upstream), {
        method: req.method, body, headers, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(65_000),
      })
      const cookies = response.headers.getSetCookie()
      if (cookies.length > 1 || (cookies[0] && (!setsCookie.has(operation) || !validCookie(cookies[0]))))
        return fail(502, 'UNAVAILABLE', 'Authentication response unavailable')
      const out = new Headers(noStore)
      if (cookies[0]) out.append('Set-Cookie', cookies[0])
      if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? ''))
        return fail(502, 'UNAVAILABLE', 'Authentication response unavailable')
      out.set('Content-Type', 'application/json; charset=utf-8')
      return new Response(response.body, { status: response.status, headers: out })
    } catch {
      return fail(503, 'UNAVAILABLE', 'Authentication temporarily unavailable')
    }
  }
}

const singletonHeaders = new Set([
  'host', 'origin', 'authorization', 'cookie', 'content-type', 'content-length',
  'content-encoding', 'transfer-encoding', 'x-portal', 'x-vercel-forwarded-for',
  'x-schoolhub-proxy-secret', 'x-schoolhub-client-ip',
])

function nativeHeaders(req) {
  if (!Array.isArray(req.rawHeaders) || req.rawHeaders.length % 2) return null
  if ([...singletonHeaders].some((name) => Array.isArray(req.headers[name]))) return null
  const headers = new Headers()
  for (let index = 0; index < req.rawHeaders.length; index += 2) {
    const name = req.rawHeaders[index].toLowerCase()
    if (!singletonHeaders.has(name)) continue
    const value = req.rawHeaders[index + 1]
    if (headers.has(name) || typeof value !== 'string' || !value.trim()) return null
    validateHeaderValue(name, value)
    headers.set(name, value)
  }
  return headers
}

async function handleNative(req) {
  // Vercel's native Node handler requires disabled helpers for raw request access.
  if ((env.VERCEL === '1' && env.NODEJS_HELPERS !== '0') ||
      !Array.isArray(req.rawHeaders) || typeof req.iterator !== 'function') {
    return fail(503, 'UNAVAILABLE', 'Authentication temporarily unavailable')
  }
  const headers = nativeHeaders(req)
  const host = headers?.get('host')
  const denied = () => fail(403, 'FORBIDDEN', 'Request denied')
  if (!/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d{1,5})?$/i.test(host ?? '') ||
      !/^\/(?!\/)[^\\\s]*$/.test(req.url ?? '') ||
      (headers.has('x-portal') && headers.get('x-portal') !== '1')) return denied()
  const length = headers.get('content-length')
  const encoding = headers.get('content-encoding')
  const transfer = headers.get('transfer-encoding')
  if ((length !== null && !/^\d+$/.test(length)) ||
      (encoding !== null && encoding.toLowerCase() !== 'identity') ||
      (transfer !== null && (transfer.toLowerCase() !== 'chunked' || length !== null))) return badBody()
  if (Number(length) > maxBodyBytes) return largeBody()
  const noBody = req.method === 'GET' || req.method === 'HEAD'
  if (noBody && (Number(length) > 0 || transfer !== null)) return badBody()
  let body
  if (!noBody) {
    const chunks = []
    let size = 0
    try {
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        if (!Buffer.isBuffer(chunk)) return badBody()
        size += chunk.length
        if (size > maxBodyBytes) {
          req.resume()
          return largeBody()
        }
        chunks.push(chunk)
      }
    } catch {
      return badBody()
    }
    if (length !== null && Number(length) !== size) return badBody()
    body = Buffer.concat(chunks, size)
  }
  const request = new Request('https://' + host + req.url, { method: req.method, headers, body })
  return createAuthProxy(env)(request)
}

export default async function handler(req, res) {
  let response
  let body
  try {
    response = await handleNative(req)
  } catch {
    response = fail(400, 'INVALID', 'Invalid authentication request')
  }
  try {
    body = await response.text()
  } catch {
    response = fail(503, 'UNAVAILABLE', 'Authentication temporarily unavailable')
    body = await response.text()
  }
  res.statusCode = response.status
  response.headers.forEach((value, key) => res.setHeader(key, value))
  res.end(body)
}
