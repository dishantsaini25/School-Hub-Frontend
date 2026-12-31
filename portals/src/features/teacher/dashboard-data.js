import { ApiError } from '../../shared/api/errors.js'

export const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
export const isId = (value) => typeof value === 'string' && value.length === 24 && /^[a-f0-9]{24}$/.test(value)
const isCount = (value) => Number.isSafeInteger(value) && value >= 0

export function parseDashboardCounts(data) {
  if (!isRecord(data)) throw new ApiError('INVALID_RESPONSE')
  const { allocations, pendingLeaves, assignments } = data
  if (![allocations, pendingLeaves, assignments].every(isCount)) {
    throw new ApiError('INVALID_RESPONSE')
  }
  return { allocations, pendingLeaves, assignments }
}

function parseReference(reference) {
  if (!isRecord(reference)) return null

  const { _id, name, classId } = reference
  if (!isId(_id) || !isId(classId) || typeof name !== 'string' || !name.trim()) return null
  return { _id, name, classId }
}

export function parseAllocations(data) {
  if (!Array.isArray(data)) throw new ApiError('INVALID_RESPONSE')

  const ids = new Set()
  return data.map((row) => {
    if (!isRecord(row) || !isId(row._id) || ids.has(row._id)) {
      throw new ApiError('INVALID_RESPONSE')
    }
    ids.add(row._id)
    return {
      _id: row._id,
      sectionId: parseReference(row.sectionId),
      subjectId: parseReference(row.subjectId),
    }
  })
}

export function upcomingExams(exams, today) {
  return exams.filter(({ date }) => date >= today)
    .sort((left, right) => left.date.localeCompare(right.date) || left._id.localeCompare(right._id))
    .slice(0, 3)
}
