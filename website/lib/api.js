import { apiBaseUrl } from './config.js'
import { isoDay } from './content.js'

const id = value => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value)
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = value => typeof value === 'string' && Boolean(value.trim())
const timestamp = value => typeof value === 'string'
  && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value))
const editorial = item => record(item) && id(item._id) && item.status === 'published'
  && text(item.title) && text(item.body)
const event = item => editorial(item) && isoDay(item.date)
const notice = item => editorial(item) && timestamp(item.updatedAt)
const list = (value, validate) => Array.isArray(value) && value.every(validate)

const endpoints = {
  home: value => record(value) && list(value.heroes, editorial)
    && list(value.events, event) && list(value.notices, notice),
  events: value => list(value, event),
  notices: value => list(value, notice),
  gallery: value => list(value, editorial),
  faqs: value => list(value, editorial),
  settings: value => list(value, editorial),
}

export const cmsSlugs = Object.freeze({ about: 'about', academics: 'academics', admissions: 'admissions' })

async function request(path, { baseUrl, fetcher = fetch, timeout = 7000, body } = {}) {
  const base = apiBaseUrl(baseUrl)
  if (!base) return { kind: 'configuration' }
  const signal = AbortSignal.timeout(timeout)
  try {
    const response = await fetcher(base + '/public/' + path, {
      headers: body ? { Accept: 'application/json', 'Content-Type': 'application/json' }
        : { Accept: 'application/json' },
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal,
    })
    const data = await response.json().catch(() => null)
    if (signal.aborted) return { kind: 'timeout' }
    return { kind: 'response', status: response.status, ok: response.ok, data }
  } catch {
    return { kind: signal.aborted ? 'timeout' : 'network' }
  }
}

function success(result, status, validate) {
  const envelope = result.data
  return result.kind === 'response' && result.ok && result.status === status
    && record(envelope) && envelope.success === true && envelope.message === 'OK' && validate(envelope.data)
}

export async function readPublic(resource, options) {
  const slug = Object.hasOwn(cmsSlugs, resource) ? cmsSlugs[resource] : null
  const validate = slug ? value => editorial(value) && value.slug === slug
    : Object.hasOwn(endpoints, resource) ? endpoints[resource] : null
  if (!validate) throw new TypeError('Unknown public CMS resource')
  const response = await request(slug ? 'pages/' + slug : resource, options)
  if (success(response, 200, validate)) return { kind: 'ok', data: response.data.data }
  if (slug && response.status === 404 && response.data?.success === false
    && response.data.code === 'NOT_FOUND' && response.data.message === 'Page not found') {
    return { kind: 'missing' }
  }
  if (response.kind !== 'response') return response
  return { kind: response.ok ? 'malformed' : 'http' }
}

export async function submitEnquiry(body, options) {
  const response = await request('enquiries', { ...options, body })
  if (success(response, 201, value => record(value) && id(value.ticketId))) {
    return { kind: 'success', ticketId: response.data.data.ticketId }
  }

  const { status, data } = response
  if (status === 429 && data?.success === false && data.code === 'LIMIT') return { kind: 'rate-limit' }
  if (status === 400 && data?.success === false && data.code === 'INVALID') {
    const fields = record(data.fieldErrors) ? data.fieldErrors : {}
    return {
      kind: 'invalid',
      fields: ['name', 'email', 'message'].filter(key => typeof fields[key] === 'string'),
    }
  }
  if (response.kind === 'configuration' || (status === 403 && data?.success === false && data.code === 'FORBIDDEN')) {
    return { kind: 'unavailable' }
  }
  return { kind: 'uncertain' }
}
