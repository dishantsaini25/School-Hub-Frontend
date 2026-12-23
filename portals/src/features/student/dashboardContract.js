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

function validLatestResult(result) {
  if (!record(result) || !text(result.name) || !text(result.subject) ||
      !finiteNumber(result.marksObtained) || result.marksObtained < 0 ||
      !finiteNumber(result.maxMarks) || result.maxMarks <= 0 ||
      !finiteNumber(result.percentage) || result.percentage < 0 || result.percentage > 100) return false

  if (Object.hasOwn(result, 'grade') && !text(result.grade)) return false
  if (Object.hasOwn(result, 'date') && !isoDate(result.date)) return false
  if (Object.hasOwn(result, 'isAbsent') && typeof result.isAbsent !== 'boolean') return false
  return true
}

export function validateStudentDashboard(value) {
  if (!record(value) || !text(value.name) || !text(value.section) || !text(value.rollNo) ||
      !(value.attendancePercent === null ||
        (finiteNumber(value.attendancePercent) && value.attendancePercent >= 0 && value.attendancePercent <= 100)) ||
      !Number.isInteger(value.assignments) || value.assignments < 0 ||
      !(value.latestResult === null || validLatestResult(value.latestResult))) invalidResponse()

  return value
}
