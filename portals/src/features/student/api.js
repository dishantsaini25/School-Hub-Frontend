import { apiClient, store } from '../../app/store.js'
import { ApiError } from '../../shared/api/errors.js'
import { parseAssignments, parseCreatedSubmission, submissionPayload } from './assignmentContract.js'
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

function assertStudent(studentId) {
  const user = store.getState().auth.user
  if (user?.role !== 'student' || user.id !== studentId) throw new ApiError('STALE_SESSION')
}

export async function getStudentAssignments(studentId, { signal } = {}) {
  assertStudent(studentId)
  const { data } = await apiClient.get('/student/assignments', { signal })
  return parseAssignments(data, studentId)
}

export async function submitStudentAssignment(scope, text) {
  const { assignmentId, studentId } = scope
  const payload = submissionPayload(assignmentId, studentId, text)
  assertStudent(studentId)
  const { data } = await apiClient.post(`/student/assignments/${assignmentId}/submissions`, payload)
  return parseCreatedSubmission(data, scope, payload)
}
