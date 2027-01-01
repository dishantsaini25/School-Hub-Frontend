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

export const cmsSlugs = Object.freeze({
  about: 'about', academics: 'academics', admissions: 'admissions',
  privacy: 'privacy', policies: 'policies', disclosures: 'disclosures',
})

async function request(path, { baseUrl, fetcher = fetch, timeout = 7000, body, headers, signal: cancellation } = {}) {
  const base = apiBaseUrl(baseUrl)
  if (!base) return { kind: 'configuration' }
  const deadline = AbortSignal.timeout(timeout)
  const signal = cancellation ? AbortSignal.any([deadline, cancellation]) : deadline
  try {
    const response = await fetcher(base + '/public/' + path, {
      headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }), ...headers },
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      ...(headers && { referrerPolicy: 'no-referrer' }),
      signal,
    })
    const data = await response.json().catch(() => null)
    if (signal.aborted) return { kind: 'timeout' }
    return { kind: 'response', status: response.status, ok: response.ok, data }
  } catch {
    return { kind: signal.aborted ? 'timeout' : 'network' }
  }
}

export const applicationIdFormat = /^[a-f0-9]{24}$/
export const applicationTokenFormat = /^[a-f0-9]{64}$/
export const applicationStatuses = Object.freeze({
  submitted: 'Submitted', approved: 'Approved', rejected: 'Rejected', enrolled: 'Enrolled',
})

const applicationId = value => typeof value === 'string' && applicationIdFormat.test(value)
const applicationToken = value => typeof value === 'string' && applicationTokenFormat.test(value)
const exactKeys = (value, keys) => record(value) && Object.keys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key))
const applicationReference = value => exactKeys(value, ['applicationId']) && applicationId(value.applicationId)
const classList = value => list(value, item => exactKeys(item, ['_id', 'name'])
  && applicationId(item._id) && text(item.name))
const admissionInvoice = value => exactKeys(value, ['_id', 'amountPaise', 'paid'])
  && applicationId(value._id) && Number.isSafeInteger(value.amountPaise)
  && value.amountPaise > 0 && typeof value.paid === 'boolean'

function applicationStatus(value) {
  if (!record(value) || !Object.hasOwn(applicationStatuses, value.status)) return false
  const hasPayment = Object.hasOwn(value, 'paymentId')
  const keys = hasPayment ? ['status', 'invoice', 'paymentId'] : ['status', 'invoice']
  return exactKeys(value, keys)
    && (value.invoice === null || (['approved', 'enrolled'].includes(value.status) && admissionInvoice(value.invoice)))
    && (!hasPayment || (value.invoice?.paid === true && applicationId(value.paymentId)))
}

const matchesError = ({ status, data }, expectedStatus, code) =>
  status === expectedStatus && data?.success === false && data.code === code
const matchesSubmissionRejection = (response, status, code, message) =>
  matchesError(response, status, code) && response.data.message === message
    && record(response.data.fieldErrors) && Object.values(response.data.fieldErrors).every(text)
const rateLimited = response => matchesError(response, 429, 'LIMIT')
const denied = response => matchesError(response, 403, 'FORBIDDEN')
const submissionHeaders = ({ submissionKey, statusToken }) => ({
  'Idempotency-Key': submissionKey, 'X-Status-Token': statusToken,
})
const validSubmission = ({ submissionKey, statusToken }) =>
  applicationToken(submissionKey) && applicationToken(statusToken) && submissionKey !== statusToken

export async function readAdmissionClasses(options) {
  const response = await request('classes', options)
  if (success(response, 200, classList)) return { kind: 'ok', data: response.data.data }
  return { kind: rateLimited(response) ? 'rate-limit' : 'unavailable' }
}

export async function submitApplication(body, credentials, options) {
  if (!validSubmission(credentials)) return { kind: 'unavailable', definitive: true }
  const response = await request('applications', { ...options, body, headers: submissionHeaders(credentials) })
  if ([200, 201].includes(response.status) && success(response, response.status, applicationReference)) {
    return { kind: 'success', ...response.data.data }
  }
  if (rateLimited(response)) return { kind: 'rate-limit' }
  if (matchesSubmissionRejection(response, 400, 'INVALID', 'INVALID')) {
    return { kind: 'invalid', definitive: true }
  }
  if (matchesSubmissionRejection(response, 404, 'NOT_FOUND', 'Record unavailable')) {
    return { kind: 'class-unavailable', definitive: true }
  }
  if (matchesSubmissionRejection(response, 404, 'NOT_FOUND', 'No current academic session')
    || matchesSubmissionRejection(response, 409, 'CONFLICT', 'Academic session changed')) {
    return { kind: 'session-unavailable', definitive: true }
  }
  if (matchesSubmissionRejection(response, 409, 'CONFLICT', 'Use a fresh demo email')) {
    return { kind: 'email-unavailable', definitive: true }
  }
  if (matchesSubmissionRejection(response, 409, 'CONFLICT', 'Submission details do not match')) {
    return { kind: 'conflict' }
  }
  if (response.kind === 'configuration') return { kind: 'unavailable', definitive: true }
  return { kind: 'uncertain' }
}

export async function recoverApplication(credentials, options) {
  if (!validSubmission(credentials)) return { kind: 'invalid' }
  const response = await request('applications/recovery', { ...options, headers: submissionHeaders(credentials) })
  if (success(response, 200, applicationReference)) return { kind: 'success', ...response.data.data }
  return { kind: denied(response) ? 'denied' : rateLimited(response) ? 'rate-limit' : 'unavailable' }
}

export async function readApplicationStatus({ reference, statusToken }, options) {
  if (!applicationId(reference) || !applicationToken(statusToken)) return { kind: 'invalid' }
  const response = await request('applications/' + reference + '/status', {
    ...options, headers: { 'X-Status-Token': statusToken },
  })
  if (success(response, 200, applicationStatus)) return { kind: 'ok', data: response.data.data }
  return { kind: denied(response) ? 'denied' : rateLimited(response) ? 'rate-limit' : 'unavailable' }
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

const enquiryHeaders = ({ key, token }) => ({ 'Idempotency-Key': key, 'X-Enquiry-Token': token })
const enquiryReceipt = value => exactKeys(value, ['ticketId']) && id(value.ticketId)

export async function submitEnquiry(body, options = {}) {
  const response = await request('enquiries', { ...options, body,
    ...(options.proof && { headers: enquiryHeaders(options.proof) }) })
  if ((response.status === 201 || (response.status === 200 && options.proof)) &&
      success(response, response.status, enquiryReceipt)) {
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
  if (matchesError(response, 409, 'CONFLICT') || matchesError(response, 404, 'NOT_FOUND')) {
    return { kind: 'uncertain', feedback: 'rejected' }
  }
  return { kind: 'uncertain' }
}

export async function recoverEnquiry(proof, options) {
  const response = await request('enquiries/recovery', { ...options, headers: enquiryHeaders(proof) })
  if (success(response, 200, enquiryReceipt)) return { kind: 'success', ticketId: response.data.data.ticketId }
  return { kind: 'uncertain' }
}
