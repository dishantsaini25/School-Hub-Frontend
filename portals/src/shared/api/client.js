import axios from 'axios'
import { ApiError, normalizeError } from './errors.js'
import { protectedRequests } from './interceptors.js'

function credentialSecrets(data) {
  let body = data
  if (typeof data === 'string') {
    try {
      body = JSON.parse(data)
    } catch {
      return []
    }
  }
  // Error fields may echo the JSON serialization used by the HTTP adapter.
  return [body?.password, body?.currentPassword, body?.newPassword, body?.token]
    .filter((value) => typeof value === 'string' && value.length > 0)
    .flatMap((value) => [value, JSON.stringify(value).slice(1, -1)])
    .sort((a, b) => b.length - a.length)
}

export function createTransport({ getBaseUrl, adapter, timeout = 12000, portalAuth = false }) {
  const transport = axios.create({ adapter: adapter ?? 'fetch', timeout })
  return async function send(path, { method, token, cookie = false, portal, data, params, issuanceKey, signal }) {
    const base = getBaseUrl()
    if (typeof path !== 'string' || !/^\/(?!\/)[^?#%\\\s]+$/.test(path) ||
        path.split('/').some((part) => part === '.' || part === '..')) {
      throw new ApiError('UNSAFE_DESTINATION')
    }
    const url = new URL(base + path)
    if (!url.href.startsWith(base + '/')) throw new ApiError('UNSAFE_DESTINATION')

    const multipart = typeof globalThis.FormData === 'function' && data instanceof globalThis.FormData
    try {
      const response = await transport.request({
        url: url.href,
        method,
        data,
        params,
        signal,
        headers: {
          Authorization: token ? `Bearer ${token}` : undefined,
          ...(issuanceKey !== undefined && { 'Idempotency-Key': issuanceKey }),
          'X-Portal': portal || portalAuth ? '1' : undefined,
          // Axios treats false as an explicit opt-out from inherited/default
          // headers. The browser generates the multipart boundary.
          'Content-Type': multipart ? false : data === undefined ? undefined : 'application/json',
        },
        withXSRFToken: false,
        withCredentials: cookie ? 'include' : 'omit',
        fetchOptions: { redirect: 'error' },
      })
      if (method === 'HEAD' && response.status >= 200 && response.status < 300) return undefined
      if (response.data?.success !== true || !Object.hasOwn(response.data, 'data')) {
        throw new ApiError('INVALID_RESPONSE')
      }
      return response.data
    } catch (error) {
      throw normalizeError(error, [token, issuanceKey, ...credentialSecrets(data)])
    }
  }
}

export function createApiClient(options) {
  const request = protectedRequests(options)
  return Object.freeze({
    get: (path, options) => request('GET', path, options),
    head: (path, options) => request('HEAD', path, options),
    post: (path, data, options) => request('POST', path, { ...options, data }),
    patch: (path, data, options) => request('PATCH', path, { ...options, data }),
    put: (path, data, options) => request('PUT', path, { ...options, data }),
    delete: (path, options) => request('DELETE', path, options),
  })
}
