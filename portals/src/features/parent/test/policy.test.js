import assert from 'node:assert/strict'
import test from 'node:test'
import { queryParentPolicy } from '../api.js'
import { parsePolicyResponse, validatePolicyQuestion } from '../policyData.js'

const docId = '500000000000000000000001'
const answer = 'The library is open on school days.'
const source = { docId, title: 'Library guide', excerpt: answer }
const grounded = { answer, grounded: true, sources: [source] }
const fallback = { answer: 'No verified information. Please contact the school office.', grounded: false, sources: [] }

test('policy questions follow the trimmed 3–500 character contract', () => {
  assert.equal(validatePolicyQuestion('  abc \n'), 'abc')
  assert.equal(validatePolicyQuestion(' ' + 'a'.repeat(500)), 'a'.repeat(500))
  for (const value of [null, 12, '  ', ' ab ', 'a'.repeat(501)]) {
    assert.throws(() => validatePolicyQuestion(value), { code: 'INVALID' })
  }
})

test('anonymous-text screening rejects the backend prohibited patterns', () => {
  for (const value of ['Reply to me@example.invalid', 'Lookup 12345678', 'Check ROLL\n NO', 'Find student id', 'Show marks',
    'What is the attendance?', 'Find payment id']) {
    assert.throws(() => validatePolicyQuestion(value), { code: 'INVALID' })
  }
  assert.equal(validatePolicyQuestion('Library hours for the 2027 term?'), 'Library hours for the 2027 term?')
})

test('the API rejects a bad question before entering the authenticated transport', async () => {
  await assert.rejects(queryParentPolicy(' ab '), {
    code: 'INVALID', fieldErrors: { question: 'Enter a question between 3 and 500 characters.' },
  })
})

test('accepts the backend verified quote and the exact no-answer response', () => {
  assert.deepEqual(parsePolicyResponse(grounded), grounded)
  assert.deepEqual(parsePolicyResponse(fallback), fallback)
})

test('preserves source and answer text for React to render literally', () => {
  const quote = '<strong>Library policy</strong>'
  const data = { answer: quote, grounded: true, sources: [{ ...source, excerpt: quote }] }
  assert.equal(parsePolicyResponse(data).sources[0].excerpt, quote)
})

test('rejects malformed responses, ungrounded sources and inconsistent quotations', () => {
  for (const value of [
    null, ['answer'], { ...grounded, extra: 'private' }, { ...grounded, grounded: 'true' },
    { ...grounded, answer: ' abc ' }, { ...grounded, answer: 'abc' }, { ...grounded, sources: [] },
    { ...grounded, sources: [source, source] }, { ...grounded, sources: [{}] },
    { ...grounded, sources: [{ ...source, docId: 'invalid' }] },
    { ...grounded, sources: [{ ...source, title: '   ' }] },
    { ...grounded, sources: [{ ...source, excerpt: 'Different quotation.' }] },
    { ...grounded, sources: [{ ...source, url: 'https://example.invalid/' }] },
    { ...fallback, sources: [source] }, { ...fallback, answer: 'Unverified claim.' },
  ]) {
    assert.throws(() => parsePolicyResponse(value), { code: 'INVALID_RESPONSE' })
  }
})
