import { ApiError } from '../../shared/api/errors.js'
import { isId, isRecord } from './dashboard-data.js'

const invalidResponse = () => { throw new ApiError('INVALID_RESPONSE') }
const isText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max
const isInteger = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max

export function isAssignmentDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function validateAssignmentFields(value, { includeScope = true } = {}) {
  const errors = {}
  if (includeScope && !isId(value.sectionId)) errors.sectionId = 'Select an authorized section and subject.'
  if (includeScope && !isId(value.subjectId)) errors.subjectId = 'Select an authorized section and subject.'
  if (!isText(value.title, 180)) errors.title = 'Enter a title between 1 and 180 characters.'
  if (!isText(value.description, 2000)) errors.description = 'Enter a description between 1 and 2000 characters.'
  if (!isInteger(Number(value.maxMarks), 1, 100000000)) errors.maxMarks = 'Maximum marks must be a positive whole number up to 100000000.'
  if (!isAssignmentDate(value.dueDate)) errors.dueDate = 'Enter a valid calendar date.'
  if (includeScope && !['draft', 'published'].includes(value.status)) errors.status = 'Choose Draft or Published.'
  return errors
}

export function parseAssignment(row) {
  if (!isRecord(row) || !isId(row._id) || !isId(row.sectionId) || !isId(row.subjectId) || !isId(row.teacherId) ||
      !isText(row.title, 180) || !isText(row.description, 2000) || !isInteger(row.maxMarks, 1, 100000000) ||
      !isAssignmentDate(row.dueDate) || !['draft', 'published'].includes(row.status) || typeof row.archived !== 'boolean') {
    invalidResponse()
  }
  return row
}

export function parseAssignmentPage(response) {
  const pagination = response?.pagination
  if (!Array.isArray(response?.data) || !isRecord(pagination) ||
      ![pagination.page, pagination.limit, pagination.total, pagination.totalPages].every(Number.isSafeInteger) ||
      pagination.page < 1 || pagination.limit < 1 || pagination.limit > 100 || pagination.total < 0 ||
      pagination.totalPages !== Math.ceil(pagination.total / pagination.limit) || response.data.length > pagination.limit) {
    invalidResponse()
  }
  const rows = response.data.map(parseAssignment)
  if (new Set(rows.map(({ _id }) => _id)).size !== rows.length) invalidResponse()
  return { rows, pagination }
}

export function parseAssignmentSubmissions(data, assignmentId) {
  if (!Array.isArray(data)) invalidResponse()
  const ids = new Set()
  return data.map((row) => {
    if (!isRecord(row) || !isId(row._id) || ids.has(row._id) || row.assignmentId !== assignmentId ||
        !isRecord(row.studentId) || !isId(row.studentId._id) || !isText(row.studentId.name, 180) ||
        Object.keys(row.studentId).some((field) => !['_id', 'name'].includes(field)) ||
        typeof row.text !== 'string' || typeof row.isLate !== 'boolean' ||
        (row.marks !== undefined && !isInteger(row.marks, 0, Number.MAX_SAFE_INTEGER)) ||
        (row.feedback !== undefined && typeof row.feedback !== 'string')) invalidResponse()
    ids.add(row._id)
    return row
  })
}

export function validateGradingFields(marks, feedback, maxMarks) {
  const clean = typeof feedback === 'string' ? feedback.trim() : ''
  if (!Number.isSafeInteger(marks) || marks < 0 || marks > maxMarks || !clean || clean.length > 2000) {
    throw new ApiError('INVALID')
  }
  return { marks, feedback: clean }
}

export function parseGradedSubmission(data, submissionId, payload) {
  if (!isRecord(data) || data._id !== submissionId || !isId(data.assignmentId) || !isId(data.studentId) ||
      typeof data.text !== 'string' || typeof data.isLate !== 'boolean' || data.archived !== false ||
      !Number.isSafeInteger(data.marks) || data.marks < 0 || typeof data.feedback !== 'string' ||
      data.marks !== payload.marks || data.feedback !== payload.feedback) {
    invalidResponse()
  }
  return data
}

export function changedAssignmentFields(original, value) {
  const changes = {}
  for (const field of ['title', 'description', 'maxMarks', 'dueDate']) {
    const next = field === 'maxMarks' ? Number(value[field]) : value[field].trim()
    if (next !== original[field]) changes[field] = next
  }
  return changes
}
