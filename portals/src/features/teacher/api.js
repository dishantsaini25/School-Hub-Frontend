import { apiClient } from '../../app/store.js'
import { parseAllocations, parseDashboardCounts } from './dashboard-data.js'
import { parseClassTeacherSections, parsePublicClasses } from './academic-data.js'
import { parseAttendance, parseRoster, validateCorrectedAttendance, validateCreatedAttendance } from './attendance-data.js'
import { parseTimetable } from './timetable-data.js'
import {
  parseAssignment, parseAssignmentPage, parseAssignmentSubmissions, parseGradedSubmission, validateArchivedAssignment,
  validateCreatedAssignment, validateGradingFields, validateUpdatedAssignment,
} from './assignment-data.js'
import { parseExams, parseMarks, validateCorrectedMark, validateCreatedMarks } from './marks-data.js'

export async function readDashboard(signal) {
  const { data } = await apiClient.get('/teacher/dashboard', { signal })
  return parseDashboardCounts(data)
}

export async function readClasses(signal) {
  const { data } = await apiClient.get('/teacher/classes', { signal })
  return parseAllocations(data)
}

export async function readClassNames(signal) {
  const { data } = await apiClient.get('/public/classes', { signal })
  return parsePublicClasses(data)
}

export async function readClassTeacherSections(signal) {
  const { data } = await apiClient.get('/teacher/class-teacher-sections', { signal })
  return parseClassTeacherSections(data)
}

export async function readRoster({ classId, sectionId, subjectId, period }, signal) {
  const { data } = await apiClient.get(`/teacher/classes/${classId}/students`, {
    params: period === 0 ? { sectionId, mode: 'daily' } : { sectionId, subjectId }, signal,
  })
  return parseRoster(data, sectionId)
}

export async function readAttendance(signal) {
  const { data } = await apiClient.get('/teacher/attendance', { signal })
  return parseAttendance(data)
}

export async function createAttendance(payload) {
  const { data } = await apiClient.post('/teacher/attendance/bulk', payload)
  return validateCreatedAttendance(data, payload)
}

export async function correctAttendance(record, payload) {
  const { data } = await apiClient.patch(`/teacher/attendance/${record._id}`, payload)
  return validateCorrectedAttendance(data, record, payload)
}

export async function readTimetable(signal) {
  const { data } = await apiClient.get('/teacher/timetable', { signal })
  return parseTimetable(data)
}

export async function readAssignments({ page = 1, limit = 25 } = {}, signal) {
  return parseAssignmentPage(await apiClient.get('/teacher/assignments', { params: { page, limit }, signal }))
}

export async function readAssignment(id, signal) {
  const { data } = await apiClient.get(`/teacher/assignments/${id}`, { signal })
  return parseAssignment(data)
}

export async function createAssignment(payload, actorId) {
  const { data } = await apiClient.post('/teacher/assignments', payload)
  return validateCreatedAssignment(data, payload, actorId)
}

export async function updateAssignment(id, payload, original, actorId) {
  const { data } = await apiClient.patch(`/teacher/assignments/${id}`, payload)
  return validateUpdatedAssignment(data, original, payload, actorId)
}

export async function archiveAssignment(id, reason, original, actorId) {
  const { data } = await apiClient.delete(`/teacher/assignments/${id}`, { data: { reason } })
  return validateArchivedAssignment(data, original, reason, actorId)
}

export async function readAssignmentSubmissions(id, signal) {
  const { data } = await apiClient.get(`/teacher/assignments/${id}/submissions`, { signal })
  return parseAssignmentSubmissions(data, id)
}

export async function gradeSubmission(id, marks, feedback) {
  const payload = validateGradingFields(marks, feedback, Number.MAX_SAFE_INTEGER)
  const { data } = await apiClient.patch(`/teacher/submissions/${id}`, payload)
  return parseGradedSubmission(data, id, payload)
}

export async function readExams(signal) {
  const { data } = await apiClient.get('/teacher/exams', { signal })
  return parseExams(data)
}

export async function readMarks(signal) {
  const { data } = await apiClient.get('/teacher/marks', { signal })
  return parseMarks(data)
}

export async function createMarks(payload, actorId) {
  const { data } = await apiClient.post('/teacher/marks/bulk', payload)
  return validateCreatedMarks(data, payload, actorId)
}

export async function correctMark(original, payload, actorId) {
  const { data } = await apiClient.patch(`/teacher/marks/${original._id}`, payload)
  return validateCorrectedMark(data, original, payload, actorId)
}
