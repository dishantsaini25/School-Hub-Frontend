import { useSelector } from 'react-redux'
import { ApiError } from '../../../shared/api/errors.js'
import { getChildDashboard } from '../api.js'
import { selectParentSession } from '../childSlice.js'
import { useParentRead } from './useParentRead.js'

const isText = (value) => typeof value === 'string' && Boolean(value.trim())
const isNonnegativeInteger = (value) => Number.isSafeInteger(value) && value >= 0
const isPercentage = (value) => Number.isFinite(value) && value >= 0 && value <= 100

function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function parseResult(result) {
  if (result === null) return null
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new ApiError('INVALID_RESPONSE')
  }

  const fields = {
    name: isText,
    date: isCalendarDate,
    marksObtained: (value) => Number.isFinite(value) && value >= 0,
    maxMarks: (value) => Number.isSafeInteger(value) && value > 0 && value <= 100_000_000,
    isAbsent: (value) => typeof value === 'boolean',
    percentage: isPercentage,
    grade: (value) => ['A+', 'A', 'B', 'C', 'F'].includes(value),
  }
  const verified = {}
  for (const [field, validate] of Object.entries(fields)) {
    if (!validate(result[field])) throw new ApiError('INVALID_RESPONSE')
    verified[field] = result[field]
  }
  if (result.subject !== undefined) {
    if (!isText(result.subject)) throw new ApiError('INVALID_RESPONSE')
    verified.subject = result.subject
  }
  return verified
}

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
    latestResult: parseResult(data.latestResult),
    assignments: data.assignments,
    duePaise: data.duePaise,
  }
}

async function loadDashboard(studentId, signal) {
  return parseChildDashboard(await getChildDashboard(studentId, signal))
}

export function useChildDashboard(linked) {
  const session = useSelector(selectParentSession)
  const { selectedId, selectionRevision } = useSelector((state) => state.child)
  const enabled = Boolean(session && linked.session === session && linked.status === 'success' &&
    linked.children.some((child) => child.id === selectedId))

  return useParentRead({
    session,
    enabled,
    load: loadDashboard,
    studentId: enabled ? selectedId : null,
    authorization: linked.children,
    revision: selectionRevision,
  })
}
