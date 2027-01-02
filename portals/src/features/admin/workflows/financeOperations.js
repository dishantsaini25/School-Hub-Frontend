import { useSyncExternalStore } from 'react'
import { store } from '../../../app/store.js'
import { isDueDate, isFinanceId, isFinanceText, isPaise } from './finance.js'

export const pendingLocks = new Map()
const listeners = new Set()
export const listen = (callback) => {
  listeners.add(callback)
  return () => { listeners.delete(callback) }
}
export function publish(key, value) {
  if (value) pendingLocks.set(key, value)
  else pendingLocks.delete(key)
  for (const callback of listeners) callback()
}

export function adminOwner() {
  const { status, user } = store.getState().auth
  return status === 'authenticated' && user?.role === 'admin' ? user.id : null
}

let ownerBefore = adminOwner()
const unsubscribeOwner = store.subscribe(() => {
  const owner = adminOwner()
  if (ownerBefore === owner) return
  ownerBefore = owner
  for (const key of pendingLocks.keys()) publish(key, null)
})

import.meta.hot?.dispose(() => {
  unsubscribeOwner()
  listeners.clear()
})

const storageKey = (key) => {
  const [owner, kind] = key.split(':')
  return 'schoolhub.finance.' + kind + '-review.' + owner
}
const fields = { sessionId: isFinanceId, classId: isFinanceId, head: isFinanceText, amountPaise: isPaise }
const invoiceFields = { studentId: isFinanceId, feeId: isFinanceId, dueDate: isDueDate }
const valid = (value, rules, partial = false) => Boolean(value && typeof value === 'object' &&
  !Array.isArray(value) && Object.keys(value).length &&
  Object.entries(value).every(([key, field]) => Object.hasOwn(rules, key) && rules[key](field)) &&
  (partial || Object.keys(value).length === Object.keys(rules).length))
const pick = (value, keys) => Object.fromEntries(keys.map((key) => [key, value[key]]))

export function parseRecovery(value, kind) {
  const keyed = value?.version === 2 && kind === 'invoice' &&
    typeof value.issuanceKey === 'string' && /^[a-f0-9]{64}$/.test(value.issuanceKey)
  if (!value || (!keyed && value.version !== 1) || !Number.isSafeInteger(value.startedAt) || value.startedAt <= 0 ||
    !Array.isArray(value.knownIds) || !value.knownIds.every(isFinanceId) ||
    new Set(value.knownIds).size !== value.knownIds.length ||
    Object.keys(value).some((key) => !(key === 'issuanceKey' && keyed) &&
      !['version', 'mode', 'startedAt', 'body', 'record', 'fee', 'knownIds'].includes(key))) return null
  const { mode, body, record, fee, knownIds } = value
  if (kind === 'invoice') {
    if (mode !== 'invoice' || record != null || !valid(body, invoiceFields) ||
      !valid(fee, { head: isFinanceText, amountPaise: isPaise })) return null
  } else {
    if (fee != null || !['create', 'edit', 'archive'].includes(mode)) return null
    if (mode === 'create' && (record != null || !valid(body, fields))) return null
    if (mode !== 'create' && !valid(record, { _id: isFinanceId, ...fields })) return null
    if (mode === 'edit' && !valid(body, fields, true)) return null
    if (mode === 'archive' && (body != null || knownIds.length)) return null
  }
  return { mode, body, record, fee, knownIds: new Set(knownIds), startedAt: value.startedAt, status: 'uncertain',
    ...(keyed && { issuanceKey: value.issuanceKey }) }
}

export function persistRecovery(key, { mode, body, record, fee, knownIds, issuanceKey }) {
  const stored = { version: issuanceKey ? 2 : 1, mode, startedAt: Date.now(), knownIds: [...knownIds],
    ...(issuanceKey && { issuanceKey }),
    ...(mode !== 'archive' && { body }),
    ...(record && { record: pick(record, ['_id', ...Object.keys(fields)]) }),
    ...(fee && { fee: pick(fee, ['head', 'amountPaise']) }),
  }
  if (!parseRecovery(stored, mode === 'invoice' ? 'invoice' : 'fee')) throw new Error('The review evidence is invalid.')
  globalThis.sessionStorage.setItem(storageKey(key), JSON.stringify(stored))
}

export function newIssuanceKey() {
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(32)),
    (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function readRecovery(key) {
  try {
    const raw = globalThis.sessionStorage.getItem(storageKey(key))
    if (raw === null) return null
    if (raw === '1' && key.endsWith(':invoice')) return { status: 'legacy' }
    return parseRecovery(JSON.parse(raw), key.endsWith(':invoice') ? 'invoice' : 'fee') ?? { status: 'invalid' }
  } catch {
    return { status: 'invalid' }
  }
}

export function clearRecovery(key) {
  globalThis.sessionStorage.removeItem(storageKey(key))
}

export function useFinanceBlocked(owner, kind) {
  const key = owner + (kind === 'invoices' ? ':invoice' : ':fee')
  const operation = useSyncExternalStore(listen, () => kind === 'applications' ? undefined : pendingLocks.get(key))
  return kind !== 'applications' && Boolean(operation || readRecovery(key))
}
