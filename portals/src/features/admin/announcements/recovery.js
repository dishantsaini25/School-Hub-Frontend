export const announcementRecoveryKey = (actorId) => `schoolhub.admin.announcement-recovery.v1:${actorId}`
const unavailable = { unavailable: true }
const opaqueId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

export function readAnnouncementRecovery(actorId, storage) {
  try {
    storage ??= globalThis.localStorage
    const value = storage.getItem(announcementRecoveryKey(actorId))
    if (value === null) return null
    const marker = JSON.parse(value)
    if (marker && Object.keys(marker).length === 3 && marker.version === 1 && marker.actorId === actorId &&
      typeof marker.attemptId === 'string' && opaqueId.test(marker.attemptId)) return marker
  } catch {
    return unavailable
  }
  return unavailable
}

export function startAnnouncementRecovery(actorId, storage, makeId = () => globalThis.crypto.randomUUID()) {
  try {
    storage ??= globalThis.localStorage
    if (readAnnouncementRecovery(actorId, storage) !== null) return null
    const marker = { version: 1, actorId, attemptId: makeId() }
    storage.setItem(announcementRecoveryKey(actorId), JSON.stringify(marker))
    return readAnnouncementRecovery(actorId, storage)?.attemptId === marker.attemptId ? marker : null
  } catch {
    return null
  }
}

export function clearAnnouncementRecovery(actorId, marker, storage) {
  try {
    storage ??= globalThis.localStorage
    if (marker.actorId !== actorId || readAnnouncementRecovery(actorId, storage)?.attemptId !== marker.attemptId) return false
    storage.removeItem(announcementRecoveryKey(actorId))
    return readAnnouncementRecovery(actorId, storage) === null
  } catch {
    return false
  }
}
