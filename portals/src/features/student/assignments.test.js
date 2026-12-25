import test from 'node:test'
import assert from 'node:assert/strict'
import { parseAssignments } from './api.js'

const id = '507f1f77bcf86cd799439011'
const student = '507f1f77bcf86cd799439012'
const assignment = { _id: id, title: 'Essay', description: 'Write an essay', maxMarks: 20, dueDate: '2026-12-31', status: 'published', submission: null }

test('accepts published assignments and late eligible records', () => {
  assert.equal(parseAssignments([assignment])[0].dueDate, '2026-12-31')
})

test('accepts a graded and an ungraded submission', () => {
  const rows = parseAssignments([
    { ...assignment, submission: { _id: '507f1f77bcf86cd799439013', assignmentId: id, studentId: student, text: 'answer' } },
    { ...assignment, _id: '507f1f77bcf86cd799439014', submission: { _id: '507f1f77bcf86cd799439015', assignmentId: '507f1f77bcf86cd799439014', studentId: student, text: 'answer', marks: 20, feedback: 'Good' } },
  ])
  assert.equal(rows[1].submission.marks, 20)
})

test('rejects malformed, duplicate and oversized assignment data', () => {
  assert.throws(() => parseAssignments([{ ...assignment, _id: 'bad' }]), { code: 'INVALID_RESPONSE' })
  assert.throws(() => parseAssignments([assignment, assignment]), { code: 'INVALID_RESPONSE' })
  assert.throws(() => parseAssignments([{ ...assignment, maxMarks: 1.5 }]), { code: 'INVALID_RESPONSE' })
  assert.throws(() => parseAssignments([{ ...assignment, submission: { _id: id, assignmentId: id, studentId: student, text: 'x'.repeat(2001) } }]), { code: 'INVALID_RESPONSE' })
})
