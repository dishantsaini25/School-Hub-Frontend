import { apiClient } from '../../../app/store.js'
import { ApiError } from '../../../shared/api/errors.js'

const endpoint = '/admin/dashboard'
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isCount = (value) => Number.isSafeInteger(value) && value >= 0
const isId = (value) => typeof value === 'string' && value.trim().length > 0

function isTimestamp(value) {
  // Dates in the backend JSON projection use the ISO UTC form emitted by Date.toJSON().
  if (typeof value !== 'string') return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString() === value
}

export function validateAdminDashboard(data) {
  if (!isRecord(data)) throw new ApiError('INVALID_RESPONSE')
  const { students, pending, unpaid, recent } = data
  if (![students, pending, unpaid].every(isCount) || !Array.isArray(recent) || recent.length > 5) {
    throw new ApiError('INVALID_RESPONSE')
  }

  const ids = new Set()
  const activity = recent.map((entry) => {
    if (!isRecord(entry)) throw new ApiError('INVALID_RESPONSE')
    const { _id, actorId, actorLabel, action, target, createdAt } = entry
    if (!isId(_id) || ids.has(_id) || (actorId !== null && !isId(actorId)) ||
        typeof actorLabel !== 'string' || typeof action !== 'string' ||
        (target !== null && typeof target !== 'string') || !isTimestamp(createdAt)) {
      throw new ApiError('INVALID_RESPONSE')
    }
    ids.add(_id)
    return { _id, actorLabel, action, target, createdAt }
  })

  return { students, pending, unpaid, recent: activity }
}

export async function getAdminDashboard(signal) {
  const { data } = await apiClient.get(endpoint, { signal })
  return validateAdminDashboard(data)
}
