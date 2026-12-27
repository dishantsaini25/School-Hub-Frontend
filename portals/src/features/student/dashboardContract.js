import { ApiError } from '../../shared/api/errors.js'

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value) => typeof value === 'string' && value.trim().length > 0
const finiteNumber = (value) => typeof value === 'number' && Number.isFinite(value)
const isoDate = (value) => {
  if (!text(value) || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function invalidResponse() {
  throw new ApiError('INVALID_RESPONSE')
}

function gradeFor(percentage) {
  if (percentage >= 90) return 'A+'
  if (percentage >= 80) return 'A'
  if (percentage >= 60) return 'B'
  if (percentage >= 40) return 'C'
  return 'F'
}

export function validLatestResult(result) {
  if (!record(result)) return false
  const { name, subject, date, marksObtained, maxMarks, isAbsent, percentage, grade } = result
  if (!text(name) || (Object.hasOwn(result, 'subject') && !text(subject)) ||
      !isoDate(date) || typeof isAbsent !== 'boolean' ||
      !Number.isInteger(maxMarks) || maxMarks < 1 || maxMarks > 100_000_000 ||
      !Number.isSafeInteger(marksObtained) || marksObtained < 0 || marksObtained > maxMarks ||
      (isAbsent && marksObtained !== 0)) return false

  // The backend grades the rounded percentage, including at grade cutoffs.
  const expectedPercentage = isAbsent ? 0 : Math.round((marksObtained / maxMarks) * 10000) / 100
  return percentage === expectedPercentage && grade === gradeFor(expectedPercentage)
}

export function validateStudentDashboard(value) {
  if (!record(value) || !text(value.name) || !text(value.section) || !text(value.rollNo) ||
      !(value.attendancePercent === null ||
        (finiteNumber(value.attendancePercent) && value.attendancePercent >= 0 && value.attendancePercent <= 100)) ||
      !Number.isInteger(value.assignments) || value.assignments < 0 ||
      !(value.latestResult === null || validLatestResult(value.latestResult))) invalidResponse()

  return value
}
