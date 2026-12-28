import { apiClient, store } from '../../app/store.js'
import { ApiError } from '../../shared/api/errors.js'
import { parseAssignments, parseCreatedSubmission, submissionPayload } from './assignmentContract.js'
import { parseAttendance, parseTimetable, parseExams, parseResults, parseTeachers } from './academicContract.js'
import { validateStudentDashboard } from './dashboardContract.js'
import { parseStudentProfile } from './profileContract.js'

export async function getStudentDashboard({ signal } = {}) {
  const { data } = await apiClient.get('/student/dashboard', { signal })
  return validateStudentDashboard(data)
}

export async function getStudentProfile(studentId, { signal } = {}) {
  assertStudent(studentId)
  const { data } = await apiClient.get('/student/profile', { signal })
  return parseStudentProfile(data, studentId)
}

function assertStudent(studentId) {
  const user = store.getState().auth.user
  if (user?.role !== 'student' || user.id !== studentId) throw new ApiError('STALE_SESSION')
}

const academicReads = {
  attendance: parseAttendance, timetable: parseTimetable, exams: parseExams, results: parseResults, teachers: parseTeachers,
}

export async function getStudentAcademics(kind, studentId, signal) {
  const parse = Object.hasOwn(academicReads, kind) && academicReads[kind]
  if (!parse) throw new ApiError('INVALID')
  assertStudent(studentId)
  const { data } = await apiClient.get(`/student/${kind}`, { signal })
  return parse(data, studentId)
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
