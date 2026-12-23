import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from '../../shared/api/errors.js'
import { parseStudentProfile } from './profileContract.js'

const studentId = 'a'.repeat(24)
const sectionId = 'b'.repeat(24)
const sessionId = 'c'.repeat(24)

const profile = {
  student: { _id: studentId, name: 'Student One', email: 'student@school.test', role: 'student', code: 'DEMO-STUDENT-001' },
  enrollment: { _id: 'd'.repeat(24), studentId, sessionId, sectionId, rollNo: 'A-01' },
  section: {
    _id: sectionId, sessionId, classId: 'e'.repeat(24), classTeacherId: 'f'.repeat(24), name: 'A', capacity: 30,
  },
}

test('accepts and preserves only verified student, enrollment and section data', () => {
  assert.equal(parseStudentProfile(profile), profile)
  assert.equal(profile.enrollment.rollNo, 'A-01')
  assert.equal(profile.section.name, 'A')
})

test('accepts optional student code and phone only when valid', () => {
  const withoutOptionals = {
    ...profile,
    student: { _id: studentId, name: 'Student One', email: 'student@school.test', role: 'student' },
  }
  assert.equal(parseStudentProfile(withoutOptionals), withoutOptionals)
  assert.equal(parseStudentProfile({
    ...withoutOptionals, student: { ...withoutOptionals.student, phone: '9876543210' },
  }).student.phone, '9876543210')
})

test('rejects malformed or unsupported profile records', () => {
  const invalid = [
    { ...profile, student: { ...profile.student, role: 'admin' } },
    { ...profile, student: { ...profile.student, name: '' } },
    { ...profile, student: { ...profile.student, phone: '123' } },
    { ...profile, enrollment: { ...profile.enrollment, rollNo: '' } },
    { ...profile, enrollment: { ...profile.enrollment, sectionId: 'f'.repeat(24) } },
    { ...profile, section: { ...profile.section, capacity: 0 } },
    { ...profile, section: { ...profile.section, name: '' } },
    null,
  ]
  for (const value of invalid) {
    assert.throws(() => parseStudentProfile(value), (error) =>
      error instanceof ApiError && error.code === 'INVALID_RESPONSE')
  }
})
