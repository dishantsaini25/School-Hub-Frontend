import { ApiError } from '../../shared/api/errors.js'
import { studentIdPattern } from './academicData.js'

const id = (value) => typeof value === 'string' && studentIdPattern.test(value)
const amount = (value) => Number.isSafeInteger(value) && value > 0

export const unavailableCheckout = Object.freeze({
  available: () => false,
  async launch() { return { kind: 'failed' } },
})

export function checkoutAvailable(adapter) {
  try { return typeof adapter?.launch === 'function' && adapter.available() === true } catch { return false }
}

export function eligibleInvoice(invoice) {
  return Boolean(invoice && !invoice.archived && !invoice.paid && !invoice.applicationId && amount(invoice.amountPaise))
}

export function sameInvoice(current, expected) {
  return Boolean(current && current.id === expected.id && current.amountPaise === expected.amountPaise &&
    current.head === expected.head && current.dueDate === expected.dueDate)
}

export function parseCheckoutOrder(data, expectedAmount) {
  const { paymentId, orderId, keyId, amount: paise, currency } = data ?? {}
  if (!id(paymentId) || typeof orderId !== 'string' || !/^order_[a-zA-Z0-9]+$/.test(orderId) ||
      typeof keyId !== 'string' || !/^rzp_test_[a-zA-Z0-9]+$/.test(keyId) ||
      !amount(paise) || paise !== expectedAmount || currency !== 'INR') throw new ApiError('INVALID_RESPONSE')
  return { paymentId, orderId, keyId, amount: paise, currency }
}

export function checkoutProof(proof, orderId) {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = proof ?? {}
  if (razorpay_order_id !== orderId || typeof razorpay_payment_id !== 'string' ||
    !/^pay_[a-zA-Z0-9]+$/.test(razorpay_payment_id) || typeof razorpay_signature !== 'string' ||
    !/^[a-f\d]{64}$/i.test(razorpay_signature)) throw new ApiError('INVALID_RESPONSE')
  return { razorpay_order_id, razorpay_payment_id, razorpay_signature }
}

export function parseCheckoutVerification(data, paymentId) {
  if (data?.paymentId !== paymentId || !['pending', 'paid'].includes(data.status))
    throw new ApiError('INVALID_RESPONSE')
  return data.status
}

export function parseCheckoutStatus(data, invoiceId, amountPaise) {
  const fields = ['invoiceId', 'amountPaise', 'currency', 'state', 'paymentId']
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      Object.keys(data).length !== fields.length || !fields.every((field) => Object.hasOwn(data, field)) ||
      !id(invoiceId) || data.invoiceId !== invoiceId || !amount(data.amountPaise) || data.amountPaise !== amountPaise ||
      data.currency !== 'INR' || !['none', 'creating', 'created', 'paid'].includes(data.state) ||
      (data.state === 'none' ? data.paymentId !== null : !id(data.paymentId))) {
    throw new ApiError('INVALID_RESPONSE')
  }
  return data
}

export function statusMatchesRecovery(status, evidence) {
  return !evidence || evidence.invalid || (status.invoiceId === evidence.invoiceId &&
    status.amountPaise === evidence.amountPaise &&
    (status.state === 'none' || evidence.paymentId === null || status.paymentId === evidence.paymentId))
}

const recoveryKey = (owner, invoiceId) => 'schoolhub.parent.checkout.' + owner + '.' + invoiceId

export function readCheckoutRecovery(owner, childId, invoiceId) {
  try {
    const raw = globalThis.sessionStorage.getItem(recoveryKey(owner, invoiceId))
    if (raw === null) return null
    const parsed = JSON.parse(raw)
    if (parsed?.version === 1 && parsed.childId === childId && parsed.invoiceId === invoiceId &&
        amount(parsed.amountPaise) && (parsed.paymentId === null || id(parsed.paymentId)) &&
        ['order', 'checkout', 'verification'].includes(parsed.stage) &&
        Object.keys(parsed).length === 6) return parsed
  } catch { /* Unavailable or malformed evidence must block this invoice. */ }
  return { invalid: true }
}

export function saveCheckoutRecovery(owner, { childId, invoiceId, amountPaise, paymentId, stage }) {
  globalThis.sessionStorage.setItem(recoveryKey(owner, invoiceId), JSON.stringify({
    version: 1, childId, invoiceId, amountPaise, paymentId, stage,
  }))
}

export function clearCheckoutRecovery(owner, invoiceId) {
  globalThis.sessionStorage.removeItem(recoveryKey(owner, invoiceId))
}
