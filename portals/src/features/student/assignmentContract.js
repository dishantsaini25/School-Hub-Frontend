import { ApiError } from '../../shared/api/errors.js'

export const submissionLimit = 2000
export const isId = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)
const isRecord = (value) => value && typeof value === 'object' && !Array.isArray(value)
const validText = (value, limit) => typeof value === 'string' && value.trim().length > 0 && value.length <= limit

function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function isOverdue(dueDate, now = Date.now()) {
  // Match the backend's school calendar. The due date itself is on time.
  return new Date(now + 330 * 60_000).toISOString().slice(0, 10) > dueDate
}

export function submissionPayload(assignmentId, studentId, input) {
  const text = typeof input === 'string' ? input.trim() : ''
  if (!isId(assignmentId) || !isId(studentId) || !validText(text, submissionLimit))
    throw new ApiError('INVALID', { definitive: true })
  return { text }
}

function parseSubmission(value, { assignmentId, studentId, maxMarks }) {
  if (!isRecord(value) || !isId(value._id) || !isId(value.assignmentId) ||
      value.assignmentId !== assignmentId || !isId(value.studentId) || value.studentId !== studentId ||
      !validText(value.text, submissionLimit) || typeof value.isLate !== 'boolean' || value.archived === true ||
      (value.marks !== undefined && (!Number.isSafeInteger(value.marks) ||
        value.marks < 0 || value.marks > maxMarks)) ||
      (value.feedback !== undefined && !validText(value.feedback, submissionLimit))) {
    throw new ApiError('INVALID_RESPONSE')
  }
  const { _id, text, isLate, marks, feedback } = value
  return { _id, text, isLate, marks, feedback }
}

export function parseCreatedSubmission(value, scope, payload) {
  const result = parseSubmission(value, scope)
  if (result.text !== payload.text || result.marks !== undefined || result.feedback !== undefined)
    throw new ApiError('INVALID_RESPONSE')
  return result
}

export function parseAssignments(data, studentId) {
  if (!Array.isArray(data) || !isId(studentId)) throw new ApiError('INVALID_RESPONSE')
  const ids = new Set()
  return data.map((item) => {
    if (!isRecord(item) || !isId(item._id) || ids.has(item._id) ||
        !validText(item.title, 180) || !validText(item.description, submissionLimit) ||
        !isCalendarDate(item.dueDate) || !Number.isSafeInteger(item.maxMarks) ||
        item.maxMarks < 1 || item.maxMarks > 100_000_000 || item.status !== 'published' || item.archived === true)
      throw new ApiError('INVALID_RESPONSE')

    const { _id, title, description, dueDate, maxMarks } = item
    ids.add(_id)
    const submission = item.submission === null ? null :
      parseSubmission(item.submission, { assignmentId: _id, studentId, maxMarks })
    return { _id, title, description, dueDate, maxMarks, submission }
  })
}
