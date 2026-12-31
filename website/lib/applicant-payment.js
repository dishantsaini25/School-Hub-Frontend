
import { applicationIdFormat, applicationTokenFormat, readApplicationStatus } from './api.js'
import { apiBaseUrl } from './config.js'

const text = value => typeof value === 'string'
const id = value => text(value) && applicationIdFormat.test(value)
const token = value => text(value) && applicationTokenFormat.test(value)
const amount = value => Number.isSafeInteger(value) && value > 0
const orderId = value => text(value) && /^order_[a-zA-Z0-9]+$/.test(value)
const statuses = ['approved', 'enrolled']
const paymentKeys = ['razorpay_order_id', 'razorpay_payment_id', 'razorpay_signature']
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
    if ([401, 403].includes(response.status) && envelope?.success === false) return result('denied')
    if (response.status === 409 && envelope?.success === false && envelope.code === 'CONFLICT') return result('conflict')
    return response.ok && response.status === expected && envelope?.success === true && envelope.message === 'OK'
      ? { kind: 'ok', data: envelope.data } : result('uncertain')
  } catch { return result(signal?.aborted ? 'aborted' : 'uncertain') }
}

// The owning tracking session keeps one in-memory write guard per invoice.
export async function runApplicantCheckout({
  snapshot, credentials, confirmed, adapter, attempts, onPhase = () => {}, ...options
}) {
  const { invoice, kind } = admissionPayment(snapshot)
  const { reference, statusToken } = credentials ?? {}
  if (!id(reference) || !token(statusToken)) return result('denied')
  if (kind !== 'eligible') return result(kind)
  if (confirmed !== true) return result('cancelled-before-order')
  if (attempts.has(invoice._id)) return result('already-attempted')
  if (!checkoutAvailable(adapter, options.baseUrl)) return result('unavailable')
  if (options.signal?.aborted) return result('aborted')
  attempts.add(invoice._id)
  onPhase('ordering')
  const reply = await paymentRequest('orders', 201, statusToken, options, { invoiceId: invoice._id })
  if (reply.kind !== 'ok') return reply
  const order = reply.data
  if (!orderMatches(order, invoice)) return result('uncertain')
  if (options.signal?.aborted) return result('aborted')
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
  return proof.status === 'paid' ? { kind: 'paid', invoice, paymentId: proof.paymentId } : result('pending')
}

export async function reconcileApplicantCheckout({ snapshot, credentials, ...options }) {
  const { invoice } = admissionPayment(snapshot)
  if (!invoice) return result('ineligible')
  const tracking = await readApplicationStatus(credentials, options)
  if (options.signal?.aborted) return result('aborted')
  if (tracking.kind === 'denied') return tracking
  if (tracking.kind !== 'ok') return result('uncertain')
  const current = admissionPayment(tracking.data)
  if (current.invoice?._id !== invoice._id || current.invoice.amountPaise !== invoice.amountPaise) return result('uncertain')
  return current.kind === 'paid' ? current : result('pending')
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
