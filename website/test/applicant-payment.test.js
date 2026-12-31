
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  admissionPayment, checkoutAvailable, formatAdmissionPaise, readApplicantReceipt,
  reconcileApplicantCheckout, runApplicantCheckout,
} from '../lib/applicant-payment.js'

const credentials = { reference: 'a'.repeat(24), statusToken: 'b'.repeat(64) }
const invoice = { _id: 'c'.repeat(24), amountPaise: 2001, paid: false }
const snapshot = { status: 'approved', invoice }
const order = { paymentId: 'd'.repeat(24), amount: 2001, currency: 'INR', orderId: 'order_fixture', keyId: 'rzp_test_fixture' }
const proof = { razorpay_order_id: order.orderId, razorpay_payment_id: 'pay_fixture', razorpay_signature: 'e'.repeat(64) }
const receipt = { receiptNo: 'TEST-' + order.paymentId, amountPaise: 2001, currency: 'INR', paidAt: '2026-01-02T03:04:05.000Z' }
const success = (data, status = 200) => Response.json({ success: true, message: 'OK', data }, { status })
const rejection = (status, code) => Response.json({ success: false, code, message: code, fieldErrors: {} }, { status })
const baseUrl = 'https://mock.invalid/api/v1'
const verified = { status: 'paid', paymentId: order.paymentId }

function fixture(...responses) {
  const requests = []
  const launches = []
  const options = {
    baseUrl, snapshot, confirmed: true, credentials, attempts: new Set(),
    adapter: {
      available: () => true,
      launch: async (...args) => { launches.push(args); return { kind: 'completed', proof } },
    },
    fetcher: async (url, init) => {
      requests.push({ url, init })
      const reply = responses.shift()
      assert.ok(reply, 'unexpected request')
      return typeof reply === 'function' ? reply() : reply
    },
  }
  return { requests, launches, options, run: overrides => runApplicantCheckout({ ...options, ...overrides }) }
}

test('recognizes eligible and paid invoices and formats integer paise exactly', () => {
  assert.equal(admissionPayment(snapshot).kind, 'eligible')
  assert.equal(admissionPayment({ ...snapshot, invoice: { ...invoice, paid: true } }).kind, 'paid')
  assert.equal(formatAdmissionPaise(2001), '₹20.01')
  assert.equal(formatAdmissionPaise(Number.MAX_SAFE_INTEGER), '₹9,00,71,99,25,47,409.91')
})

test('missing, rejected, and invalid invoices or already-paid invoices never create an order', async () => {
  const f = fixture()
  for (const entry of [{ ...snapshot, invoice: null }, { ...snapshot, status: 'rejected' },
    { ...snapshot, invoice: { ...invoice, amountPaise: 20.01 } }])
    assert.equal((await f.run({ snapshot: entry })).kind, 'ineligible')
  assert.equal((await f.run({ snapshot: { ...snapshot, invoice: { ...invoice, paid: true } } })).kind, 'paid')
  assert.equal(f.requests.length, 0)
})

test('missing configuration, missing authorization proof and pre-order cancellation issue no requests', async () => {
  const f = fixture()
  assert.equal(checkoutAvailable(undefined, baseUrl), false)
  assert.equal((await f.run({ adapter: null })).kind, 'unavailable')
  assert.equal((await f.run({ adapter: { ...f.options.adapter, available: () => false } })).kind, 'unavailable')
  assert.equal((await f.run({ baseUrl: 'ftp://fixture.invalid' })).kind, 'unavailable')
  assert.equal((await f.run({ credentials: { reference: credentials.reference } })).kind, 'denied')
  assert.equal((await f.run({ confirmed: false })).kind, 'cancelled-before-order')
  assert.equal(f.requests.length, 0)
  assert.equal(f.options.attempts.size, 0)
})

test('authorized order and verification send only documented payloads and keep credentials out of adapter and URLs', async () => {
  const f = fixture(success(order, 201), success(verified))
  const paid = await f.run()
  assert.deepEqual(paid, { kind: 'paid', invoice, paymentId: order.paymentId })
  assert.deepEqual(f.requests.map(({ url }) => url), [baseUrl + '/payments/orders', baseUrl + '/payments/verify'])
  assert.deepEqual(f.requests.map(({ init }) => JSON.parse(init.body)), [{ invoiceId: invoice._id }, proof])
  for (const { init, url } of f.requests) {
    assert.equal(init.headers['X-Status-Token'], credentials.statusToken)
    assert.equal(init.method, 'POST')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'error')
    assert.equal(init.cache, 'no-store')
    assert.equal(init.referrerPolicy, 'no-referrer')
    assert(!url.includes(credentials.statusToken))
  }
  assert.equal(f.launches.length, 1)
  assert.deepEqual(f.launches[0][0], order)
  assert(!JSON.stringify([paid, f.launches]).includes(credentials.statusToken))
  assert(!JSON.stringify(paid).includes(proof.razorpay_signature))
})

test('invalid order IDs, mismatched amounts, malformed keys and currencies block checkout and replay', async () => {
  for (const invalid of [{ amount: 2000 }, { currency: 'USD' }, { orderId: 'bad' }, { paymentId: 'bad' }, { keyId: 'rzp_live_bad' }]) {
    const f = fixture(success({ ...order, ...invalid }, 201))
    assert.equal((await f.run()).kind, 'uncertain')
    assert.equal(f.launches.length, 0)
    assert.equal((await f.run()).kind, 'already-attempted')
    assert.equal(f.requests.length, 1)
  }
})

test('a concurrent click or uncertain order cannot start another mutation', async () => {
  const hold = Promise.withResolvers()
  const f = fixture(() => hold.promise)
  const first = f.run()
  assert.equal((await f.run()).kind, 'already-attempted')
  hold.reject(Error('connection closed'))
  assert.equal((await first).kind, 'uncertain')
  assert.equal((await f.run()).kind, 'already-attempted')
  assert.equal(f.requests.length, 1)
})

test('provider cancellation, rejection and invalid proof never verify or create a duplicate order', async () => {
  for (const [expected, launch] of [
    ['cancelled', async () => ({ kind: 'cancelled' })],
    ['failed', async () => { throw Error('mock launch error') }],
    ['uncertain', async () => ({ kind: 'completed', proof: { ...proof, razorpay_order_id: 'order_other' } })],
  ]) {
    const f = fixture(success(order, 201))
    assert.equal((await f.run({ adapter: { ...f.options.adapter, launch } })).kind, expected)
    assert.equal((await f.run()).kind, 'already-attempted')
    assert.equal(f.requests.length, 1)
  }
})

test('authorization rejection and unpaid conflicts never expose details or launch checkout', async () => {
  for (const [status, code, expected] of [[403, 'FORBIDDEN', 'denied'], [409, 'CONFLICT', 'conflict']]) {
    const f = fixture(rejection(status, code))
    assert.deepEqual(await f.run(), { kind: expected })
    assert.equal(f.launches.length, 0)
    assert.equal(f.requests.length, 1)
  }
})

test('pending and uncertain verification cannot show paid or supply receipts', async () => {
  for (const [response, kind] of [
    [success({ paymentId: order.paymentId, status: 'pending' }), 'pending'],
    [success({ ...verified, paymentId: invoice._id }), 'uncertain'],
    [rejection(500, 'INTERNAL'), 'uncertain'],
    [rejection(403, 'FORBIDDEN'), 'denied'],
    [() => { throw Error('verification interrupted') }, 'uncertain'],
  ]) {
    const f = fixture(success(order, 201), response)
    const payment = await f.run()
    assert.equal(payment.kind, kind)
    assert.equal((await readApplicantReceipt({ ...f.options, payment })).kind, 'unavailable')
    assert.equal((await f.run()).kind, 'already-attempted')
    assert.equal(f.requests.length, 2)
  }
})

test('read-only reconciliation verifies the same invoice and obtains the authorized receipt after confirmed payment', async () => {
  const paid = { ...snapshot, invoice: { ...invoice, paid: true }, paymentId: order.paymentId }
  const f = fixture(success(snapshot), success(paid), success(receipt))
  assert.equal((await reconcileApplicantCheckout(f.options)).kind, 'pending')
  const payment = await reconcileApplicantCheckout(f.options)
  assert.equal(payment.kind, 'paid')
  assert.deepEqual(await readApplicantReceipt({ ...f.options, payment }), { kind: 'ok', data: receipt })
  assert(f.requests.every(({ init }) => init.method === 'GET'))
  assert.equal(f.requests.at(-1).url, baseUrl + '/payments/' + order.paymentId + '/receipt')
  assert(f.requests.every(({ init }) => init.headers['X-Status-Token'] === credentials.statusToken))
})

test('wrong proof, mismatched reconciliation and unavailable or malformed receipts stay unconfirmed', async () => {
  const paid = { ...snapshot, invoice: { ...invoice, paid: true }, paymentId: order.paymentId }
  const f = fixture(rejection(403, 'FORBIDDEN'), success({ ...paid, invoice: { ...paid.invoice, _id: credentials.reference } }),
    rejection(409, 'CONFLICT'), success({ ...receipt, amountPaise: 1 }))
  assert.equal((await reconcileApplicantCheckout(f.options)).kind, 'denied')
  assert.equal((await reconcileApplicantCheckout(f.options)).kind, 'uncertain')
  const payment = admissionPayment(paid)
  assert.equal((await readApplicantReceipt({ ...f.options, payment })).kind, 'conflict')
  assert.equal((await readApplicantReceipt({ ...f.options, payment })).kind, 'uncertain')
})

test('switching application or credentials aborts old order and receipt completions', async () => {
  const hold = Promise.withResolvers()
  const f = fixture(() => hold.promise)
  const controller = new AbortController()
  const pending = f.run({ signal: controller.signal })
  controller.abort()
  hold.resolve(success(order, 201))
  assert.equal((await pending).kind, 'aborted')
  assert.equal(f.launches.length, 0)

  const oldReceipt = Promise.withResolvers()
  const g = fixture(() => oldReceipt.promise)
  const old = new AbortController()
  const reading = readApplicantReceipt({ ...g.options, signal: old.signal,
    payment: { kind: 'paid', paymentId: order.paymentId, invoice } })
  old.abort()
  oldReceipt.resolve(success(receipt))
  assert.equal((await reading).kind, 'aborted')
  assert.equal(g.requests.length, 1)
})
