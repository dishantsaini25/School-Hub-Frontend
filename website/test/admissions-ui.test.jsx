import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'
import { act } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AdmissionsForm } from '../components/admissions-form.jsx'
import { TrackApplication } from '../components/track-application.jsx'
import { recoveryGuardKey, recoveryKey } from '../lib/admissions.js'

const reference = 'a'.repeat(24)
const token = 'b'.repeat(64)
const classId = 'c'.repeat(24)
const success = (data, status = 200) => Response.json({ success: true, message: 'OK', data }, { status })
const error = (status, code, message = code) => Response.json({ success: false, code, message, fieldErrors: {} }, { status })
const paymentStatusPath = '/payments/invoices/' + classId + '/status'
const status = (state, paymentId = null) => ({ invoiceId: classId, amountPaise: 2001, currency: 'INR', state, paymentId })
const paymentRecoveryKey = 'schoolhub.applicant.checkout.' + reference + '.' + classId

async function mount(t, view) {
  const window = new Window()
  const { document } = window
  t.mock.property(globalThis, 'FormData', window.FormData)
  const priorBase = process.env.NEXT_PUBLIC_API_BASE_URL
  process.env.NEXT_PUBLIC_API_BASE_URL = 'https://api.example.test'
  globalThis.window = window
  globalThis.self = window
  globalThis.document = document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const { createRoot } = await import('react-dom/client')
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  t.after(async () => {
    await act(() => root.unmount())
    await window.happyDOM.close()
    delete globalThis.window
    delete globalThis.self
    delete globalThis.document
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    if (priorBase === undefined) delete process.env.NEXT_PUBLIC_API_BASE_URL
    else process.env.NEXT_PUBLIC_API_BASE_URL = priorBase
  })
  await act(() => root.render(view))
  return {
    container, document, window,
    render: view => act(() => root.render(view)),
    submit: () => container.querySelector('form').dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }),
    ),
    button: label => [...container.querySelectorAll('button')].find(button => button.textContent.trim() === label),
  }
}

test('server-rendered forms have semantic labels and disabled controls until hydration', () => {
  for (const [view, ids] of [
    [<AdmissionsForm key="application" />, ['apply-studentName', 'apply-guardianName', 'apply-email', 'apply-class']],
    [<TrackApplication key="tracking" />, ['track-reference', 'track-statusToken']],
  ]) {
    const markup = renderToStaticMarkup(view)
    assert.match(markup, /<form[^>]+method="post"/)
    assert.match(markup, /<fieldset[^>]*disabled=""/)
    for (const id of ids) assert.match(markup, new RegExp('for="' + id + '"'))
  }
})

test('application UI handles class loading, an unavailable list, retry and empty classes', async t => {
  const first = Promise.withResolvers()
  const responses = [first.promise, Promise.resolve(success([]))]
  let fetches = 0
  t.mock.method(globalThis, 'fetch', () => responses[fetches++])
  const { container, button } = await mount(t, <AdmissionsForm />)
  assert.match(container.textContent, /Loading available classes/)
  assert.equal(button('Submit Application').disabled, true)
  await act(() => first.resolve(error(503, 'INTERNAL')))
  assert.match(container.textContent, /could not be loaded/)
  await act(() => button('Retry Loading Classes').click())
  assert.match(container.textContent, /no classes available/)
  assert.equal(button('Submit Application').disabled, true)
})

test('application UI focuses invalid fields, prevents repeated POSTs and displays both confirmed credentials', async t => {
  const response = Promise.withResolvers()
  const posts = []
  t.mock.method(globalThis, 'fetch', (url, init) => {
    if (init.method === 'GET') return Promise.resolve(success([{ _id: classId, name: 'Class One' }]))
    posts.push({ url, init })
    return response.promise
  })
  const { container, document, window, submit, button } = await mount(t, <AdmissionsForm />)
  await act(() => submit())
  const student = container.querySelector('[name="studentName"]')
  assert.equal(document.activeElement, student)
  assert.equal(student.getAttribute('aria-invalid'), 'true')
  assert.equal(posts.length, 0)
  student.value = 'Synthetic Student'
  container.querySelector('[name="guardianName"]').value = 'Synthetic Guardian'
  container.querySelector('[name="email"]').value = 'synthetic@example.test'
  const select = container.querySelector('select')
  select.value = classId
  await act(() => select.dispatchEvent(new window.Event('change', { bubbles: true })))
  await act(() => { submit(); submit() })
  assert.equal(posts.length, 1)
  assert.equal(button('Sending…').disabled, true)
  const locallyGeneratedToken = posts[0].init.headers['X-Status-Token']
  await act(() => response.resolve(success({ applicationId: reference }, 201)))
  assert.equal(document.activeElement.textContent, 'Application received')
  assert.ok(container.textContent.includes(reference))
  assert.ok(container.textContent.includes(locallyGeneratedToken))
  assert.ok(button('Copy Reference'))
  assert.ok(button('Copy Token'))
  assert.ok(button('Copy Tracking Details'))
  assert.equal(container.querySelector('form'), null)
  for (const link of container.querySelectorAll('a')) assert.doesNotMatch(link.href, /[a-f0-9]{64}/)
  await act(() => button('I saved my tracking details').click())
  assert.equal(window.sessionStorage.getItem(recoveryKey), null)
  assert.equal(window.sessionStorage.getItem(recoveryGuardKey), 'saved')
  assert.ok(!container.textContent.includes(locallyGeneratedToken))
})

test('tracking UI makes invalid inputs accessible and lets users retry after rate limits', async t => {
  let reads = 0
  t.mock.method(globalThis, 'fetch', () => {
    reads++
    return Promise.resolve(reads === 1 ? error(429, 'LIMIT') : success({ status: 'submitted', invoice: null }))
  })
  const { container, submit, document } = await mount(t, <TrackApplication />)
  const id = container.querySelector('[name="reference"]')
  await act(() => submit())
  assert.equal(document.activeElement, id)
  assert.equal(id.getAttribute('aria-describedby'), 'track-reference-error')
  assert.equal(reads, 0)
  id.value = reference
  const secret = container.querySelector('[name="statusToken"]')
  assert.equal(secret.type, 'password')
  secret.value = token
  await act(() => submit())
  assert.match(container.querySelector('[role="alert"]').textContent, /Too many requests/)
  await act(() => submit())
  assert.match(container.querySelector('[role="status"]').textContent, /Submitted/)
  assert.equal(reads, 2)
})

test('tracking discards a superseded response when the visitor changes a field', async t => {
  const first = Promise.withResolvers()
  const second = Promise.withResolvers()
  const calls = []
  t.mock.method(globalThis, 'fetch', (_url, init) => {
    calls.push(init)
    return calls.length === 1 ? first.promise : second.promise
  })
  const { container, submit, window } = await mount(t, <TrackApplication />)
  container.querySelector('[name="reference"]').value = reference
  container.querySelector('[name="statusToken"]').value = token
  await act(() => submit())
  const input = container.querySelector('[name="statusToken"]')
  const valueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  valueSetter.call(input, 'd'.repeat(64))
  await act(() => input.dispatchEvent(new window.Event('input', { bubbles: true })))
  assert.ok(calls[0].signal.aborted)
  await act(() => submit())
  await act(() => second.resolve(success({ status: 'approved', invoice: null })))
  await act(() => first.resolve(success({ status: 'rejected', invoice: null })))
  assert.match(container.querySelector('[role="status"]').textContent, /Approved/)
  assert.doesNotMatch(container.textContent, /Rejected/)
})

test('tracking checkout fails closed by default and explicit consent precedes mocked orders', async t => {
  const calls = []
  const invoice = { _id: classId, amountPaise: 2001, paid: false }
  t.mock.method(globalThis, 'fetch', (url, init) => {
    calls.push({ url, init })
    return Promise.resolve(success(url.endsWith(paymentStatusPath) ? status('none') : { status: 'approved', invoice }))
  })
  const { container, submit, button } = await mount(t, <TrackApplication />)
  container.querySelector('[name="reference"]').value = reference
  container.querySelector('[name="statusToken"]').value = token
  await act(() => submit())
  assert.match(container.textContent, /Online payment is currently unavailable/)
  assert.equal(button('Continue to payment'), undefined)
  assert.equal(calls.length, 2)
  assert(calls.every(({ init }) => init.method === 'GET'))
  assert(calls[1].url.endsWith(paymentStatusPath))
})

test('checkout exposes receipt only after verified payment and hides it on credential change', async t => {
  const invoice = { _id: classId, amountPaise: 2001, paid: false }
  const paymentId = 'd'.repeat(24)
  const orderId = 'order_fixture'
  const receipt = { receiptNo: 'TEST-' + paymentId, amountPaise: 2001, currency: 'INR', paidAt: '2026-01-02T03:04:05.000Z' }
  const calls = []
  const verify = Promise.withResolvers()
  let backendPaid = false
  t.mock.method(globalThis, 'fetch', (url, init) => {
    calls.push({ url, init })
    if (url.endsWith(paymentStatusPath)) return Promise.resolve(success(backendPaid ? status('paid', paymentId) : status('none')))
    if (url.endsWith('/orders')) return Promise.resolve(success({ paymentId, orderId,
      keyId: 'rzp_test_fixture', amount: 2001, currency: 'INR' }, 201))
    if (url.endsWith('/verify')) return verify.promise
    if (url.endsWith('/receipt')) return Promise.resolve(success(receipt))
    return Promise.resolve(success({ status: 'approved', invoice }))
  })
  const adapter = { available: () => true, async launch() {
    return { kind: 'completed', proof: { razorpay_order_id: orderId, razorpay_payment_id: 'pay_fixture',
      razorpay_signature: 'e'.repeat(64) } }
  } }
  const { container, submit, button, window } = await mount(t, <TrackApplication checkoutAdapter={adapter} />)
  container.querySelector('[name="reference"]').value = reference
  const input = container.querySelector('[name="statusToken"]')
  input.value = token
  await act(() => submit())
  assert.match(container.textContent, /₹20.01/)
  await act(() => button('Continue to payment').click())
  await act(() => button('Cancel').click())
  assert.equal(calls.length, 2)
  await act(() => button('Continue to payment').click())
  await act(() => button('Confirm payment').click())
  assert.equal(button('View receipt'), undefined)
  assert.match(container.textContent, /Verifying payment/)
  assert.deepEqual(JSON.parse(window.sessionStorage.getItem(paymentRecoveryKey)),
    { version: 1, amountPaise: 2001, paymentId })
  backendPaid = true
  await act(() => verify.resolve(success({ paymentId, status: 'paid' })))
  await act(() => button('View receipt').click())
  assert.match(container.textContent, new RegExp(receipt.receiptNo))
  assert.doesNotMatch(container.textContent, new RegExp(token))
  const valueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  valueSetter.call(input, 'f'.repeat(64))
  await act(() => input.dispatchEvent(new window.Event('input', { bubbles: true })))
  assert.doesNotMatch(container.textContent, new RegExp(receipt.receiptNo))
  assert.equal(calls.filter(({ init }) => init.method === 'POST').length, 2)
  assert.equal(calls.filter(({ url }) => url.endsWith(paymentStatusPath)).length, 3)
})

test('initial status failure blocks Applicant checkout and a stored marker survives a remount with none', async t => {
  const invoice = { _id: classId, amountPaise: 2001, paid: false }
  const checkoutAdapter = { available: () => true, launch: () => assert.fail('Unexpected adapter launch') }
  const writes = []
  let failed = true
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (init.method !== 'GET') writes.push(url)
    return url.endsWith(paymentStatusPath)
      ? (failed ? error(500, 'INTERNAL') : success(status('none')))
      : success({ status: 'approved', invoice })
  })
  const { container, submit, button, window, render } = await mount(t, <TrackApplication checkoutAdapter={checkoutAdapter} />)
  function fields() {
    container.querySelector('[name="reference"]').value = reference
    container.querySelector('[name="statusToken"]').value = token
  }
  fields()
  await act(() => submit())
  assert.equal(button('Continue to payment'), undefined)
  assert.match(container.textContent, /payment outcome could not be confirmed/)
  failed = false
  await act(() => button('Check payment status').click())
  assert.ok(button('Continue to payment'))
  window.sessionStorage.setItem(paymentRecoveryKey, JSON.stringify({ version: 1, amountPaise: 2001, paymentId: null }))
  await render(<TrackApplication key="remount" checkoutAdapter={checkoutAdapter} />)
  fields()
  await act(() => submit())
  assert.match(container.textContent, /previous payment attempt is still unresolved/)
  assert.equal(button('Continue to payment'), undefined)
  assert.equal(button('View receipt'), undefined)
  assert.equal(writes.length, 0)
})

test('changing tracking details aborts an old paid status result before it can update the next application context', async t => {
  const first = Promise.withResolvers()
  const invoice = { _id: classId, amountPaise: 2001, paid: false }
  const seen = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!url.endsWith(paymentStatusPath)) return success({ status: 'approved', invoice })
    seen.push(init.signal)
    return seen.length === 1 ? first.promise : success(status('created', 'd'.repeat(24)))
  })
  const { container, submit, button, window } = await mount(t, <TrackApplication />)
  const application = container.querySelector('[name="reference"]')
  application.value = reference
  container.querySelector('[name="statusToken"]').value = token
  await act(() => submit())
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  setValue.call(application, 'f'.repeat(24))
  await act(() => application.dispatchEvent(new window.Event('input', { bubbles: true })))
  assert.ok(seen[0].aborted)
  await act(() => submit())
  await act(() => first.resolve(success(status('paid', 'd'.repeat(24)))))
  assert.match(container.textContent, /An order already exists/)
  assert.equal(button('View receipt'), undefined)
  assert.equal(button('Continue to payment'), undefined)
})
