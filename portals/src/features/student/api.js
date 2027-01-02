import { apiClient, store } from '../../app/store.js'
import { ApiError } from '../../shared/api/errors.js'
import { isId, parseAssignments, parseCreatedSubmission, submissionPayload } from './assignmentContract.js'
import { parseAcademicSessions, parseAttendance, parseTimetable, parseExams, parseLeaveHistory, parseResults, parseTeachers, parseResources, resourceSubjects } from './academicContract.js'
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

export async function getStudentAcademicSessions(studentId, page, signal) {
  assertStudent(studentId)
  const limit = 25
  const { data } = await apiClient.get('/student/academic-sessions', { params: { page, limit }, signal })
  assertStudent(studentId)
  return parseAcademicSessions(data, page, limit)
}

const academicReads = {
  attendance: parseAttendance, timetable: parseTimetable, exams: parseExams, results: parseResults, teachers: parseTeachers,
}

function academicOptions(signal, sessionId) {
  if (sessionId && !isId(sessionId)) throw new ApiError('INVALID')
  return { signal, ...(sessionId ? { params: { sessionId } } : {}) }
}

export async function getStudentLeaves(studentId, page, { signal, sessionId } = {}) {
  assertStudent(studentId)
  const options = academicOptions(signal, sessionId)
  const limit = 25
  const response = await apiClient.get('/student/leaves', { ...options, params: { page, limit, ...options.params } })
  assertStudent(studentId)
  return parseLeaveHistory(response, page, limit)
}

export async function getStudentAcademics(kind, studentId, signal, sessionId) {
  const parse = Object.hasOwn(academicReads, kind) && academicReads[kind]
  if (!parse) throw new ApiError('INVALID')
  assertStudent(studentId)
  const { data } = await apiClient.get(`/student/${kind}`, academicOptions(signal, sessionId))
  return parse(data, studentId)
}

export async function getStudentResources(studentId, signal, sessionId) {
  assertStudent(studentId)
  const options = academicOptions(signal, sessionId)
  const { data } = await apiClient.get('/student/resources', options)
  const resources = parseResources(data)
  if (!resources.length) return resources

  // The resource contract returns IDs. Use only the matching, scoped allocation for a label.
  const subjects = await apiClient.get('/student/teachers', options)
    .then(({ data }) => resourceSubjects(data)).catch((error) => {
      if ([401, 403].includes(error.status) || ['STALE_SESSION', 'CANCELLED', 'DISPLACED'].includes(error.code)) throw error
      return new Map()
    })
  if (signal.aborted) throw new ApiError('CANCELLED')
  return resources.map((row) => ({
    ...row, subject: subjects.get(`${row.sectionId}/${row.teacherId}/${row.subjectId}`),
  }))
}

export async function getStudentAssignments(studentId, { signal, sessionId } = {}) {
  assertStudent(studentId)
  const { data } = await apiClient.get('/student/assignments', academicOptions(signal, sessionId))
  return parseAssignments(data, studentId)
}

export async function submitStudentAssignment(scope, text) {
  const { assignmentId, studentId } = scope
  const payload = submissionPayload(assignmentId, studentId, text)
  assertStudent(studentId)
  const { data } = await apiClient.post(`/student/assignments/${assignmentId}/submissions`, payload)
  return parseCreatedSubmission(data, scope, payload)
}
