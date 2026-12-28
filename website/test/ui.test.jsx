import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'
import { act } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { EnquiryForm } from '../components/enquiry-form.jsx'
import { Text } from '../components/editorial.jsx'

test('renders CMS markup as visible escaped text', () => {
  const html = renderToStaticMarkup(<Text>{'<img src=x onerror=alert(1)>\n\nNext paragraph.'}</Text>)
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/)
  assert.match(html, /<p>Next paragraph\.<\/p>/)
  assert.doesNotMatch(html, /<img/)
})

test('renders a labelled form disabled until hydration', () => {
  const html = renderToStaticMarkup(<EnquiryForm />)
  assert.match(html, /method="post"/)
  assert.match(html, /<fieldset[^>]* disabled=""/)
  for (const field of ['name', 'email', 'message']) {
    assert.ok(html.includes(`for="enquiry-${field}"`))
    assert.ok(html.includes(`id="enquiry-${field}"`))
  }
  assert.match(html, /role="status"/)
  assert.match(html, /role="alert"/)
})

test('validates and preserves entered values after a failed submit, then clears on a confirmed ticket', async t => {
  const window = new Window()
  const { document } = window
  t.mock.property(globalThis, 'FormData', window.FormData)
  process.env.NEXT_PUBLIC_API_BASE_URL = 'https://api.example.test'
  globalThis.window = window
  globalThis.document = document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const { createRoot } = await import('react-dom/client')

  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  t.after(async () => {
    await act(() => root.unmount())
    await window.happyDOM.close()
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    delete globalThis.window
    delete globalThis.document
    delete process.env.NEXT_PUBLIC_API_BASE_URL
  })

  const deferred = Promise.withResolvers()
  let calls = 0
  t.mock.method(globalThis, 'fetch', () => {
    calls++
    return calls === 1 ? deferred.promise : Promise.resolve(Response.json({
      success: true, message: 'OK', data: { ticketId: 'd'.repeat(24) },
    }, { status: 201 }))
  })
  await act(() => root.render(<EnquiryForm />))
  const form = container.querySelector('form')
  const name = form.querySelector('[name="name"]')
  const email = form.querySelector('[name="email"]')
  const message = form.querySelector('[name="message"]')
  const button = form.querySelector('[type="submit"]')
  const status = form.querySelector('[role="status"]')
  const alert = form.querySelector('[role="alert"]')
  const submit = () => form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))

  await act(() => { submit() })
  assert.equal(calls, 0)
  assert.equal(name.getAttribute('aria-describedby'), 'enquiry-name-error')
  assert.equal(name.getAttribute('aria-invalid'), 'true')
  name.value = 'Example Visitor'
  email.value = 'visitor@example.test'
  message.value = 'Please send details.'

  await act(() => { submit(); submit() })
  assert.equal(calls, 1)
  assert.equal(button.disabled, true)
  assert.match(status.textContent, /Sending/)
  await act(() => deferred.resolve(Response.json({
    success: false, code: 'INVALID', fieldErrors: { email: 'Raw backend message' },
  }, { status: 400 })))
  assert.equal(button.disabled, false)
  assert.equal(name.value, 'Example Visitor')
  assert.equal(email.value, 'visitor@example.test')
  assert.equal(message.value, 'Please send details.')
  assert.equal(email.getAttribute('aria-invalid'), 'true')
  assert.match(alert.textContent, /Check your entries/)
  assert.doesNotMatch(form.textContent, /Raw backend message/)

  await act(() => { submit() })
  assert.equal(calls, 2)
  assert.equal(name.value, '')
  assert.equal(email.value, '')
  assert.equal(message.value, '')
  assert.match(status.textContent, /Enquiry received/)
})
