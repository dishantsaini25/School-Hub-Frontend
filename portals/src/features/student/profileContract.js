import { ApiError } from '../../shared/api/errors.js'

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const id = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)
const text = (value) => typeof value === 'string' && value.trim().length > 0

export function parseStudentProfile(value, studentId) {
  if (!record(value) || !record(value.student) || !record(value.enrollment) || !record(value.section)) {
    throw new ApiError('INVALID_RESPONSE')
  }
  const { student, enrollment, section } = value
  if (!id(student._id) || student._id !== studentId || !text(student.name) ||
      !text(student.email) || student.role !== 'student' ||
      (Object.hasOwn(student, 'code') && !text(student.code)) ||
      (Object.hasOwn(student, 'phone') && !/^\d{10}$/.test(student.phone)) ||
      !id(enrollment._id) || enrollment.studentId !== studentId ||
      !text(enrollment.rollNo) || !id(enrollment.sessionId) ||
      !id(enrollment.sectionId) || enrollment.sectionId !== section._id ||
      !id(section._id) || !text(section.name) || enrollment.sessionId !== section.sessionId ||
      !Number.isInteger(section.capacity) || section.capacity < 1 || section.capacity > 100_000_000) {
    throw new ApiError('INVALID_RESPONSE')
  }
  return value
}
