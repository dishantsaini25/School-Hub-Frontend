import assert from 'node:assert/strict'
import test from 'node:test'
import { createEnquirySubmission, validateEnquiry } from '../lib/enquiry.js'

const values = { name: ' Example Visitor ', email: 'VISITOR@example.test', message: ' Please send details. ' }

test('validates required fields, formats, and each field length', () => {
  const blank = validateEnquiry({ name: '  ', email: '', message: '  ' })
  assert.deepEqual(Object.keys(blank.errors), ['name', 'email', 'message'])
  const long = validateEnquiry({ name: 'x'.repeat(181), email: 'x'.repeat(156) + '@a.test', message: 'x'.repeat(2001) })
  assert.deepEqual(Object.keys(long.errors), ['name', 'email', 'message'])
  assert.ok(validateEnquiry({ ...values, email: 'invalid@' }).errors.email)
  assert.deepEqual(validateEnquiry(values), {
    body: { name: 'Example Visitor', email: 'visitor@example.test', message: 'Please send details.' },
    errors: {},
  })
})

test('prevents simultaneous submits and waits in pending until the request resolves', async () => {
  const states = []
  const deferred = Promise.withResolvers()
  let calls = 0
  const submission = createEnquirySubmission(body => {
    calls++
    assert.equal(body.name, 'Example Visitor')
    return deferred.promise
  })
  const first = submission.submit(values, state => states.push(state.kind))
  await submission.submit(values, () => assert.fail('Duplicate submission'))
  assert.deepEqual(states, ['pending'])
  deferred.resolve({ kind: 'success', ticketId: 'b'.repeat(24) })
  await first
  assert.deepEqual(states, ['pending', 'success'])
  assert.equal(calls, 1)
})

test('holds later submissions after an uncertain response until acknowledged', async () => {
  let calls = 0
  const states = []
  const update = state => states.push(state.kind)
  const submission = createEnquirySubmission(async () => {
    calls++
    return { kind: 'uncertain' }
  })
  await submission.submit(values, update)
  await submission.submit(values, update)
  assert.deepEqual(states, ['pending', 'uncertain'])
  assert.equal(calls, 1)
  submission.acknowledge()
  assert.equal(calls, 1)
  await submission.submit(values, update)
  assert.equal(calls, 2)
  assert.equal(values.message, ' Please send details. ')
})
