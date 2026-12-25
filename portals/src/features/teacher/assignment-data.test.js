import test from 'node:test'
import assert from 'node:assert/strict'
import { changedAssignmentFields, isAssignmentDate, parseAssignment, parseAssignmentPage, parseAssignmentSubmissions, validateAssignmentFields } from './assignment-data.js'
import { workflowFixtures as f } from './tests/response-fixtures.js'

test('assignment form validation matches create and patch field constraints', () => {
  const valid = {
    sectionId: f.cedar._id, subjectId: f.science._id, title: 'Task', description: 'Instructions',
    maxMarks: '100', dueDate: '2026-12-20', status: 'draft',
  }
  assert.deepEqual(validateAssignmentFields(valid), {})
  assert.equal(validateAssignmentFields({ ...valid, maxMarks: '0' }).maxMarks !== undefined, true)
  assert.equal(validateAssignmentFields({ ...valid, maxMarks: '1.5' }).maxMarks !== undefined, true)
  assert.equal(validateAssignmentFields({ ...valid, title: ' '.repeat(181) }).title !== undefined, true)
  assert.equal(validateAssignmentFields({ ...valid, dueDate: '2026-02-30' }).dueDate !== undefined, true)
  assert.deepEqual(validateAssignmentFields({ ...valid, status: undefined }, { includeScope: false }).status, undefined)
  assert.equal(isAssignmentDate('2028-02-29'), true)
  assert.equal(isAssignmentDate('2026-02-30'), false)
})

test('assignment list and submission readers reject malformed or duplicate records', () => {
  const record = f.assignment()
  assert.equal(parseAssignment(record), record)
  assert.deepEqual(parseAssignmentPage({
    data: [record], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
  }).rows, [record])
  assert.throws(() => parseAssignmentPage({
    data: [record, record], pagination: { page: 1, limit: 25, total: 2, totalPages: 1 },
  }), { code: 'INVALID_RESPONSE' })
  const submission = f.submission()
  assert.deepEqual(parseAssignmentSubmissions([submission], record._id), [submission])
  assert.throws(() => parseAssignmentSubmissions([{ ...submission, studentId: { ...submission.studentId, code: 'PRIVATE' } }], record._id),
    { code: 'INVALID_RESPONSE' })
})

test('patch generation includes only changed editable fields', () => {
  const current = f.assignment()
  assert.deepEqual(changedAssignmentFields(current, { ...current, title: 'Updated title', maxMarks: '100' }), { title: 'Updated title' })
})
