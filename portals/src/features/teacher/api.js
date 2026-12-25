import { apiClient } from '../../app/store.js'
import { parseAllocations, parseDashboardCounts } from './dashboard-data.js'
import { parseClassTeacherSections, parsePublicClasses } from './academic-data.js'
import { parseAttendance, parseRoster, validateCorrectedAttendance, validateCreatedAttendance } from './attendance-data.js'
import { parseTimetable } from './timetable-data.js'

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
