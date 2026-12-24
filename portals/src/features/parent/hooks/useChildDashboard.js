import { ApiError } from '../../../shared/api/errors.js'
import { isNonnegativeInteger, isPercentage, isText, parseResult } from '../academicData.js'
import { getChildDashboard } from '../api.js'
import { useLinkedChildRead } from './useLinkedChildRead.js'

export function parseChildDashboard(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
    !isText(data.name) || !isText(data.section) || !isText(data.rollNo) ||
    (data.attendancePercent !== null && !isPercentage(data.attendancePercent)) ||
    !isNonnegativeInteger(data.assignments) || !isNonnegativeInteger(data.duePaise)) {
    throw new ApiError('INVALID_RESPONSE')
  }

  return {
    name: data.name,
    section: data.section,
    rollNo: data.rollNo,
    attendancePercent: data.attendancePercent,
    latestResult: data.latestResult === null ? null : parseResult(data.latestResult),
    assignments: data.assignments,
    duePaise: data.duePaise,
  }
}

async function loadDashboard(studentId, signal) {
  return parseChildDashboard(await getChildDashboard(studentId, signal))
}

export function useChildDashboard(linked) {
  return useLinkedChildRead(linked, loadDashboard)
}
