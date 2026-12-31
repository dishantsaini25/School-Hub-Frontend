import assert from 'node:assert/strict'
import test from 'node:test'
import { checkoutAvailable, checkoutProof, confirmedPayment, eligibleInvoice, parseCheckoutOrder,
  parseCheckoutVerification, sameInvoice, unavailableCheckout } from '../checkoutData.js'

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

test('readback requires the active paid invoice and a unique captured payer record', () => {
  const paid = { ...invoice, paid: true }
  const evidence = { invoiceId, amountPaise: invoice.amountPaise, paymentId }
  const row = { invoiceId, status: 'paid', id: paymentId, paidAt: '2027-01-01T00:00:00.000Z', archived: false }
  assert.equal(confirmedPayment(paid, [row], evidence), paymentId)
  for (const records of [[], [row, row], [{ ...row, status: 'created' }], [{ ...row, id: invoiceId }],
    [{ ...row, archived: true }]]) assert.equal(confirmedPayment(paid, records, evidence), null)
  assert.equal(confirmedPayment(invoice, [row], evidence), null)
})
