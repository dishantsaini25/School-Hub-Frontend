import { apiClient } from '../../app/store.js'
import { parseAllocations, parseDashboardCounts } from './dashboard-data.js'
import { parsePublicClasses } from './academic-data.js'
import { parseAttendance, parseRoster, validateCreatedAttendance } from './attendance-data.js'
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

export async function readRoster({ classId, sectionId, subjectId }, signal) {
  const { data } = await apiClient.get(`/teacher/classes/${classId}/students`, {
    params: { sectionId, subjectId }, signal,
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

export async function readTimetable(signal) {
  const { data } = await apiClient.get('/teacher/timetable', { signal })
  return parseTimetable(data)
}
