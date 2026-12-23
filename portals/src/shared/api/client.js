import axios from 'axios'
import { ApiError, normalizeError } from './errors.js'
import { protectedRequests } from './interceptors.js'

export function createTransport({ getBaseUrl, adapter }) {
  const transport = axios.create({ adapter: adapter ?? 'fetch', timeout: 12000 })
  return async function send(path, { method, token, cookie = false, portal, data, params, signal }) {
    const base = getBaseUrl()
    if (typeof path !== 'string' || !/^\/(?!\/)[^?#%\\\s]+$/.test(path) ||
        path.split('/').some((part) => part === '.' || part === '..')) {
      throw new ApiError('UNSAFE_DESTINATION')
    }
    const url = new URL(base + path)
    if (!url.href.startsWith(base + '/')) throw new ApiError('UNSAFE_DESTINATION')

    try {
      const response = await transport.request({
        url: url.href,
        method,
        data,
        params,
        signal,
        headers: {
          Authorization: token ? `Bearer ${token}` : undefined,
          'X-Portal': portal ? '1' : undefined,
          'Content-Type': data === undefined ? undefined : 'application/json',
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
      throw normalizeError(error, [token, data?.password])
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
