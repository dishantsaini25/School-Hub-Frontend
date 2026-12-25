const recordId = /^[a-f0-9]{24}$/
const attemptId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/

function markerKey(owner) {
  if (typeof owner !== 'string' || !owner.trim()) throw new Error('Settings recovery requires an administrator ID.')
  return 'schoolhub.settings-recovery.v1:' + encodeURIComponent(owner)
}

export function readSettingsMarker(owner, storage = globalThis.sessionStorage) {
  const stored = storage.getItem(markerKey(owner))
  if (stored === null) return null
  const marker = JSON.parse(stored)
  if (!marker || Object.keys(marker).length !== 2 || typeof marker.id !== 'string' || !recordId.test(marker.id) ||
      typeof marker.attempt !== 'string' || !attemptId.test(marker.attempt)) {
    throw new Error('Invalid settings recovery marker.')
  }
  return marker
}

export function startSettingsMarker(owner, id, storage = globalThis.sessionStorage) {
  if (typeof id !== 'string' || !recordId.test(id) || readSettingsMarker(owner, storage))
    throw new Error('Cannot start settings recovery.')
  const marker = { id, attempt: globalThis.crypto.randomUUID() }
  const key = markerKey(owner)
  const stored = JSON.stringify(marker)
  storage.setItem(key, stored)
  if (storage.getItem(key) !== stored) throw new Error('Settings recovery marker was not stored.')
  return marker
}

export function clearSettingsMarker(owner, marker, storage = globalThis.sessionStorage) {
  const current = readSettingsMarker(owner, storage)
  if (!current || current.id !== marker.id || current.attempt !== marker.attempt)
    throw new Error('Settings recovery marker changed.')
  const key = markerKey(owner)
  storage.removeItem(key)
  if (storage.getItem(key) !== null) throw new Error('Settings recovery marker was not cleared.')
}
