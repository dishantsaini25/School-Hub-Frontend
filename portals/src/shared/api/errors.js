const messages = {
  INVALID: 'Check the submitted values.',
  UNAUTHORIZED: 'Sign in again or check your credentials.',
  FORBIDDEN: 'This request was denied.',
  NOT_FOUND: 'The requested item was not found.',
  CONFLICT: 'This request conflicts with the current state.',
  LIMIT: 'Too many requests. Try again later.',
  INTERNAL: 'The service could not complete the request.',
  UNAVAILABLE: 'The service is temporarily unavailable.',
  NETWORK: 'The service could not be reached.',
  CANCELLED: 'The request was cancelled.',
  UNSAFE_DESTINATION: 'The request must target the configured SchoolHub API.',
  INVALID_API_URL: 'Configure the SchoolHub API URL.',
  INVALID_RESPONSE: 'The service returned an unexpected response.',
  DISPLACED: 'The portal session belongs to another tab.',
  STALE_SESSION: 'The portal session changed during the request.',
  COORDINATION_BUSY: 'Another tab is finishing a session operation. Try again.',
  COORDINATION_UNAVAILABLE: 'This browser could not coordinate portal sessions.',
  RECOVERY_REQUIRED: 'An authentication operation could not be confirmed. Sign in from an isolated browser context.',
  RESTORE_SUPPRESSED: 'Sign in explicitly to start a new session.',
}

export class ApiError extends Error {
  constructor(code, { status, fieldErrors = {}, definitive = false } = {}) {
    super(messages[code] ?? 'The service could not complete the request.')
    this.code = code
    this.status = status
    this.fieldErrors = fieldErrors
    this.definitive = definitive
  }
}

export function normalizeError(error, secrets = []) {
  if (error instanceof ApiError) return error
  if (!error?.isAxiosError) {
    return new ApiError(Object.hasOwn(messages, error?.code) ? error.code : 'INTERNAL')
  }
  if (error.code === 'ERR_CANCELED') return new ApiError('CANCELLED')
  const status = error.response?.status
  if (!status) return new ApiError('NETWORK')
  const body = error.response.data
  const validEnvelope = body?.success === false && typeof body.message === 'string' &&
    typeof body.code === 'string' && /^[A-Z][A-Z0-9_]{0,47}$/.test(body.code)
  const redact = (value) => {
    for (const secret of secrets) {
      if (secret) value = value.replaceAll(secret, '[redacted]')
    }
    return value.replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[redacted]').slice(0, 200)
  }
  const fieldErrors = Object.fromEntries(Object.entries(validEnvelope ? body.fieldErrors ?? {} : {})
    .filter(([field, value]) => /^[\w.-]{1,80}$/.test(field) &&
      typeof value === 'string' && !secrets.some((secret) => secret && field.includes(secret)))
    .map(([field, value]) => [field, redact(value)]))
  const code = validEnvelope && !secrets.some((secret) => secret && body.code.includes(secret))
    ? body.code : 'INVALID_RESPONSE'
  return new ApiError(code, {
    status,
    fieldErrors,
    definitive: validEnvelope && [400, 401, 403, 404, 409, 429].includes(status),
  })
}
