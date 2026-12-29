import { applicationTokenFormat, recoverApplication, submitApplication } from './api.js'

export const applicationFields = {
  studentName: { label: 'Student name', maxLength: 180, autoComplete: 'off' },
  guardianName: { label: 'Guardian name', maxLength: 180, autoComplete: 'off' },
  email: { label: 'Email address', maxLength: 160, autoComplete: 'email', type: 'email' },
}

const emailFormat = /^(?:[a-z0-9_'+-]+\.)*[a-z0-9_'+-]*[a-z0-9_+-]@(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/i

export function validateApplication(values, classes) {
  const body = {
    studentName: (values.studentName ?? '').trim(),
    guardianName: (values.guardianName ?? '').trim(),
    email: (values.email ?? '').trim().toLowerCase(),
    classId: values.classId ?? '',
  }
  const errors = {}
  for (const [field, { label, maxLength }] of Object.entries(applicationFields)) {
    if (!body[field]) errors[field] = `Enter the ${label.toLowerCase()}.`
    else if (body[field].length > maxLength) errors[field] = `Use ${maxLength} characters or fewer.`
  }
  if (!errors.email && !emailFormat.test(body.email)) errors.email = 'Enter a valid email address.'
  if (!classes.some(({ _id }) => _id === body.classId)) errors.classId = 'Choose an available class.'
  return { body, errors }
}

export const recoveryLifetime = 24 * 60 * 60 * 1000
export const recoveryKey = 'schoolhub.admissions.credentials.v1'
export const recoveryGuardKey = 'schoolhub.admissions.attempt.v1'

export function createSubmissionCredentials(crypto = globalThis.crypto) {
  const randomHex = () => Array.from(crypto.getRandomValues(new Uint8Array(32)),
    byte => byte.toString(16).padStart(2, '0')).join('')
  const submissionKey = randomHex()
  const statusToken = randomHex()
  if (submissionKey === statusToken) throw new Error('Invalid submission credentials')
  return { submissionKey, statusToken }
}

function parseAttempt(raw) {
  const attempt = JSON.parse(raw)
  if (attempt && Number.isSafeInteger(attempt.createdAt)
    && typeof attempt.submissionKey === 'string' && applicationTokenFormat.test(attempt.submissionKey)
    && typeof attempt.statusToken === 'string' && applicationTokenFormat.test(attempt.statusToken)
    && attempt.submissionKey !== attempt.statusToken) return attempt
  throw new Error('Invalid recovery record')
}

export function createApplicationSubmission(update, {
  getStorage = () => window.sessionStorage, createCredentials = createSubmissionCredentials,
  now = Date.now, submit = submitApplication, recover = recoverApplication,
} = {}) {
  let storage
  let raw
  let attempt
  let original
  let timer
  let sequence = 0
  let phase = 'loading'
  let canRetry = false

  function publish(state) {
    phase = state.kind
    update(state)
  }

  function remove(key) {
    storage.removeItem(key)
    if (storage.getItem(key) !== null) throw new Error('Recovery record could not be removed')
  }

  function set(key, value) {
    storage.setItem(key, value)
    if (storage.getItem(key) !== value) throw new Error('Recovery record could not be saved')
  }

  function ownAttempt() {
    return storage.getItem(recoveryGuardKey) === 'unresolved' && storage.getItem(recoveryKey) === raw
  }

  function restoreGuard() {
    if (storage.getItem(recoveryGuardKey) === null) set(recoveryGuardKey, 'unresolved')
  }

  function forgetSecrets() {
    clearTimeout(timer)
    attempt = original = raw = undefined
    canRetry = false
  }

  function expire() {
    const currentTime = now()
    if (!attempt || (currentTime >= attempt.createdAt && currentTime < attempt.createdAt + recoveryLifetime)) return false
    sequence++
    try {
      if (storage.getItem(recoveryKey) === raw) {
        // Expiring the secrets must leave a marker even if the original guard was lost.
        restoreGuard()
        remove(recoveryKey)
      }
      publish({ kind: 'expired' })
    } catch {
      publish({ kind: 'storage-error' })
    } finally {
      forgetSecrets()
    }
    return true
  }

  function scheduleExpiry() {
    clearTimeout(timer)
    if (!attempt || expire()) return false
    timer = setTimeout(scheduleExpiry, attempt.createdAt + recoveryLifetime - now())
    return true
  }

  function restore() {
    try {
      storage = getStorage()
      const guard = storage.getItem(recoveryGuardKey)
      raw = storage.getItem(recoveryKey)
      if (guard === 'saved') {
        if (raw !== null) remove(recoveryKey)
        publish({ kind: 'saved' })
      } else if ((guard === 'unresolved' || guard === null) && raw !== null) {
        restoreGuard()
        try {
          attempt = parseAttempt(raw)
        } catch {
          remove(recoveryKey)
          forgetSecrets()
          publish({ kind: 'expired' })
          return
        }
        if (scheduleExpiry()) publish({ kind: 'uncertain' })
      } else if (guard === 'unresolved') {
        publish({ kind: 'expired' })
      } else if (guard === null && raw === null) {
        publish({ kind: 'idle' })
      } else {
        publish({ kind: 'storage-error' })
      }
    } catch {
      publish({ kind: 'storage-error' })
    }
  }

  function confirm({ applicationId }) {
    original = undefined
    canRetry = false
    publish({ kind: 'confirmed', applicationId, statusToken: attempt.statusToken })
  }

  async function send(body, retry) {
    const current = ++sequence
    publish({ kind: 'sending' })
    let result
    try {
      result = await submit(body, attempt)
    } catch {
      result = { kind: 'uncertain' }
    }
    if (current !== sequence || !readyForAttempt()) return
    if (result.kind === 'success') {
      confirm(result)
    } else if (!retry && result.definitive === true) {
      try {
        if (!ownAttempt()) throw new Error('Submission state changed')
        remove(recoveryKey)
        remove(recoveryGuardKey)
        forgetSecrets()
        publish({ kind: 'idle', feedback: result.kind })
      } catch {
        publish({ kind: 'storage-error' })
      }
    } else {
      publish({ kind: 'uncertain', feedback: result.kind })
    }
  }

  function readyForAttempt() {
    try {
      if (!expire() && attempt && ownAttempt()) return true
      if (phase !== 'expired') publish({ kind: 'storage-error' })
    } catch {
      publish({ kind: 'storage-error' })
    }
    return false
  }

  return {
    restore, expire,
    stop() { sequence++; forgetSecrets() },
    start(body) {
      if (phase !== 'idle') return
      try {
        if (storage.getItem(recoveryGuardKey) !== null || storage.getItem(recoveryKey) !== null) {
          restore()
          return
        }
        attempt = { ...createCredentials(), createdAt: now() }
        raw = JSON.stringify(attempt)
        set(recoveryGuardKey, 'unresolved')
        set(recoveryKey, raw)
        original = { ...body }
        scheduleExpiry()
      } catch {
        publish({ kind: 'storage-error' })
        return
      }
      if (attempt && readyForAttempt()) return send(original, false)
    },
    async check() {
      if (phase !== 'uncertain' || !readyForAttempt()) return
      const current = ++sequence
      canRetry = false
      publish({ kind: 'checking' })
      let result
      try {
        result = await recover(attempt)
      } catch {
        result = { kind: 'unavailable' }
      }
      if (current !== sequence || !readyForAttempt()) return
      if (result.kind === 'success') {
        confirm(result)
      } else {
        canRetry = result.kind === 'denied' && Boolean(original)
        publish({ kind: 'uncertain', feedback: result.kind, canRetry })
      }
    },
    retry() {
      if (phase !== 'uncertain' || !canRetry || !readyForAttempt()) return
      canRetry = false
      return send(original, true)
    },
    saved() {
      if (phase !== 'confirmed' || !readyForAttempt()) return
      try {
        set(recoveryGuardKey, 'saved')
        remove(recoveryKey)
        forgetSecrets()
        publish({ kind: 'saved' })
      } catch {
        publish({ kind: 'storage-error' })
      }
    },
    startAnother() {
      if (phase !== 'saved') return
      try {
        if (storage.getItem(recoveryGuardKey) !== 'saved' || storage.getItem(recoveryKey) !== null) {
          throw new Error('Submission state changed')
        }
        remove(recoveryGuardKey)
        publish({ kind: 'idle' })
      } catch {
        publish({ kind: 'storage-error' })
      }
    },
  }
}
