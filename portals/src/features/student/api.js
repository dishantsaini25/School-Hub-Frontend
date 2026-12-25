import { apiClient } from '../../app/store.js'
import { ApiError } from '../../shared/api/errors.js'
import { validateStudentDashboard } from './dashboardContract.js'
import { parseStudentProfile } from './profileContract.js'

export async function getStudentDashboard({ signal } = {}) {
  const { data } = await apiClient.get('/student/dashboard', { signal })
  return validateStudentDashboard(data)
}

export async function getStudentProfile({ signal } = {}) {
  const { data } = await apiClient.get('/student/profile', { signal })
  return parseStudentProfile(data)
}

const idPattern = /^[a-f0-9]{24}$/
const datePattern = /^\d{4}-\d{2}-\d{2}$/

export function parseAssignments(data) {
  if (!Array.isArray(data)) throw new ApiError('INVALID_RESPONSE')
  const ids = new Set()
  return data.map((item) => {
    if (!item || typeof item !== 'object' || !idPattern.test(item._id) || ids.has(item._id) ||
      typeof item.title !== 'string' || typeof item.description !== 'string' ||
      typeof item.dueDate !== 'string' || !datePattern.test(item.dueDate) ||
      !Number.isInteger(item.maxMarks) || item.maxMarks < 1 || item.maxMarks > 100000000 ||
      item.status !== 'published')
      throw new ApiError('INVALID_RESPONSE')
    ids.add(item._id)
    const submission = item.submission
    if (submission !== null && (typeof submission !== 'object' || !idPattern.test(submission._id) ||
      submission.assignmentId !== item._id || typeof submission.studentId !== 'string' ||
      typeof submission.text !== 'string' || submission.text.length < 1 || submission.text.length > 2000 ||
      (submission.marks !== undefined && (!Number.isSafeInteger(submission.marks) || submission.marks < 0 || submission.marks > item.maxMarks)) ||
      (submission.feedback !== undefined && (typeof submission.feedback !== 'string' || submission.feedback.length < 1 || submission.feedback.length > 2000))))
      throw new ApiError('INVALID_RESPONSE')
    return item
  })
}

export async function getStudentAssignments({ signal } = {}) {
  const { data } = await apiClient.get('/student/assignments', { signal })
  return parseAssignments(data)
}

export async function submitStudentAssignment(id, text, { signal } = {}) {
  if (!idPattern.test(id) || typeof text !== 'string' || !text.trim() || text.trim().length > 2000) throw new ApiError('INVALID_INPUT')
  const { data } = await apiClient.post(`/student/assignments/${encodeURIComponent(id)}/submissions`, { text: text.trim() }, { signal })
  if (!data || typeof data !== 'object' || typeof data._id !== 'string' || data.assignmentId !== id || data.text !== text.trim())
    throw new ApiError('INVALID_RESPONSE')
  return data
}
