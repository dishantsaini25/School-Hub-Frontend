import { recoverEnquiry, submitEnquiry } from './api.js'

export const fieldRules = {
  name: { label: 'Name', maxLength: 180, autoComplete: 'name', type: 'text' },
  email: { label: 'Email', maxLength: 160, autoComplete: 'email', type: 'email' },
  message: { label: 'Message', maxLength: 2000 },
}

export function validateEnquiry(values) {
  const body = {
    name: values.name.trim(),
    email: values.email.trim().toLowerCase(),
    message: values.message.trim(),
  }
  const errors = {}
  for (const [key, { label, maxLength }] of Object.entries(fieldRules)) {
    if (!body[key]) errors[key] = `Enter your ${label.toLowerCase()}.`
    else if (body[key].length > maxLength) errors[key] = `Use ${maxLength} characters or fewer.`
  }
  if (!errors.email && !/^(?!\.)(?!.*\.\.)([a-z0-9_'+\-.]*)[a-z0-9_+-]@([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/i.test(body.email)) {
    errors.email = 'Enter a valid email address.'
  }
  return { body, errors }
}

const recoveryStorageKey = 'schoolhub.enquiry.recovery.v1'
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const generateKey = () => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(32)),
  value => value.toString(16).padStart(2, '0')).join('')

export function createEnquirySubmission(send = submitEnquiry, {
  recover = recoverEnquiry, storage = () => globalThis.sessionStorage, clock = Date.now,
} = {}) {
  let pending = false
  let memory
  let originalBody

  function getProof() {
    if (memory !== undefined) return memory
    try {
      const value = JSON.parse(storage()?.getItem(recoveryStorageKey) ?? 'null')
      if (hex(value?.key) && hex(value?.token) && value.key !== value.token &&
          Number.isSafeInteger(value.expiresAt)) return value
    } catch { /* A failed read cannot reconstruct the proof. */ }
    return null
  }

  function clear() {
    memory = null
    originalBody = undefined
    try { storage()?.removeItem(recoveryStorageKey) } catch { /* The prior receipt can still be checked. */ }
  }

  async function run(work, update, clearDefinitive = false) {
    pending = true
    update({ kind: 'pending' })
    try {
      let result
      try { result = await work() } catch { result = { kind: 'uncertain' } }
      if (result.kind === 'success' || (clearDefinitive && result.kind !== 'uncertain')) clear()
      update(result)
    } finally {
      pending = false
    }
  }

  function recoveryProof(update) {
    if (pending) return null
    const proof = getProof()
    if (proof && proof.expiresAt <= clock()) {
      originalBody = undefined
      update({ kind: 'expired' })
      return null
    }
    return proof
  }

  return {
    hasPending: () => Boolean(getProof()),
    canRetry: () => Boolean(originalBody && getProof()),
    acknowledge: clear,
    submit(values, update) {
      if (pending || getProof()) return
      const { body, errors } = validateEnquiry(values)
      if (Object.keys(errors).length) return update({ kind: 'validation', errors })
      const proof = { key: generateKey(), token: generateKey(), expiresAt: clock() + 86_400_000 }
      try {
        const target = storage()
        target?.setItem(recoveryStorageKey, JSON.stringify(proof))
      } catch {
        return update({ kind: 'unavailable' })
      }
      memory = proof
      originalBody = body
      return run(() => send(body, { proof }), update, true)
    },
    check(update) {
      const proof = recoveryProof(update)
      if (proof) return run(() => recover(proof), update)
    },
    retry(update) {
      const proof = recoveryProof(update)
      if (proof && originalBody) return run(async () => {
        const result = await send(originalBody, { proof })
        if (result.kind === 'success' || result.kind === 'uncertain') return result
        return { ...result, kind: 'uncertain', feedback: result.kind }
      }, update)
    },
  }
}
