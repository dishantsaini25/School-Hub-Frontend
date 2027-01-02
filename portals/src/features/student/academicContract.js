import { ApiError } from '../../shared/api/errors.js'
import { isId } from './assignmentContract.js'
import { validLatestResult } from './dashboardContract.js'

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isText = (value) => typeof value === 'string' && Boolean(value.trim())
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max
const statuses = new Set(['present', 'late', 'absent', 'leave'])
const leaveStatuses = new Set(['pending', 'approved', 'rejected'])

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

export function parseAcademicSessions(data, requestedPage, requestedLimit) {
  if (!isRecord(data)) invalid()
  const { currentSessionId, pagination } = data
  if (currentSessionId !== null && !isId(currentSessionId)) invalid()
  if (!isRecord(pagination)) invalid()
  const { page, limit, total, totalPages } = pagination
  if (page !== requestedPage || limit !== requestedLimit || !integer(page, 1, 10000) ||
      !integer(limit, 1, 50) || !integer(total, 0, Number.MAX_SAFE_INTEGER) ||
      totalPages !== Math.ceil(total / limit) || (total === 0 && currentSessionId !== null)) invalid()

  const sessions = activeRows(data.sessions, ({ _id, name, startDate, endDate, isCurrent }) => {
    if (!isText(name) || !isDate(startDate) || !isDate(endDate) || startDate >= endDate ||
        isCurrent !== (_id === currentSessionId)) invalid()
    return { _id, name, startDate, endDate, isCurrent }
  })
  if (sessions.length !== Math.min(limit, Math.max(0, total - (page - 1) * limit)) ||
      (totalPages === 1 && page === 1 && currentSessionId && !sessions.some(({ isCurrent }) => isCurrent))) invalid()
  return { currentSessionId, sessions, pagination: { page, limit, total, totalPages } }
}

export function parseLeaveHistory(response, requestedPage, requestedLimit) {
  if (!isRecord(response?.pagination)) invalid()
  const { page, limit, total, totalPages } = response.pagination
  if (page !== requestedPage || limit !== requestedLimit || !integer(page, 1, 10000) ||
      !integer(limit, 1, 50) || !integer(total, 0, Number.MAX_SAFE_INTEGER) ||
      totalPages !== Math.ceil(total / limit)) invalid()

  const rows = activeRows(response.data, ({ _id, fromDate, toDate, reason, status }) => {
    if (!isDate(fromDate) || !isDate(toDate) || fromDate > toDate || !isText(reason) || !leaveStatuses.has(status)) invalid()
    return { _id, fromDate, toDate, reason, status }
  })
  if (rows.length > limit) invalid()
  return { rows, pagination: { page, limit, total, totalPages } }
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

export function parseTeachers(data) {
  const teachers = new Map()
  let section
  activeRows(data, ({ sectionId, teacherId, subjectId }) => {
    if (!isId(sectionId) || (section && sectionId !== section)) invalid()
    section = sectionId
    const teacher = referenceName(teacherId)
    const subject = referenceName(subjectId)
    if (!teacher) return

    const id = teacherId._id
    const entry = teachers.get(id) ?? { id, name: teacher, subjects: new Map() }
    if (entry.name !== teacher) invalid()
    if (subject) entry.subjects.set(subjectId._id, subject)
    teachers.set(id, entry)
  })
  return [...teachers.values()].map(({ id, name, subjects }) => ({
    id, name, subjects: [...subjects.values()].sort((a, b) => a.localeCompare(b)),
  })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

export function parseResources(data) {
  return activeRows(data, ({ _id, sectionId, teacherId, subjectId, title, description, url }) => {
    if (![sectionId, teacherId, subjectId].every(isId) || !isText(title) || !isText(description) ||
        (url !== undefined && typeof url !== 'string')) invalid()
    let link = null
    if (url && URL.canParse(url)) {
      const parsed = new URL(url)
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) link = parsed.href
    }
    return { _id, sectionId, teacherId, subjectId, title, description, link }
  })
}

export function resourceSubjects(data) {
  const names = new Map()
  activeRows(data, ({ sectionId, teacherId, subjectId }) => {
    if (!isId(sectionId)) invalid()
    const name = referenceName(subjectId)
    if (referenceName(teacherId) && name) names.set(`${sectionId}/${teacherId._id}/${subjectId._id}`, name)
  })
  return names
}
