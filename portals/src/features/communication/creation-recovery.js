import { isId } from './data.js'

const fields = ['actorId', 'attemptId', 'studentId', 'teacherId']
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export function creationKey(actorId, studentId) {
  return `schoolhub.chat.creation.v1:${actorId}:${studentId}`
}

export function readCreation(actorId, studentId, storage) {
  if (!isId(actorId) || !isId(studentId)) return { kind: 'blocked' }
  try {
    const raw = (storage ?? globalThis.sessionStorage).getItem(creationKey(actorId, studentId))
    if (raw === null) return { kind: 'empty' }
    const marker = JSON.parse(raw)
    if (Object.keys(marker).sort().join(',') !== fields.join(',') || marker.actorId !== actorId ||
        marker.studentId !== studentId || !isId(marker.teacherId) || typeof marker.attemptId !== 'string' ||
        !uuid.test(marker.attemptId)) return { kind: 'blocked' }
    return { kind: 'pending', marker }
  } catch {
    return { kind: 'blocked' }
  }
}

export function ownsCreation(current, marker) {
  return current.kind === 'pending' && current.marker.attemptId === marker.attemptId &&
    current.marker.teacherId === marker.teacherId && current.marker.actorId === marker.actorId &&
    current.marker.studentId === marker.studentId
}

export function startCreation(marker, storage) {
  const { actorId, studentId } = marker
  const current = readCreation(actorId, studentId, storage)
  if (current.kind !== 'empty') return { ...current, started: false }
  try {
    (storage ?? globalThis.sessionStorage).setItem(creationKey(actorId, studentId), JSON.stringify(marker))
    const verified = readCreation(actorId, studentId, storage)
    return { ...verified, started: ownsCreation(verified, marker) }
  } catch {
    return { kind: 'blocked', started: false }
  }
}

export function clearCreation(marker, storage) {
  const { actorId, studentId } = marker
  const current = readCreation(actorId, studentId, storage)
  if (!ownsCreation(current, marker)) return current
  try {
    (storage ?? globalThis.sessionStorage).removeItem(creationKey(actorId, studentId))
    return readCreation(actorId, studentId, storage)
  } catch {
    return { kind: 'blocked' }
  }
}
