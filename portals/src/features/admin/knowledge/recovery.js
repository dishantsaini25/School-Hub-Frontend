export const knowledgeRecoveryKey = (actorId) => `schoolhub.admin.knowledge-write.v1:${actorId}`
const unavailable = { unavailable: true }
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

export function readRecovery(actorId, storage) {
  try {
    storage ??= globalThis.localStorage
    const attempt = storage.getItem(knowledgeRecoveryKey(actorId))
    if (attempt === null) return null
    return uuid.test(attempt) ? { attempt } : unavailable
  } catch {
    return unavailable
  }
}

export function beginRecovery(actorId, storage, makeId = () => globalThis.crypto.randomUUID()) {
  try {
    storage ??= globalThis.localStorage
    if (readRecovery(actorId, storage) !== null) return null
    const attempt = makeId()
    storage.setItem(knowledgeRecoveryKey(actorId), attempt)
    return readRecovery(actorId, storage)?.attempt === attempt ? { attempt } : null
  } catch {
    return null
  }
}

export function clearRecovery(actorId, marker, storage) {
  try {
    storage ??= globalThis.localStorage
    if (!marker?.attempt || readRecovery(actorId, storage)?.attempt !== marker.attempt) return false
    storage.removeItem(knowledgeRecoveryKey(actorId))
    return readRecovery(actorId, storage) === null
  } catch {
    return false
  }
}
