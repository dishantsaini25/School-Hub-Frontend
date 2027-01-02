import { ApiError } from '../api/errors.js'

export function apiBaseUrl(value) {
  try {
    const url = new URL(value)
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if ((url.protocol === 'https:' || (local && url.protocol === 'http:')) &&
        !url.username && !url.password && !url.search && !url.hash &&
        url.pathname === '/api/v1') {
      return url.href
    }
  } catch {
    // Configuration errors are safe to report without revealing the input.
  }
  throw new ApiError('INVALID_API_URL')
}

export const portalApiUrl = () => apiBaseUrl(import.meta.env?.VITE_API_BASE_URL)

export const hostedAuth = () => import.meta.env?.VITE_PORTAL_AUTH_MODE === 'same-origin'
export const portalAuthUrl = (fallback) => hostedAuth()
  ? apiBaseUrl(globalThis.location?.origin + '/api/v1')
  : fallback()

export function parseRealtimeOrigin(value) {
  const origin = typeof value === 'string' ? URL.parse(value) : null
  if (!origin || value !== origin.origin) return undefined
  if (origin.protocol === 'https:' || (origin.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))) return origin.origin
}

export const portalRealtimeOrigin = () => parseRealtimeOrigin(import.meta.env?.VITE_REALTIME_ORIGIN)
