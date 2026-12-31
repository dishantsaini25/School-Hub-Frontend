import assert from 'node:assert/strict'
import test from 'node:test'
import { enrollmentEligible, enrollmentInput, sectionMatches } from './enrollmentApi.js'

const row = { _id: '1'.repeat(24), sessionId: '2'.repeat(24), classId: '3'.repeat(24), status: 'approved', archived: false }
const sectionId = '4'.repeat(24)
const base = { sectionId, rollNo: ' R-1 ', studentEmail: 'STUDENT@school.test',
  studentPassword: 'x'.repeat(12), parentPassword: 'é'.repeat(36) }

test('enrollment input enforces exact fields, characters and UTF-8 bytes', () => {
  const { body, errors } = enrollmentInput({ ...base, unrelated: true })
  assert.deepEqual(errors, {})
  assert.deepEqual(body, { ...base, rollNo: 'R-1', studentEmail: 'student@school.test' })
  assert.ok(enrollmentInput({ ...base, studentPassword: 'x'.repeat(11) }).errors.studentPassword)
  assert.ok(enrollmentInput({ ...base, parentPassword: 'é'.repeat(37) }).errors.parentPassword)
  assert.deepEqual(Object.keys(enrollmentInput({ sectionId: '', rollNo: ' ', studentEmail: '', studentPassword: '', parentPassword: '' }).errors),
    ['sectionId', 'rollNo', 'studentEmail', 'studentPassword', 'parentPassword'])
})

test('eligibility and sections require active scoped records and paid invoice evidence', () => {
  assert.equal(enrollmentEligible(row, { state: 'paid' }), true)
  for (const state of ['unpaid', 'archived', 'unavailable', 'conflicting']) assert.equal(enrollmentEligible(row, { state }), false)
  assert.equal(enrollmentEligible({ ...row, status: 'enrolled' }, { state: 'paid' }), false)
  const section = { _id: sectionId, sessionId: row.sessionId, classId: row.classId, archived: false }
  assert.equal(sectionMatches(section, row), true)
  assert.equal(sectionMatches({ ...section, archived: true }, row), false)
  assert.equal(sectionMatches({ ...section, classId: sectionId }, row), false)
})
