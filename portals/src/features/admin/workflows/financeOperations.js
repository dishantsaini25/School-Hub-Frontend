import { useSyncExternalStore } from 'react'
import { store } from '../../../app/store.js'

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

// Persist only a tab-local marker under the admin account's namespace. Payloads and candidates stay in memory.
export const storageKey = (owner) => 'schoolhub.finance.invoice-review.' + owner
export function hasInvoiceMarker(owner) {
  try {
    return globalThis.sessionStorage.getItem(storageKey(owner)) === '1'
  } catch {
    return false
  }
}

export function useFinanceBlocked(owner, kind) {
  const invoice = kind === 'invoices'
  const key = owner + (invoice ? ':invoice' : ':fee')
  const operation = useSyncExternalStore(listen, () => kind === 'applications' ? undefined : pendingLocks.get(key))
  return Boolean(operation || (invoice && hasInvoiceMarker(owner)))
}
