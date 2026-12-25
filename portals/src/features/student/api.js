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

function parseAssignments(data) {
  if (!Array.isArray(data)) throw new ApiError('INVALID_RESPONSE')
  return data.map((item) => {
    if (!item || typeof item !== 'object' || typeof item._id !== 'string' ||
      typeof item.title !== 'string' || typeof item.description !== 'string' ||
      typeof item.dueDate !== 'string' || !['published'].includes(item.status))
      throw new ApiError('INVALID_RESPONSE')
    if (item.submission !== null && (typeof item.submission !== 'object' || typeof item.submission.text !== 'string'))
      throw new ApiError('INVALID_RESPONSE')
    return item
  })
}

export async function getStudentAssignments({ signal } = {}) {
  const { data } = await apiClient.get('/student/assignments', { signal })
  return parseAssignments(data)
}

export async function submitStudentAssignment(id, text, { signal } = {}) {
  if (typeof id !== 'string' || typeof text !== 'string' || !text.trim()) throw new ApiError('INVALID_INPUT')
  const { data } = await apiClient.post(`/student/assignments/${encodeURIComponent(id)}/submissions`, { text: text.trim() }, { signal })
  if (!data || typeof data !== 'object' || typeof data._id !== 'string' || data.assignmentId !== id || data.text !== text.trim())
    throw new ApiError('INVALID_RESPONSE')
  return data
}
