import assert from 'node:assert/strict'
import test from 'node:test'
import { createEnquirySubmission, validateEnquiry } from '../lib/enquiry.js'

const values = { name: ' Example Visitor ', email: 'VISITOR@example.test', message: ' Please send details. ' }

test('rejected retries show feedback while keeping the original proof for receipt recovery', async () => {
  let stored
  const calls = []
  const states = []
  const update = state => states.push(state)
  const responses = [{ kind: 'uncertain' }, { kind: 'invalid', fields: ['message'] }, { kind: 'rate-limit' },
    { kind: 'uncertain', feedback: 'rejected' }, { kind: 'uncertain' }]
  const submission = createEnquirySubmission(async (body, { proof }) => {
    calls.push({ body, proof })
    return responses.shift()
  }, {
    storage: () => ({ setItem: (_, value) => { stored = value }, removeItem: () => { stored = undefined } }),
    recover: async proof => {
      assert.deepEqual(proof, calls[0].proof)
      return { kind: 'success', ticketId: '3'.repeat(24) }
    },
  })
  await submission.submit(values, update)
  const original = stored
  for (const feedback of ['invalid', 'rate-limit', 'rejected', undefined]) {
    await submission.retry(update)
    assert.equal(states.at(-1).kind, 'uncertain')
    assert.equal(states.at(-1).feedback, feedback)
    if (feedback === 'invalid') assert.deepEqual(states.at(-1).fields, ['message'])
    assert.equal(stored, original)
    assert.equal(submission.hasPending(), true)
    assert.equal(submission.canRetry(), true)
    assert.deepEqual(calls.at(-1), calls[0])
  }
  assert.deepEqual(JSON.parse(original), calls[0].proof)
  await submission.check(update)
  assert.equal(states.at(-1).kind, 'success')
  assert.equal(stored, undefined)
  assert.equal(calls.length, 5)
})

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

test('keeps only proof keys for a reload and retries the same normalized payload while mounted', async () => {
  const stored = new Map()
  const storage = () => ({
    getItem: key => stored.get(key),
    setItem: (key, value) => stored.set(key, value),
    removeItem: key => stored.delete(key),
  })
  const requests = []
  const submission = createEnquirySubmission(async (body, options) => {
    requests.push({ body, proof: options.proof })
    return { kind: 'uncertain' }
  }, { storage })
  await submission.submit(values, () => {})
  await submission.retry(() => {})
  assert.deepEqual(requests[0], requests[1])
  assert.ok(!JSON.stringify([...stored.values()]).includes('visitor@example.test'))
  const next = createEnquirySubmission(() => assert.fail('Reload cannot issue a new write'), {
    storage, recover: async proof => {
      assert.deepEqual(proof, requests[0].proof)
      return { kind: 'success', ticketId: '1'.repeat(24) }
    },
  })
  assert.equal(next.hasPending(), true)
  assert.equal(next.canRetry(), false)
  await next.submit(values, () => assert.fail('Unresolved submission was cleared'))
  await next.check(() => {})
  assert.equal(stored.size, 0)
})

test('expired recovery stays blocked until dismissal and never starts a fresh write', async () => {
  let now = 100
  let saved
  const sent = []
  const recover = () => assert.fail('Expired proof must not reach receipt recovery')
  const storage = () => ({ getItem: () => saved, setItem: (_key, value) => { saved = value },
    removeItem: () => { saved = undefined } })
  const send = async (_body, { proof }) => {
    sent.push(proof)
    return { kind: 'uncertain' }
  }
  const options = { recover, storage, clock: () => now }
  const submission = createEnquirySubmission(send, options)
  await submission.submit(values, () => {})
  now = sent[0].expiresAt
  const outcomes = []
  submission.check((result) => outcomes.push(result))
  assert.deepEqual(outcomes, [{ kind: 'expired' }])
  assert.equal(submission.hasPending(), true)
  assert.equal(submission.canRetry(), false)
  await submission.submit(values, () => assert.fail('Must explicitly dismiss the expired enquiry'))
  const reloaded = createEnquirySubmission(send, options)
  assert.equal(reloaded.hasPending(), true)
  reloaded.check((result) => outcomes.push(result))
  assert.deepEqual(outcomes.at(-1), { kind: 'expired' })
  await reloaded.submit(values, () => assert.fail('Reload cannot bypass dismissal'))
  assert.equal(sent.length, 1)
  reloaded.acknowledge()
  assert.equal(reloaded.hasPending(), false)
  assert.equal(sent.length, 1)
  await reloaded.submit(values, () => {})
  assert.equal(sent.length, 2)
  assert.notEqual(sent[0].key, sent[1].key)
})
