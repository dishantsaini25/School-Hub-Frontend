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
