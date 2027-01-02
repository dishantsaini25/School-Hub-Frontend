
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
const statusUrl = baseUrl + '/payments/invoices/' + invoice._id + '/status'
const status = (state, changes = {}) => ({ invoiceId: invoice._id, amountPaise: invoice.amountPaise,
  currency: 'INR', state, paymentId: state === 'none' ? null : order.paymentId, ...changes })
const clean = () => success(status('none'))
const recoveryKey = 'schoolhub.applicant.checkout.' + credentials.reference + '.' + invoice._id

function fixture(...responses) {
  const requests = []
  const launches = []
  const records = new Map()
  const storage = {
    getItem: key => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, value),
    removeItem: key => records.delete(key),
  }
  const options = {
    baseUrl, snapshot, confirmed: true, credentials, attempts: new Set(), storage,
    adapter: {
      available: () => true,
      launch: async (...args) => { launches.push(args); return { kind: 'completed', proof } },
    },
    fetcher: async (url, init) => {
      requests.push({ url, init })
      const reply = responses.shift()
      assert.ok(reply, 'unexpected request')
      return typeof reply === 'function' ? reply(url, init) : reply
    },
  }
  return { requests, launches, records, options, run: overrides => runApplicantCheckout({ ...options, ...overrides }) }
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
  assert.equal((await f.run({ snapshot: { ...snapshot, invoice: { ...invoice, paid: true } } })).kind, 'ineligible')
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
  const f = fixture(clean(), success(order, 201), success(verified), success(status('paid')))
  const paid = await f.run()
  assert.deepEqual(paid, { kind: 'paid', invoice, paymentId: order.paymentId })
  assert.deepEqual(f.requests.map(({ url }) => url), [statusUrl, baseUrl + '/payments/orders', baseUrl + '/payments/verify', statusUrl])
  assert.deepEqual(f.requests.filter(({ init }) => init.method === 'POST').map(({ init }) => JSON.parse(init.body)),
    [{ invoiceId: invoice._id, checkoutIntent: 'new-only' }, proof])
  for (const { init, url } of f.requests) {
    assert.equal(init.headers['X-Status-Token'], credentials.statusToken)
    assert.equal(init.method, url === statusUrl ? 'GET' : 'POST')
    if (init.method === 'GET') assert.equal(Object.hasOwn(init, 'body'), false)
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'error')
    assert.equal(init.cache, 'no-store')
    assert.equal(init.referrerPolicy, 'no-referrer')
    assert(!url.includes(credentials.statusToken))
  }
  assert.equal(f.launches.length, 1)
  assert.equal(f.records.size, 0)
  assert.deepEqual(f.launches[0][0], order)
  assert(!JSON.stringify([paid, f.launches]).includes(credentials.statusToken))
  assert(!JSON.stringify(paid).includes(proof.razorpay_signature))
})

test('invalid order IDs, mismatched amounts, malformed keys and currencies block checkout and replay', async () => {
  for (const invalid of [{ amount: 2000 }, { currency: 'USD' }, { orderId: 'bad' }, { paymentId: 'bad' }, { keyId: 'rzp_live_bad' }]) {
    const f = fixture(clean(), success({ ...order, ...invalid }, 201))
    assert.equal((await f.run()).kind, 'uncertain')
    assert.equal(f.launches.length, 0)
    assert.equal((await f.run()).kind, 'already-attempted')
    assert.equal(f.requests.length, 2)
  }
})

test('a concurrent click or uncertain order cannot start another mutation', async () => {
  const hold = Promise.withResolvers()
  const sent = Promise.withResolvers()
  const f = fixture(clean(), () => { sent.resolve(); return hold.promise })
  const first = f.run()
  assert.equal((await f.run()).kind, 'already-attempted')
  await sent.promise
  assert.deepEqual(JSON.parse(f.records.get(recoveryKey)), { version: 1, amountPaise: 2001, paymentId: null })
  hold.reject(Error('connection closed'))
  assert.equal((await first).kind, 'uncertain')
  assert.equal((await f.run()).kind, 'already-attempted')
  assert.equal(f.requests.length, 2)
})

test('provider cancellation, rejection and invalid proof never verify or create a duplicate order', async () => {
  for (const [expected, launch] of [
    ['cancelled', async () => ({ kind: 'cancelled' })],
    ['failed', async () => { throw Error('mock launch error') }],
    ['uncertain', async () => ({ kind: 'completed', proof: { ...proof, razorpay_order_id: 'order_other' } })],
  ]) {
    const f = fixture(clean(), success(order, 201))
    assert.equal((await f.run({ adapter: { ...f.options.adapter, launch } })).kind, expected)
    assert.equal((await f.run()).kind, 'already-attempted')
    assert.equal(f.requests.length, 2)
  }
})

test('authorization rejection and unpaid conflicts never expose details or launch checkout', async () => {
  for (const [status, code, expected] of [[403, 'FORBIDDEN', 'denied'], [409, 'CONFLICT', 'conflict']]) {
    const f = fixture(clean(), rejection(status, code))
    assert.deepEqual(await f.run(), { kind: expected })
    assert.equal(f.launches.length, 0)
    assert.equal(f.requests.length, 2)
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
    const f = fixture(clean(), success(order, 201), response)
    const payment = await f.run()
    assert.equal(payment.kind, kind)
    assert.equal((await readApplicantReceipt({ ...f.options, payment })).kind, 'unavailable')
    assert.equal((await f.run()).kind, 'already-attempted')
    assert.equal(f.requests.length, 3)
  }
})

test('read-only reconciliation verifies the same invoice and obtains the authorized receipt after confirmed payment', async () => {
  const f = fixture(success(status('created')), success(status('paid')), success(receipt))
  const created = await reconcileApplicantCheckout(f.options)
  assert.equal(created.kind, 'created')
  assert.equal((await readApplicantReceipt({ ...f.options, payment: created })).kind, 'unavailable')
  const payment = await reconcileApplicantCheckout(f.options)
  assert.equal(payment.kind, 'paid')
  assert.deepEqual(await readApplicantReceipt({ ...f.options, payment }), { kind: 'ok', data: receipt })
  assert(f.requests.every(({ init }) => init.method === 'GET'))
  assert.deepEqual(f.requests.map(({ url }) => url), [statusUrl, statusUrl, baseUrl + '/payments/' + order.paymentId + '/receipt'])
  assert(f.requests.every(({ init }) => init.headers['X-Status-Token'] === credentials.statusToken))
})

test('wrong proof, mismatched reconciliation and unavailable or malformed receipts stay unconfirmed', async () => {
  const paid = { ...snapshot, invoice: { ...invoice, paid: true }, paymentId: order.paymentId }
  const f = fixture(rejection(404, 'NOT_FOUND'), success(status('paid', { invoiceId: credentials.reference })),
    rejection(409, 'CONFLICT'), success({ ...receipt, amountPaise: 1 }))
  assert.equal((await reconcileApplicantCheckout(f.options)).kind, 'denied')
  assert.equal((await reconcileApplicantCheckout(f.options)).kind, 'uncertain')
  const payment = admissionPayment(paid)
  assert.equal((await readApplicantReceipt({ ...f.options, payment })).kind, 'conflict')
  assert.equal((await readApplicantReceipt({ ...f.options, payment })).kind, 'uncertain')
})

test('switching application or credentials aborts old order and receipt completions', async () => {
  const hold = Promise.withResolvers()
  const sent = Promise.withResolvers()
  const f = fixture(clean(), () => { sent.resolve(); return hold.promise })
  const controller = new AbortController()
  const pending = f.run({ signal: controller.signal })
  await sent.promise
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

test('creating and created status block a new order after reload even without local evidence', async () => {
  for (const state of ['creating', 'created']) {
    const f = fixture(success(status(state)), success(status(state)))
    assert.equal((await reconcileApplicantCheckout(f.options)).kind, state)
    assert.equal((await f.run({ attempts: new Set() })).kind, state)
    assert.deepEqual(f.requests.map(({ init }) => init.method), ['GET', 'GET'])
    assert.equal(f.launches.length, 0)
  }
})

test('lost order or verification followed by none retains bound evidence across a reload without a replay', async () => {
  for (const verificationLost of [false, true]) {
    const lost = () => { throw Error('synthetic lost response') }
    const sequence = verificationLost ? [success(order, 201), lost] : [lost]
    const f = fixture(clean(), ...sequence, clean(), success(status('paid')))
    assert.equal((await f.run()).kind, 'uncertain')
    const marker = { version: 1, amountPaise: invoice.amountPaise, paymentId: verificationLost ? order.paymentId : null }
    assert.deepEqual(JSON.parse(f.records.get(recoveryKey)), marker)
    const freshContext = { ...f.options, attempts: new Set() }
    assert.equal((await reconcileApplicantCheckout(freshContext)).kind, 'unresolved')
    assert.equal((await runApplicantCheckout(freshContext)).kind, 'already-attempted')
    assert.deepEqual(JSON.parse(f.records.get(recoveryKey)), marker)
    assert.equal((await reconcileApplicantCheckout(freshContext)).kind, 'paid')
    assert.equal(f.records.size, 0)
    assert.equal(f.requests.filter(({ init }) => init.method === 'POST').length, sequence.length)
  }
})

test('failed or malformed authoritative status and unavailable storage prevent checkout dispatch', async () => {
  for (const changes of [{ invoiceId: order.paymentId }, { amountPaise: 2000 }, { amountPaise: 1.25 }, { currency: 'USD' },
    { state: 'paid' }, { state: 'unknown' }, { paymentId: order.paymentId }, { providerId: 'extra' }]) {
    const f = fixture(success(status('none', changes)))
    assert.equal((await f.run()).kind, 'uncertain')
    assert.equal(f.requests.length, 1)
    assert.equal(f.requests[0].init.method, 'GET')
  }
  const failed = fixture(rejection(500, 'INTERNAL'))
  assert.equal((await failed.run()).kind, 'uncertain')
  assert.equal(failed.requests[0].url, statusUrl)
  const storage = fixture(clean())
  const blocked = { ...storage.options.storage, setItem() { throw Error('synthetic storage unavailable') } }
  assert.equal((await storage.run({ storage: blocked })).kind, 'storage-unavailable')
  assert.equal(storage.requests.length, 1)
  storage.records.set(recoveryKey, 'malformed')
  assert.equal((await storage.run()).kind, 'storage-unavailable')
  assert.equal(storage.requests.length, 1)
})

test('a paid verification response cannot overcome missing or mismatched payment-status confirmation', async () => {
  const f = fixture(clean(), success(order, 201), success(verified), success(status('paid', { paymentId: invoice._id })))
  assert.equal((await f.run()).kind, 'uncertain')
  assert.equal(JSON.parse(f.records.get(recoveryKey)).paymentId, order.paymentId)
  assert.equal((await f.run()).kind, 'already-attempted')
  assert.deepEqual(f.requests.filter(({ init }) => init.method === 'POST').map(({ url }) => url),
    [baseUrl + '/payments/orders', baseUrl + '/payments/verify'])
})

test('Applicant evidence is tied to application and invoice identities without storing a tracking credential', async () => {
  const f = fixture(clean(), () => { throw Error('synthetic lost response') }, clean(), clean())
  await f.run()
  const otherApplication = { ...credentials, reference: 'e'.repeat(24) }
  assert.equal((await reconcileApplicantCheckout({ ...f.options, credentials: otherApplication })).kind, 'none')
  const remaining = [...f.records.entries()]
  assert.equal(remaining.length, 1)
  assert.equal(remaining[0][0], recoveryKey)
  assert.ok(!JSON.stringify(remaining).includes(credentials.statusToken))
  assert.equal((await reconcileApplicantCheckout(f.options)).kind, 'unresolved')
})
