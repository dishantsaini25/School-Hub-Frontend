import { ApiError } from './errors.js'

export function protectedRequests({ send, session, refresh }) {
  return async function request(method, path, { data, params, issuanceKey, signal: callerSignal } = {}) {
    if (typeof path !== 'string' || /^\/auth(?:\/|$)/i.test(path)) {
      throw new ApiError('UNSAFE_DESTINATION')
    }
    if (issuanceKey !== undefined && !(
      typeof issuanceKey === 'string' && /^[a-f0-9]{64}$/.test(issuanceKey) &&
      ((method === 'POST' && path === '/admin/invoices') ||
        (method === 'GET' && path === '/admin/invoices/issuance'))
    )) throw new ApiError('INVALID')
    const { generation, revision, signal: sessionSignal } = session.snapshot()
    const signal = callerSignal ? AbortSignal.any([callerSignal, sessionSignal]) : sessionSignal

    async function execute() {
      session.assertCurrent(generation)
      if (signal.aborted) throw new ApiError('CANCELLED')
      const token = session.bearer()
      if (!token) throw new ApiError('UNAUTHORIZED')
      try {
        const response = await send(path, {
          method, data, params, token, signal, ...(issuanceKey !== undefined && { issuanceKey }),
        })
        session.assertCurrent(generation)
        if (signal.aborted) throw new ApiError('CANCELLED')
        return response
      } catch (error) {
        session.assertCurrent(generation)
        throw error
      }
    }

    try {
      return await execute()
    } catch (error) {
      if (error.status !== 401 || signal.aborted || !['GET', 'HEAD'].includes(method)) throw error
      if (session.snapshot().revision === revision) await refresh(generation)
      return execute()
    }
  }
}
