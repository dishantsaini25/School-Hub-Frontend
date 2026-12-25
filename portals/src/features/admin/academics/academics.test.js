import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from '../../../shared/api/errors.js'
import { parseMasterList, parseMasterRecord, parseTeachers } from './api.js'
import { initialMasterValues, validateMasterForm } from './form.js'

const id = 'a'.repeat(24)
const otherId = 'b'.repeat(24)
const session = { _id: id, name: '2026–2027', startDate: '2026-04-01', endDate: '2027-03-31', isCurrent: true, archived: false }
const schoolClass = { _id: otherId, name: 'Grade 7', archived: false }
const section = {
  _id: 'c'.repeat(24), sessionId: id, classId: otherId, name: 'A', capacity: 30, classTeacherId: 'd'.repeat(24), archived: false,
}
const subject = { _id: 'e'.repeat(24), classId: otherId, name: 'Mathematics', code: 'MAT', archived: false }

test('parses backend-paginated academic master lists', () => {
  const parsed = parseMasterList({
    data: [session], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
  }, 'sessions')
  assert.deepEqual(parsed, { rows: [session], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } })
  assert.equal(parseMasterRecord('classes', schoolClass), schoolClass)
  assert.equal(parseMasterRecord('sections', section), section)
  assert.equal(parseMasterRecord('subjects', subject), subject)
})

test('accepts empty pages and pages made empty by concurrent archive activity', () => {
  assert.deepEqual(parseMasterList({
    data: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 0 },
  }, 'classes').rows, [])
  assert.deepEqual(parseMasterList({
    data: [], pagination: { page: 2, limit: 25, total: 1, totalPages: 1 },
  }, 'classes').rows, [])
})

test('validates teacher selections against the admin teacher contract', () => {
  const teachers = parseTeachers({
    data: [{ _id: id, name: 'Teacher One', role: 'teacher' }],
    pagination: { page: 1, limit: 100, total: 1, totalPages: 1 },
  })
  assert.deepEqual(teachers.rows, [{ _id: id, name: 'Teacher One' }])
  assert.throws(() => parseTeachers({
    data: [{ _id: id, name: 'Student One', role: 'student' }],
    pagination: { page: 1, limit: 100, total: 1, totalPages: 1 },
  }), { code: 'INVALID_RESPONSE' })
})

test('rejects malformed or duplicate list records and pagination metadata', () => {
  const validPage = { page: 1, limit: 25, total: 1, totalPages: 1 }
  for (const [kind, row] of [
    ['sessions', { ...session, isCurrent: 'true' }],
    ['classes', { ...schoolClass, name: '' }],
    ['sections', { ...section, capacity: 0 }],
    ['subjects', { ...subject, classId: 'bad-id' }],
  ]) {
    assert.throws(() => parseMasterList({ data: [row], pagination: validPage }, kind), (error) =>
      error instanceof ApiError && error.code === 'INVALID_RESPONSE')
  }
  assert.throws(() => parseMasterList({ data: [], pagination: { ...validPage, totalPages: 2 } }, 'classes'), {
    code: 'INVALID_RESPONSE',
  })
})

test('builds exact session create and edit values and validates date order', () => {
  const values = { name: ' 2026–2027 ', startDate: '2026-04-01', endDate: '2027-03-31', isCurrent: true }
  assert.deepEqual(validateMasterForm('sessions', values), {
    errors: {}, payload: { name: '2026–2027', startDate: '2026-04-01', endDate: '2027-03-31', isCurrent: true },
  })
  const invalid = validateMasterForm('sessions', { ...values, startDate: '2027-04-01' })
  assert.equal(invalid.errors.endDate, 'End date must be later than start date.')
  assert.equal(initialMasterValues('sessions', session).isCurrent, true)
})

test('validates section dependencies, class teacher and capacity bounds', () => {
  const values = { ...initialMasterValues('sections'), sessionId: id, classId: otherId, name: 'A', capacity: '30', classTeacherId: 'd'.repeat(24) }
  assert.deepEqual(validateMasterForm('sections', values).errors, {})
  assert.equal(validateMasterForm('sections', values).payload.capacity, 30)
  assert.ok(validateMasterForm('sections', { ...values, capacity: '1.5' }).errors.capacity)
  assert.ok(validateMasterForm('sections', { ...values, classTeacherId: '' }).errors.classTeacherId)
})

test('validates class-scoped subject fields and trims submitted text', () => {
  const values = { classId: otherId, name: ' Mathematics ', code: ' MAT ' }
  assert.deepEqual(validateMasterForm('subjects', values), {
    errors: {}, payload: { classId: otherId, name: 'Mathematics', code: 'MAT' },
  })
  assert.ok(validateMasterForm('subjects', { ...values, code: ' ' }).errors.code)
})
