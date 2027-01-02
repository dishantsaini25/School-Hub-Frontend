
import { applicationIdFormat, applicationTokenFormat } from './api.js'
import { apiBaseUrl } from './config.js'

const text = value => typeof value === 'string'
const id = value => text(value) && applicationIdFormat.test(value)
const token = value => text(value) && applicationTokenFormat.test(value)
const amount = value => Number.isSafeInteger(value) && value > 0
const orderId = value => text(value) && /^order_[a-zA-Z0-9]+$/.test(value)
const statuses = ['approved', 'enrolled']
const paymentKeys = ['razorpay_order_id', 'razorpay_payment_id', 'razorpay_signature']
const statusKeys = ['invoiceId', 'amountPaise', 'currency', 'state', 'paymentId']
const exact = (value, keys) => value !== null && typeof value === 'object' &&
  !Array.isArray(value) && Object.keys(value).length === keys.length &&
  keys.every(key => Object.hasOwn(value, key))
const formatter = new Intl.NumberFormat('en-IN')
const result = kind => ({ kind })

export function formatAdmissionPaise(paise) {
  const value = BigInt(paise)
  return '₹' + formatter.format(value / 100n) + '.' + (value % 100n).toString().padStart(2, '0')
}

export function admissionPayment(snapshot) {
  const invoice = snapshot?.invoice
  if (!statuses.includes(snapshot?.status) || !id(invoice?._id) || !amount(invoice.amountPaise)) return result('ineligible')
  if (invoice.paid === false) return { kind: 'eligible', invoice }
  if (invoice.paid === true) return { kind: 'paid', invoice, paymentId: id(snapshot.paymentId) ? snapshot.paymentId : null }
  return result('ineligible')
}

export function checkoutAvailable(adapter, baseUrl) {
  if (!apiBaseUrl(baseUrl) || typeof adapter?.available !== 'function' || typeof adapter.launch !== 'function') return false
  try { return adapter.available() === true } catch { return false }
}

function orderMatches(order, invoice) {
  return exact(order, ['paymentId', 'orderId', 'keyId', 'amount', 'currency']) &&
    id(order.paymentId) && orderId(order.orderId) &&
    text(order.keyId) && /^rzp_test_[a-zA-Z0-9]+$/.test(order.keyId) &&
    order.amount === invoice.amountPaise && order.currency === 'INR'
}

function proofMatches(proof, order) {
  return exact(proof, paymentKeys) && proof.razorpay_order_id === order.orderId &&
    text(proof.razorpay_payment_id) && /^pay_[a-zA-Z0-9]+$/.test(proof.razorpay_payment_id) &&
    text(proof.razorpay_signature) && /^[a-f0-9]{64}$/i.test(proof.razorpay_signature)
}

async function paymentRequest(path, expected, statusToken, options, body) {
  const { baseUrl, fetcher = fetch, timeout = 7000, signal } = options
  const base = apiBaseUrl(baseUrl)
  if (!base || !token(statusToken)) return result('denied')
  if (signal?.aborted) return result('aborted')
  try {
    const deadline = AbortSignal.timeout(timeout)
    const cancellation = signal ? AbortSignal.any([deadline, signal]) : deadline
    const response = await fetcher(base + '/payments/' + path, {
      method: body ? 'POST' : 'GET', signal: cancellation,
      headers: { Accept: 'application/json', 'X-Status-Token': statusToken,
        ...(body && { 'Content-Type': 'application/json' }) },
      ...(body && { body: JSON.stringify(body) }),
      cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    })
    const envelope = await response.json()
    if (signal?.aborted) return result('aborted')
    if (cancellation.aborted) return result('uncertain')
    if (([401, 403].includes(response.status) || (response.status === 404 && path.endsWith('/status'))) &&
        envelope?.success === false) return result('denied')
    if (response.status === 409 && envelope?.success === false && envelope.code === 'CONFLICT') return result('conflict')
    return response.ok && response.status === expected && envelope?.success === true && envelope.message === 'OK'
      ? { kind: 'ok', data: envelope.data } : result('uncertain')
  } catch { return result(signal?.aborted ? 'aborted' : 'uncertain') }
}

const recoveryKey = (reference, invoiceId) => 'schoolhub.applicant.checkout.' + reference + '.' + invoiceId
const recoveryStorage = options => options.storage ?? globalThis.window.sessionStorage

function readRecovery(key, invoice, options) {
  try {
    const raw = recoveryStorage(options).getItem(key)
    if (raw === null) return null
    const marker = JSON.parse(raw)
    if (exact(marker, ['version', 'amountPaise', 'paymentId']) && marker.version === 1 &&
        marker.amountPaise === invoice.amountPaise && (marker.paymentId === null || id(marker.paymentId))) return marker
  } catch { /* Missing storage and malformed markers both block checkout. */ }
  return { invalid: true }
}

function persistRecovery(key, invoice, paymentId, options) {
  try {
    recoveryStorage(options).setItem(key, JSON.stringify({ version: 1, amountPaise: invoice.amountPaise, paymentId }))
    return true
  } catch { return false }
}

// The tab keeps a synchronous in-memory lock through preflight. The durable
// marker blocks another mutation once the first write may have been sent.
export async function runApplicantCheckout({
  snapshot, credentials, confirmed, adapter, attempts, onPhase = () => {}, ...options
}) {
  const { invoice, kind } = admissionPayment(snapshot)
  const { reference, statusToken } = credentials ?? {}
  if (!id(reference) || !token(statusToken)) return result('denied')
  if (kind !== 'eligible') return result('ineligible')
  if (confirmed !== true) return result('cancelled-before-order')
  if (!checkoutAvailable(adapter, options.baseUrl)) return result('unavailable')
  if (options.signal?.aborted) return result('aborted')
  const key = recoveryKey(reference, invoice._id)
  if (attempts.has(key)) return result('already-attempted')
  const stored = readRecovery(key, invoice, options)
  if (stored) return result(stored.invalid ? 'storage-unavailable' : 'already-attempted')
  attempts.add(key)
  try {
    onPhase('checking')
    const status = await reconcileApplicantCheckout({ snapshot, credentials, ...options })
    if (options.signal?.aborted) return result('aborted')
    if (status.kind !== 'none') return status
    if (!checkoutAvailable(adapter, options.baseUrl)) return result('unavailable')
    const latest = readRecovery(key, invoice, options)
    if (latest) return result(latest.invalid ? 'storage-unavailable' : 'already-attempted')
    if (!persistRecovery(key, invoice, null, options)) return result('storage-unavailable')
    onPhase('ordering')
    const reply = await paymentRequest('orders', 201, statusToken, options,
      { invoiceId: invoice._id, checkoutIntent: 'new-only' })
    if (reply.kind !== 'ok') return reply
    const order = reply.data
    if (!orderMatches(order, invoice)) return result('uncertain')
    if (options.signal?.aborted) return result('aborted')
    if (!persistRecovery(key, invoice, order.paymentId, options)) return result('storage-unavailable')
    if (!checkoutAvailable(adapter, options.baseUrl)) return result('conflict')
    onPhase('checkout')
    let checkout
    try {
      // Adapter never receives the applicant credential pair.
      checkout = await adapter.launch(Object.freeze({ ...order }), { signal: options.signal })
    } catch { return result(options.signal?.aborted ? 'aborted' : 'failed') }
    if (options.signal?.aborted) return result('aborted')
    if (checkout?.kind === 'cancelled' || checkout?.kind === 'failed') return result(checkout.kind)
    if (checkout?.kind !== 'completed' || !proofMatches(checkout.proof, order)) return result('uncertain')
    onPhase('verifying')
    const verification = await paymentRequest('verify', 200, statusToken, options, checkout.proof)
    if (verification.kind !== 'ok') return verification
    const proof = verification.data
    if (!exact(proof, ['paymentId', 'status']) || proof.paymentId !== order.paymentId ||
        !['paid', 'pending'].includes(proof.status)) return result('uncertain')
    return proof.status === 'paid'
      ? await reconcileApplicantCheckout({ snapshot, credentials, ...options, expectedPaymentId: order.paymentId })
      : result('pending')
  } finally { attempts.delete(key) }
}

export async function reconcileApplicantCheckout({ snapshot, credentials, expectedPaymentId, ...options }) {
  const { invoice } = admissionPayment(snapshot)
  const { reference, statusToken } = credentials ?? {}
  if (!invoice) return result('ineligible')
  if (!id(reference) || !token(statusToken)) return result('denied')
  const reply = await paymentRequest('invoices/' + invoice._id + '/status', 200, statusToken, options)
  if (options.signal?.aborted) return result('aborted')
  if (reply.kind !== 'ok') return reply
  const data = reply.data
  if (!exact(data, statusKeys) || data.invoiceId !== invoice._id || !amount(data.amountPaise) ||
      data.amountPaise !== invoice.amountPaise || data.currency !== 'INR' ||
      !['none', 'creating', 'created', 'paid'].includes(data.state) ||
      (data.state === 'none' ? data.paymentId !== null : !id(data.paymentId))) return result('uncertain')
  const key = recoveryKey(reference, invoice._id)
  const marker = readRecovery(key, invoice, options)
  if ((invoice.paid && data.state !== 'paid') ||
      (data.paymentId && [expectedPaymentId, snapshot.paymentId, marker?.paymentId]
        .some(known => known && known !== data.paymentId))) return result('uncertain')
  if (data.state === 'paid') {
    if (marker && !marker.invalid) {
      try { recoveryStorage(options).removeItem(key) } catch { /* Retain the marker if removal fails. */ }
    }
    return { kind: 'paid', invoice, paymentId: data.paymentId }
  }
  if (data.state === 'none' && marker) return result(marker.invalid ? 'storage-unavailable' : 'unresolved')
  return { kind: data.state, invoice, paymentId: data.paymentId }
}

export async function readApplicantReceipt({ payment, credentials, ...options }) {
  if (payment?.kind !== 'paid' || !id(payment.paymentId) || !amount(payment.invoice?.amountPaise)) return result('unavailable')
  const { reference, statusToken } = credentials ?? {}
  if (!id(reference) || !token(statusToken)) return result('denied')
  const reply = await paymentRequest(payment.paymentId + '/receipt', 200, statusToken, options)
  if (reply.kind !== 'ok') return reply
  const receipt = reply.data
  const date = new Date(receipt?.paidAt)
  if (!exact(receipt, ['receiptNo', 'amountPaise', 'paidAt', 'currency']) ||
      receipt.receiptNo !== 'TEST-' + payment.paymentId || receipt.amountPaise !== payment.invoice.amountPaise ||
      receipt.currency !== 'INR' || !Number.isFinite(date.getTime()) || date.toISOString() !== receipt.paidAt)
    return result('uncertain')
  return { kind: 'ok', data: receipt }
}
