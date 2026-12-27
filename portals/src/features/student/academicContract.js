import { ApiError } from '../../shared/api/errors.js'
import { isId } from './assignmentContract.js'
import { validLatestResult } from './dashboardContract.js'

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isText = (value) => typeof value === 'string' && Boolean(value.trim())
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max
const statuses = new Set(['present', 'late', 'absent', 'leave'])

function invalid() {
  throw new ApiError('INVALID_RESPONSE')
}

function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function activeRows(data, parse) {
  if (!Array.isArray(data)) invalid()
  const seen = new Set()
  return data.map((row) => {
    if (!isRecord(row) || !isId(row._id) || seen.has(row._id) || row.archived === true) invalid()
    seen.add(row._id)
    return parse(row)
  })
}

export function attendanceSummary(records) {
  const daily = records.filter(({ period }) => period === 0)
  const attended = daily.filter(({ status }) => status === 'present' || status === 'late').length
  return {
    days: daily.length,
    attended,
    percentage: daily.length ? Math.round((attended / daily.length) * 10000) / 100 : null,
  }
}

export function parseAttendance(data, studentId) {
  if (!isRecord(data) || !isId(studentId)) invalid()
  const records = activeRows(data.records, ({ _id, studentId: owner, date, period, status }) => {
    if (owner !== studentId || !isDate(date) || !integer(period, 0, 8) || !statuses.has(status)) invalid()
    return { _id, date, period, status }
  }).sort((a, b) => b.date.localeCompare(a.date) || a.period - b.period)
  const summary = attendanceSummary(records)
  if (data.days !== summary.days || data.percentage !== summary.percentage) invalid()
  return { records, summary }
}

function referenceName(reference) {
  if (reference === null) return null
  if (!isRecord(reference) || !isId(reference._id) || !isText(reference.name)) invalid()
  return reference.name
}

export function parseTimetable(data) {
  return activeRows(data, ({ _id, day, period, room, subjectId, teacherId }) => {
    if (!integer(day, 1, 6) || !integer(period, 1, 8) || !isText(room)) invalid()
    return { _id, day, period, room, subject: referenceName(subjectId), teacher: referenceName(teacherId) }
  }).sort((a, b) => a.day - b.day || a.period - b.period)
}

export function parseExams(data) {
  return activeRows(data, ({ _id, name, subjectId, date, maxMarks, published }) => {
    if (!isText(name) || !isDate(date) || !integer(maxMarks, 1, 100_000_000) ||
        typeof published !== 'boolean') invalid()
    return { _id, name, subject: referenceName(subjectId), date, maxMarks, published }
  }).sort((a, b) => a.date.localeCompare(b.date))
}

export function parseResults(data) {
  if (!Array.isArray(data)) invalid()
  return data.map((value) => {
    if (!validLatestResult(value) || value.published === false) invalid()
    const { name, subject, date, marksObtained, maxMarks, isAbsent, percentage, grade } = value
    return { name, subject, date, marksObtained, maxMarks, isAbsent, percentage, grade }
  })
}
