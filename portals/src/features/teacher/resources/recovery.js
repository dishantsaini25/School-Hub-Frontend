import { isId, isRecord } from '../dashboard-data.js'

const keyFor = (actorId) => `schoolhub.teacher.resource-write.v1:${actorId}`
const unavailable = { unavailable: true }

export function readRecovery(actorId, storage) {
  try {
    storage ??= globalThis.sessionStorage
    const value = storage.getItem(keyFor(actorId))
    if (value === null) return null
    const marker = JSON.parse(value)
    if (isRecord(marker) && Object.keys(marker).length === 4 && marker.version === 1 && marker.actorId === actorId &&
      typeof marker.attemptId === 'string' && /^[a-f0-9-]{36}$/i.test(marker.attemptId) &&
      (marker.resourceId === null || isId(marker.resourceId))) return marker
  } catch {
    return unavailable
  }
  return unavailable
}

export function beginRecovery(actorId, resourceId, storage, uuid = () => globalThis.crypto.randomUUID()) {
  try {
    storage ??= globalThis.sessionStorage
    if (readRecovery(actorId, storage) !== null) return null
    const marker = { version: 1, actorId, attemptId: uuid(), resourceId }
    storage.setItem(keyFor(actorId), JSON.stringify(marker))
    return readRecovery(actorId, storage)?.attemptId === marker.attemptId ? marker : null
  } catch {
    return null
  }
}

export function clearRecovery(actorId, marker, storage) {
  try {
    storage ??= globalThis.sessionStorage
    if (readRecovery(actorId, storage)?.attemptId !== marker.attemptId) return false
    storage.removeItem(keyFor(actorId))
    return readRecovery(actorId, storage) === null
  } catch {
    return false
  }
}
