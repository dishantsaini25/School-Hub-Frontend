import { ApiError } from '../../shared/api/errors.js'

export const studentIdPattern = /^[a-f0-9]{24}$/
export const attendanceStatuses = ['present', 'absent', 'late', 'leave']
export const isText = (value) => typeof value === 'string' && Boolean(value.trim())
export const isNonnegativeInteger = (value) => Number.isSafeInteger(value) && value >= 0
export const isPercentage = (value) => Number.isFinite(value) && value >= 0 && value <= 100

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isId = (value) => typeof value === 'string' && studentIdPattern.test(value)
const inRange = (value, min, max) => Number.isInteger(value) && value >= min && value <= max
function gradeForPercentage(percentage) {
  if (percentage >= 90) return 'A+'
  if (percentage >= 80) return 'A'
  if (percentage >= 60) return 'B'
  if (percentage >= 40) return 'C'
  return 'F'
}

export function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function parseResult(result) {
  if (!isRecord(result) || (result.published !== undefined && result.published !== true)) {
    throw new ApiError('INVALID_RESPONSE')
  }

  const fields = {
    name: isText,
    date: isCalendarDate,
    marksObtained: (value) => Number.isFinite(value) && value >= 0,
    maxMarks: (value) => inRange(value, 1, 100_000_000),
    isAbsent: (value) => typeof value === 'boolean',
    percentage: isPercentage,
  }

  const verified = {}
  for (const [field, validate] of Object.entries(fields)) {
    if (!validate(result[field])) throw new ApiError('INVALID_RESPONSE')
    verified[field] = result[field]
  }
  const { marksObtained, maxMarks, isAbsent, percentage } = verified
  const expectedPercentage = isAbsent ? 0 : Math.round((marksObtained / maxMarks) * 10000) / 100
  if (marksObtained > maxMarks || (isAbsent && marksObtained !== 0) ||
    percentage !== expectedPercentage || result.grade !== gradeForPercentage(expectedPercentage)) {
    throw new ApiError('INVALID_RESPONSE')
  }
  verified.grade = result.grade
  if (result.subject !== undefined) {
    if (!isText(result.subject)) throw new ApiError('INVALID_RESPONSE')
    verified.subject = result.subject
  }
  return verified
}

export function parseResults(data) {
  if (!Array.isArray(data)) throw new ApiError('INVALID_RESPONSE')
  return data.map(parseResult)
}

export function parseAttendance(data, studentId) {
  if (!isRecord(data) || !isNonnegativeInteger(data.days) ||
    (data.percentage !== null && !isPercentage(data.percentage)) || !Array.isArray(data.records)) {
    throw new ApiError('INVALID_RESPONSE')
  }

  const records = data.records.map((record) => {
    if (!isRecord(record) || !isId(record._id) || !isId(record.studentId) ||
      record.studentId !== studentId || !isCalendarDate(record.date) ||
      !inRange(record.period, 0, 8) || !attendanceStatuses.includes(record.status)) {
      throw new ApiError('INVALID_RESPONSE')
    }

    const { _id, date, period, status } = record
    return { _id, date, period, status }
  })
  return { days: data.days, percentage: data.percentage, records }
}

function populatedReference(reference) {
  if (reference === null) return null
  if (!isRecord(reference) || !isId(reference._id) || !isText(reference.name)) {
    throw new ApiError('INVALID_RESPONSE')
  }
  return { id: reference._id, name: reference.name }
}

export function parseTimetable(data) {
  if (!Array.isArray(data)) throw new ApiError('INVALID_RESPONSE')
  return data.map((slot) => {
    if (!isRecord(slot) || !isId(slot._id) || !inRange(slot.day, 1, 6) ||
      !inRange(slot.period, 1, 8) || !isText(slot.room)) {
      throw new ApiError('INVALID_RESPONSE')
    }
    const { _id, day, period, room } = slot
    return {
      _id, day, period, room,
      subject: populatedReference(slot.subjectId)?.name ?? null,
      teacher: populatedReference(slot.teacherId)?.name ?? null,
    }
  })
}

function activeAcademicRows(data) {
  if (!Array.isArray(data)) throw new ApiError('INVALID_RESPONSE')
  let sectionId
  return data.filter((row) => {
    if (!isRecord(row) || typeof row.archived !== 'boolean') throw new ApiError('INVALID_RESPONSE')
    if (row.archived) return false
    if (!isId(row._id) || !isId(row.sectionId) || (sectionId && sectionId !== row.sectionId)) {
      throw new ApiError('INVALID_RESPONSE')
    }
    sectionId = row.sectionId
    return true
  })
}

export function parseExaminations(data) {
  const ids = new Set()
  return activeAcademicRows(data).map(({ _id, name, date, maxMarks, published, subjectId }) => {
    if (ids.has(_id) || !isText(name) || !isCalendarDate(date) || !inRange(maxMarks, 1, 100_000_000) ||
      typeof published !== 'boolean') {
      throw new ApiError('INVALID_RESPONSE')
    }
    ids.add(_id)
    return { id: _id, name, date, maxMarks, published, subject: populatedReference(subjectId ?? null)?.name ?? null }
  })
}

export function parseTeacherAllocations(data) {
  const teachers = new Map()
  let hasUnavailableTeachers = false
  for (const row of activeAcademicRows(data)) {
    const teacher = populatedReference(row.teacherId ?? null)
    const subject = populatedReference(row.subjectId ?? null)
    if (!teacher) {
      hasUnavailableTeachers = true
      continue
    }
    const entry = teachers.get(teacher.id) ?? { ...teacher, subjects: new Map(), hasUnavailableSubject: false }
    if (entry.name !== teacher.name) throw new ApiError('INVALID_RESPONSE')
    if (subject) {
      const previous = entry.subjects.get(subject.id)
      if (previous && previous.name !== subject.name) throw new ApiError('INVALID_RESPONSE')
      entry.subjects.set(subject.id, subject)
    } else {
      entry.hasUnavailableSubject = true
    }
    teachers.set(teacher.id, entry)
  }
  return {
    hasUnavailableTeachers,
    teachers: [...teachers.values()].map((entry) => ({ ...entry, subjects: [...entry.subjects.values()] })),
  }
}
