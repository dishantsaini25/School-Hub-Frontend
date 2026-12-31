import assert from 'node:assert/strict'
import test from 'node:test'
import { checkoutAvailable, checkoutProof, eligibleInvoice, parseCheckoutOrder, parseCheckoutStatus,
  parseCheckoutVerification, readCheckoutRecovery, sameInvoice, statusMatchesRecovery, unavailableCheckout } from '../checkoutData.js'

const paymentId = '1'.repeat(24)
const invoiceId = '2'.repeat(24)
const invoice = { id: invoiceId, amountPaise: 350_001, head: 'Tuition', dueDate: '2026-12-31', paid: false, archived: false }
const order = { paymentId, orderId: 'order_synthetic', keyId: 'rzp_test_synthetic', amount: 350_001, currency: 'INR' }

test('availability, invoice eligibility and exact paise are checked before checkout launch', () => {
  assert.equal(checkoutAvailable(unavailableCheckout), false)
  assert.equal(eligibleInvoice(invoice), true)
  for (const changes of [{ archived: true }, { paid: true }, { applicationId: invoiceId }, { amountPaise: 1.1 }]) {
    assert.equal(eligibleInvoice({ ...invoice, ...changes }), false)
  }
  assert.equal(sameInvoice({ ...invoice, amountPaise: 350_000 }, invoice), false)
  assert.deepEqual(parseCheckoutOrder(order, 350_001), order)
  for (const changes of [{ amount: 350_000 }, { paymentId: 'pay_bad' }, { orderId: 'x' },
    { keyId: 'rzp_live_example' }, { currency: 'USD' }]) {
    assert.throws(() => parseCheckoutOrder({ ...order, ...changes }, 350_001), { code: 'INVALID_RESPONSE' })
  }
})

test('provider proof is projected and bound to the order and verified response to the local payment', () => {
  const proof = { razorpay_order_id: order.orderId, razorpay_payment_id: 'pay_demo', razorpay_signature: 'a'.repeat(64) }
  assert.deepEqual(checkoutProof({ ...proof, unrelated: true }, order.orderId), proof)
  assert.throws(() => checkoutProof(proof, 'order_other'), { code: 'INVALID_RESPONSE' })
  assert.throws(() => checkoutProof({ ...proof, razorpay_signature: 'bad' }, order.orderId), { code: 'INVALID_RESPONSE' })
  assert.equal(parseCheckoutVerification({ paymentId, status: 'pending' }, paymentId), 'pending')
  assert.throws(() => parseCheckoutVerification({ paymentId: invoiceId, status: 'paid' }, paymentId))
})

const none = { invoiceId, amountPaise: invoice.amountPaise, currency: 'INR', state: 'none', paymentId: null }

test('status requires matching invoice and exact amount, fields, currency and payment identity', () => {
  for (const state of ['none', 'creating', 'created', 'paid']) {
    const status = { ...none, state, paymentId: state === 'none' ? null : paymentId }
    assert.deepEqual(parseCheckoutStatus(status, invoiceId, invoice.amountPaise), status)
  }
  for (const changes of [{ invoiceId: paymentId }, { amountPaise: 350_000 }, { currency: 'USD' },
    { amountPaise: 350_001.5 }, { paymentId }, { state: 'paid' }, { state: 'created', paymentId: 'pay_external' },
    { state: 'unknown', paymentId }, { providerId: 'unnecessary' }, { paymentId: undefined }]) {
    assert.throws(() => parseCheckoutStatus({ ...none, ...changes }, invoiceId, invoice.amountPaise), { code: 'INVALID_RESPONSE' })
  }
})

test('existing Parent version 1 markers stay scoped by account, child and invoice', (t) => {
  const owner = '3'.repeat(24)
  const child = '4'.repeat(24)
  const evidence = { version: 1, invoiceId, childId: child, amountPaise: invoice.amountPaise, paymentId, stage: 'verification' }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: (key) => key === 'schoolhub.parent.checkout.' + owner + '.' + invoiceId ? JSON.stringify(evidence) : null,
  } })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original)
    else delete globalThis.sessionStorage
  })
  assert.deepEqual(readCheckoutRecovery(owner, child, invoiceId), evidence)
  assert.deepEqual(readCheckoutRecovery(owner, owner, invoiceId), { invalid: true })
  assert.equal(readCheckoutRecovery(child, child, invoiceId), null)
  assert.equal(readCheckoutRecovery(owner, child, paymentId), null)
  assert.equal(statusMatchesRecovery({ ...none, state: 'paid', paymentId }, evidence), true)
  assert.equal(statusMatchesRecovery({ ...none, state: 'paid', paymentId: child }, evidence), false)
  assert.equal(statusMatchesRecovery({ ...none, amountPaise: 1 }, evidence), false)
  assert.equal(statusMatchesRecovery(none, evidence), true)
})
