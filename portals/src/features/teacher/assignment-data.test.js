import test from 'node:test'
import assert from 'node:assert/strict'
import {
  changedAssignmentFields, clearAssignmentCreateRecovery, isAssignmentDate, parseAssignment, parseAssignmentPage,
  parseAssignmentSubmissions, persistAssignmentCreateRecovery, readAssignmentCreateRecovery, validateArchivedAssignment,
  validateCreatedAssignment, validateUpdatedAssignment, validateAssignmentFields,
} from './assignment-data.js'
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

test('assignment mutation responses must match expected identity, fields and lifecycle', () => {
  const current = f.assignment()
  const created = f.assignment({ _id: id(90), status: 'published' })
  const createPayload = { sectionId: created.sectionId, subjectId: created.subjectId, teacherId: f.teacherId,
    title: created.title, description: created.description, maxMarks: created.maxMarks, dueDate: created.dueDate, status: created.status }
  assert.deepEqual(validateCreatedAssignment(created, createPayload, f.teacherId), created)
  assert.throws(() => validateCreatedAssignment({ ...created, teacherId: f.otherTeacherId }, createPayload, f.teacherId),
    { code: 'INVALID_RESPONSE' })

  const updatePayload = { title: 'Updated title' }
  assert.deepEqual(validateUpdatedAssignment({ ...current, ...updatePayload }, current, updatePayload, f.teacherId),
    { ...current, ...updatePayload })
  assert.throws(() => validateUpdatedAssignment({ ...current, _id: id(92), ...updatePayload }, current, updatePayload, f.teacherId),
    { code: 'INVALID_RESPONSE' })
  assert.throws(() => validateUpdatedAssignment({ ...current, status: 'draft' }, current, { status: 'published' }, f.teacherId),
    { code: 'INVALID_RESPONSE' })

  const archived = { ...current, archived: true, archiveReason: 'Duplicate record' }
  assert.deepEqual(validateArchivedAssignment(archived, current, 'Duplicate record', f.teacherId), archived)
  assert.throws(() => validateArchivedAssignment({ ...archived, archived: false }, current, 'Duplicate record', f.teacherId),
    { code: 'INVALID_RESPONSE' })
  assert.throws(() => validateArchivedAssignment({ ...archived, _id: id(93) }, current, 'Duplicate record', f.teacherId),
    { code: 'INVALID_RESPONSE' })
})

test('assignment create recovery markers are actor-scoped and remain until explicit removal', () => {
  const values = new Map()
  const storage = {
    getItem(key) { return values.get(key) ?? null },
    setItem(key, value) { values.set(key, value) },
    removeItem(key) { values.delete(key) },
  }
  assert.equal(readAssignmentCreateRecovery(f.teacherId, storage), null)
  const marker = persistAssignmentCreateRecovery(f.teacherId, storage)
  assert.deepEqual(readAssignmentCreateRecovery(f.teacherId, storage), {
    kind: 'unresolved', marker, requiredAttempt: null,
  })
  assert.equal(readAssignmentCreateRecovery(f.otherTeacherId, storage), null)
  assert.equal(clearAssignmentCreateRecovery(f.teacherId, marker, storage), true)
  const next = persistAssignmentCreateRecovery(f.teacherId, storage)
  assert.notEqual(next.attemptId, marker.attemptId)
  assert.equal(clearAssignmentCreateRecovery(f.teacherId, marker, storage), false)
  assert.equal(readAssignmentCreateRecovery(f.teacherId, storage).marker.attemptId, next.attemptId)
  assert.equal(clearAssignmentCreateRecovery(f.teacherId, next, storage), true)
  assert.equal(readAssignmentCreateRecovery(f.teacherId, storage), null)
})

function id(number) { return number.toString(16).padStart(24, '0') }
