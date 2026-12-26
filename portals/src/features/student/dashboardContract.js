import { ApiError } from '../../shared/api/errors.js'

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value) => typeof value === 'string' && value.trim().length > 0
const finiteNumber = (value) => typeof value === 'number' && Number.isFinite(value)
const grades = new Set(['A+', 'A', 'B', 'C', 'F'])
const isoDate = (value) => {
  if (!text(value) || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function invalidResponse() {
  throw new ApiError('INVALID_RESPONSE')
}

export function validLatestResult(result) {
  if (!record(result)) return false
  const { name, subject, date, marksObtained, maxMarks, isAbsent, percentage, grade } = result
  if (!text(name) || (Object.hasOwn(result, 'subject') && !text(subject)) ||
      !isoDate(date) || typeof isAbsent !== 'boolean' || !grades.has(grade) ||
      !Number.isInteger(maxMarks) || maxMarks < 1 || maxMarks > 100_000_000 ||
      !Number.isSafeInteger(marksObtained) || marksObtained < 0 || marksObtained > maxMarks ||
      !finiteNumber(percentage) || percentage < 0 || percentage > 100) return false

  return !isAbsent || (marksObtained === 0 && percentage === 0 && grade === 'F')
}

export function validateStudentDashboard(value) {
  if (!record(value) || !text(value.name) || !text(value.section) || !text(value.rollNo) ||
      !(value.attendancePercent === null ||
        (finiteNumber(value.attendancePercent) && value.attendancePercent >= 0 && value.attendancePercent <= 100)) ||
      !Number.isInteger(value.assignments) || value.assignments < 0 ||
      !(value.latestResult === null || validLatestResult(value.latestResult))) invalidResponse()

  return value
}
