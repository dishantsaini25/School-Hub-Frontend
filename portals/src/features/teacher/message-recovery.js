import { isId } from './dashboard-data.js'

const prefix = 'schoolhub.teacher.message-recovery.v1:'
const fields = ['actorId', 'clientMsgId', 'conversationId', 'version']
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export function messageRecoveryKey(actorId, conversationId) {
  return prefix + actorId + ':' + conversationId
}

export function readMessageRecovery(actorId, conversationId, storage) {
  if (!isId(actorId) || !isId(conversationId)) return { kind: 'blocked' }
  try {
    const raw = (storage ?? globalThis.sessionStorage).getItem(messageRecoveryKey(actorId, conversationId))
    if (raw === null) return { kind: 'empty' }
    const marker = JSON.parse(raw)
    if (!marker || Object.keys(marker).sort().join(',') !== fields.join(',') ||
        marker.version !== 1 || marker.actorId !== actorId || marker.conversationId !== conversationId ||
        typeof marker.clientMsgId !== 'string' || !uuid.test(marker.clientMsgId)) return { kind: 'blocked' }
    return { kind: 'pending', marker }
  } catch {
    return { kind: 'blocked' }
  }
}

export function ownsMessageRecovery(marker, storage) {
  const current = readMessageRecovery(marker.actorId, marker.conversationId, storage)
  return current.kind === 'pending' && current.marker.clientMsgId === marker.clientMsgId
}

export function startMessageRecovery(actorId, conversationId, clientMsgId, storage) {
  if (!isId(actorId) || !isId(conversationId) || typeof clientMsgId !== 'string' || !uuid.test(clientMsgId)) return null
  if (readMessageRecovery(actorId, conversationId, storage).kind !== 'empty') return null
  const marker = { version: 1, actorId, conversationId, clientMsgId }
  try {
    (storage ?? globalThis.sessionStorage).setItem(messageRecoveryKey(actorId, conversationId), JSON.stringify(marker))
    return ownsMessageRecovery(marker, storage) ? marker : null
  } catch {
    return null
  }
}

export function clearMessageRecovery(marker, storage) {
  const current = readMessageRecovery(marker.actorId, marker.conversationId, storage)
  if (current.kind !== 'pending' || current.marker.clientMsgId !== marker.clientMsgId) return current
  try {
    (storage ?? globalThis.sessionStorage).removeItem(messageRecoveryKey(marker.actorId, marker.conversationId))
    return readMessageRecovery(marker.actorId, marker.conversationId, storage)
  } catch {
    return { kind: 'blocked' }
  }
}
