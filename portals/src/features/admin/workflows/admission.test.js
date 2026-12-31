import assert from 'node:assert/strict'
import test from 'node:test'
import { applicationDetails, canReview, decisionBody, decisionEvidence, invoiceEvidence } from './admissionApi.js'

const id = '1'.repeat(24)
const row = { _id: id, status: 'submitted', archived: false, studentName: 'Student', guardianName: 'Guardian',
  classId: '2'.repeat(24), sessionId: '3'.repeat(24) }

test('decision payload is strict, trimmed and bounded and details require an exact ID', () => {
  assert.deepEqual(decisionBody('rejected', '  Review  '), { status: 'rejected', note: 'Review' })
  assert.equal(decisionBody('enrolled', 'Review'), null)
  assert.equal(decisionBody('approved', 'x'.repeat(181)), null)
  assert.throws(() => applicationDetails(row, '4'.repeat(24)), { code: 'INVALID_RESPONSE' })
  assert.equal(canReview(row), true)
  assert.equal(canReview({ ...row, archived: true }), false)
})

test('invoice states and decision reconciliation remain independent from approval', () => {
  const invoice = { _id: '4'.repeat(24), applicationId: id, head: 'Admission', amountPaise: 500000,
    archived: false, paid: false }
  assert.equal(invoiceEvidence([], 0, id).state, 'unavailable')
  assert.equal(invoiceEvidence([invoice], 1, id).state, 'unpaid')
  assert.equal(invoiceEvidence([{ ...invoice, paid: true }], 1, id).state, 'paid')
  assert.equal(invoiceEvidence([{ ...invoice, archived: true }], 1, id).state, 'archived')
  assert.equal(invoiceEvidence([invoice, invoice], 2, id).state, 'conflicting')
  assert.match(decisionEvidence(row, null, 'approved'), /Unchanged/)
  assert.match(decisionEvidence({ ...row, status: 'approved' }, { state: 'unavailable' }, 'approved'), /unavailable/)
  assert.match(decisionEvidence({ ...row, status: 'approved' }, { state: 'unpaid' }, 'approved'), /Matching/)
  assert.match(decisionEvidence({ ...row, status: 'rejected' }, null, 'approved'), /Conflicting/)
})
