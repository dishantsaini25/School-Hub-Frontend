import { ApiError } from '../../shared/api/errors.js'
import { isCalendarDate, isPercentage, isText, parseResults, studentIdPattern } from './academicData.js'

const isRecord = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const isId = (value) => typeof value === 'string' && studentIdPattern.test(value)
const statuses = ['pending', 'approved', 'rejected']

export function validateLeaveFields({ fromDate, toDate, reason }) {
  const fieldErrors = {}
  if (!isCalendarDate(fromDate)) fieldErrors.fromDate = 'Enter a valid start date.'
  if (!isCalendarDate(toDate)) fieldErrors.toDate = 'Enter a valid end date.'
  else if (!fieldErrors.fromDate && toDate < fromDate) fieldErrors.toDate = 'End date must be on or after the start date.'
  const text = typeof reason === 'string' ? reason.trim() : ''
  if (!text || text.length > 180) fieldErrors.reason = 'Enter a reason from 1 to 180 characters.'
  return { fieldErrors, body: { fromDate, toDate, reason: text } }
}

export function parseLeave(row, childId, parentId) {
  if (!isRecord(row) || !isId(row._id) || row.studentId !== childId || row.parentId !== parentId ||
    !isId(row.studentId) || !isId(row.parentId) || !isCalendarDate(row.fromDate) ||
    !isCalendarDate(row.toDate) || row.toDate < row.fromDate || !isText(row.reason) ||
    !statuses.includes(row.status) || (row.note != null && typeof row.note !== 'string')) {
    throw new ApiError('INVALID_RESPONSE')
  }
  const { _id, fromDate, toDate, reason, status, note, createdAt } = row
  const timestamp = typeof createdAt === 'string' ? Date.parse(createdAt) : NaN
  return {
    id: _id, studentId: childId, parentId, fromDate, toDate, reason, status, note: note ?? null,
    createdAt: Number.isFinite(timestamp) && new Date(timestamp).toISOString() === createdAt ? timestamp : null,
  }
}

export function parseLeaveHistory(data, childId, parentId) {
  if (!Array.isArray(data)) throw new ApiError('INVALID_RESPONSE')
  return data.map((row) => parseLeave(row, childId, parentId))
    .sort((a, b) => b.fromDate.localeCompare(a.fromDate) || b.id.localeCompare(a.id))
}

export function findRecordedLeave(history, attempt) {
  const { studentId, parentId, body, knownIds, startedAt } = attempt
  const matches = history.filter((row) => row.studentId === studentId && row.parentId === parentId &&
    !knownIds.has(row.id) && row.fromDate === body.fromDate && row.toDate === body.toDate && row.reason === body.reason)
  // An older row or a row without a server creation timestamp cannot confirm a new request.
  return matches.length === 1 && matches[0].createdAt > startedAt ? matches[0] : null
}

export function parseProgress(data) {
  if (!isRecord(data) || !Array.isArray(data.monthly)) throw new ApiError('INVALID_RESPONSE')
  const months = new Set()
  const monthly = data.monthly.map((row) => {
    if (!isRecord(row) || typeof row.month !== 'string' ||
      !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(row.month) || !isPercentage(row.percentage) ||
      months.has(row.month)) throw new ApiError('INVALID_RESPONSE')
    months.add(row.month)
    return { month: row.month, percentage: row.percentage }
  })
  return { results: parseResults(data.results), monthly }
}

export function parseChildAssignments(data, childId) {
  if (!Array.isArray(data)) throw new ApiError('INVALID_RESPONSE')
  return data.map((row) => {
    if (!isRecord(row) || !isId(row._id) || row.status !== 'published' ||
      !isText(row.title) || !isText(row.description) || !isCalendarDate(row.dueDate) ||
      !Number.isSafeInteger(row.maxMarks) || row.maxMarks < 1 || row.maxMarks > 100_000_000) {
      throw new ApiError('INVALID_RESPONSE')
    }
    const { submission } = row
    if (submission !== null && (!isRecord(submission) || submission.studentId !== childId ||
      !isId(submission.studentId) || submission.assignmentId !== row._id || typeof submission.isLate !== 'boolean' ||
      (submission.marks != null && (!Number.isSafeInteger(submission.marks) || submission.marks < 0 ||
        submission.marks > row.maxMarks)) ||
      (submission.feedback != null && typeof submission.feedback !== 'string'))) {
      throw new ApiError('INVALID_RESPONSE')
    }
    const { _id, title, description, dueDate, maxMarks } = row
    return {
      id: _id, title, description, dueDate, maxMarks,
      submission: submission && {
        isLate: submission.isLate, marks: submission.marks ?? null, feedback: submission.feedback ?? null,
      },
    }
  })
}
