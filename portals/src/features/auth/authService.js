import { createApiClient, createTransport } from '../../shared/api/client.js'
import { ApiError, normalizeError } from '../../shared/api/errors.js'
import { createSession } from '../../shared/api/session.js'
import { portalRoles } from '../../shared/constants/roles.js'
import { createAuthApi } from './api.js'
import { authChanged } from './authSlice.js'
import { hostedAuth, portalAuthUrl } from '../../shared/config/env.js'

const sameUser = (previous, next) => previous?.id === next.id && previous.role === next.role
const unconfirmedLogout = 'Signed out on this tab. The server did not confirm sign-out.'
const incompleteLogout = 'Sign-out could not be completed in this browser. The session may restore on reload.'

// These claims bind the intent to a Login ID. The backend still authenticates the bearer.
function logoutSession(token, user) {
  try {
    const payload = JSON.parse(globalThis.atob(token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')))
    if (payload.sub === user.id && /^[a-f0-9]{24}$/.test(payload.sid) && Number.isFinite(payload.exp)) return payload
  } catch { /* A missing or malformed bearer cannot establish the intended session. */ }
  throw new ApiError('STALE_SESSION')
}

function projectUser(user) {
  const id = user?._id
  if (typeof id !== 'string' || !id || typeof user.name !== 'string' ||
      !portalRoles.includes(user.role)) {
    throw new ApiError('INVALID_RESPONSE')
  }
  return { id, name: user.name, role: user.role }
}

async function readIssued(request) {
  const { data } = await request
  if (typeof data?.accessToken !== 'string' || !data.accessToken) {
    throw new ApiError('INVALID_RESPONSE')
  }
  return { accessToken: data.accessToken, user: projectUser(data.user) }
}

function safeError(error, message = error.message) {
  return {
    code: error.code,
    message,
    fieldErrors: error.fieldErrors,
    actionable: error.code !== 'RESTORE_SUPPRESSED',
  }
}

export function createAuthService({ store, coordinator, getBaseUrl, adapter }) {
  const session = createSession()
  const send = createTransport({ getBaseUrl, adapter })
  const auth = createAuthApi(hostedAuth() ? createTransport({
    getBaseUrl: () => portalAuthUrl(getBaseUrl), adapter, timeout: 70_000, portalAuth: true,
  }) : send)
  let startup
  let refreshFlight
  let restoreBlocked = false
  let retryWork
  let retryFlight
  let logoutAllFlight

  function publish(status, { user = null, error = null, errorMessage, reset = false } = {}) {
    store.dispatch(authChanged({ status, user, error: error && safeError(error, errorMessage), reset }))
  }

  function invalidate(status, error, retry) {
    session.invalidate()
    retryWork = retry
    publish(status, { error, reset: true })
  }

  function report(raw, generation, retry) {
    const error = normalizeError(raw)
    if (session.snapshot().generation !== generation) return new ApiError('STALE_SESSION')

    if (error.code === 'RECOVERY_REQUIRED') invalidate('recovery-required', error)
    else if (error.code === 'DISPLACED') invalidate('displaced', error)
    else if (error.code === 'COORDINATION_BUSY' && !error.status && retry) {
      invalidate('coordination-busy', error, retry)
    } else if (error.code === 'CANCELLED') invalidate('unauthenticated')
    else if ((error.definitive && [400, 401].includes(error.status)) ||
             error.code === 'RESTORE_SUPPRESSED') {
      invalidate('unauthenticated', error)
    } else {
      invalidate('unavailable', error)
    }
    return error
  }

  coordinator.onDisplaced(() => invalidate('displaced', new ApiError('DISPLACED')))

  async function verify(payload, { epoch, generation, signal, expectedUser, explicitLogin }) {
    coordinator.assertOwner(epoch)
    session.assertCurrent(generation)
    if (signal?.aborted) throw new ApiError('CANCELLED')
    const user = projectUser((await auth.me(payload.accessToken, signal)).data)
    coordinator.assertOwner(epoch)
    session.assertCurrent(generation)
    if (signal?.aborted) throw new ApiError('CANCELLED')
    if (!sameUser(payload.user, user) || (expectedUser && !sameUser(expectedUser, user))) {
      throw new ApiError('DISPLACED')
    }
    if (explicitLogin) {
      coordinator.allowRestore()
      restoreBlocked = false
    }
    session.setBearer(payload.accessToken)
    publish('authenticated', { user, reset: !expectedUser })
    return user
  }

  async function refreshUnderLock(context, passiveRestore = false) {
    if (restoreBlocked || coordinator.restoreSuppressed()) throw new ApiError('RESTORE_SUPPRESSED')
    let payload
    try {
      payload = await coordinator.mutate(context.epoch, 'refresh', () => readIssued(auth.refresh()))
    } catch (error) {
      if (!passiveRestore || !error.definitive || error.status !== 401 || error.code !== 'UNAUTHORIZED') throw error
      session.assertCurrent(context.generation)
      invalidate('unauthenticated')
      return
    }
    return verify(payload, context)
  }

  function refreshOwned(epoch, expectedUser, generation) {
    const { signal } = session.snapshot()
    return coordinator.coordinate(async () => {
      session.assertCurrent(generation)
      if (!epoch) throw new ApiError('DISPLACED')
      return refreshUnderLock({ epoch, generation, signal, expectedUser })
    }).catch((error) => {
      throw report(error, generation, (next) => refreshOwned(epoch, expectedUser, next))
    })
  }

  function refresh(generation = session.snapshot().generation) {
    session.assertCurrent(generation)
    if (refreshFlight?.generation === generation) return refreshFlight.promise
    const promise = refreshOwned(coordinator.currentEpoch(), store.getState().auth.user, generation)
      .finally(() => {
        if (refreshFlight?.promise === promise) refreshFlight = undefined
      })
    refreshFlight = { generation, promise }
    return promise
  }

  async function acquireAndRestore(takeover, generation) {
    const { signal } = session.snapshot()
    try {
      return await coordinator.coordinate(async () => {
        session.assertCurrent(generation)
        getBaseUrl()
        const epoch = await coordinator.acquire(takeover)
        session.assertCurrent(generation)
        return refreshUnderLock({ epoch, generation, signal }, !takeover)
      })
    } catch (error) {
      throw report(error, generation, (next) => acquireAndRestore(takeover, next))
    }
  }

  function initialize() {
    startup ??= acquireAndRestore(false, session.snapshot().generation).catch(() => undefined)
    return startup
  }

  async function retrySignIn(generation, logoutError) {
    try {
      await coordinator.coordinate(async () => {
        session.assertCurrent(generation)
        await coordinator.acquire(false)
        session.assertCurrent(generation)
        retryWork = undefined
        publish('unauthenticated', { error: logoutError, errorMessage: unconfirmedLogout })
      })
    } catch (error) {
      throw report(error, generation, (next) => retrySignIn(next, logoutError))
    }
  }

  function retryCoordination() {
    if (retryFlight) return retryFlight
    if (store.getState().auth.status !== 'coordination-busy' || !retryWork) return Promise.resolve()
    retryFlight = retryWork(session.snapshot().generation).finally(() => { retryFlight = undefined })
    return retryFlight
  }

  async function login({ email, password }, { signal } = {}) {
    const { status } = store.getState().auth
    if (status === 'displaced') throw new ApiError('DISPLACED')
    if (status === 'recovery-required') throw new ApiError('RECOVERY_REQUIRED')
    if (signal?.aborted) throw new ApiError('CANCELLED')
    invalidate('initializing')
    const { generation, signal: localSignal } = session.snapshot()
    const verificationSignal = signal ? AbortSignal.any([signal, localSignal]) : localSignal
    try {
      return await coordinator.coordinate(async () => {
        session.assertCurrent(generation)
        if (verificationSignal.aborted) throw new ApiError('CANCELLED')
        getBaseUrl()
        const epoch = await coordinator.acquire(false)
        session.assertCurrent(generation)
        if (verificationSignal.aborted) throw new ApiError('CANCELLED')
        coordinator.suppressRestore(epoch)
        // The tab owns the cookie write after dispatch. Caller cancellation still gates verification.
        const payload = await coordinator.mutate(epoch, 'login', () =>
          readIssued(auth.login({ email, password })))
        return verify(payload, { epoch, generation, signal: verificationSignal, explicitLogin: true })
      })
    } catch (error) {
      const outcome = verificationSignal.aborted && error?.definitive ? new ApiError('CANCELLED') : error
      throw report(outcome, generation, retrySignIn)
    }
  }

  function logout(allDevices = false) {
    if (allDevices !== true) return signOut(false)
    logoutAllFlight ??= signOut(true).finally(() => { logoutAllFlight = undefined })
    return logoutAllFlight
  }

  async function signOut(allDevices) {
    const { status, user: expectedUser } = store.getState().auth
    if (status === 'recovery-required') throw new ApiError('RECOVERY_REQUIRED')
    if (status === 'displaced') return { revoked: false }
    const token = session.bearer()
    const epoch = coordinator.currentEpoch()
    let { generation } = session.snapshot()
    let suppressionSaved = false
    function suppressRestore() {
      coordinator.suppressRestore(epoch)
      suppressionSaved = true
      restoreBlocked = true
    }
    try {
      if (!epoch || !token) return { revoked: false }
      if (!allDevices) {
        suppressRestore()
        invalidate('unauthenticated')
        generation = session.snapshot().generation
      }
      if (allDevices && refreshFlight?.generation === generation) await refreshFlight.promise
      await coordinator.coordinate(async () => {
        session.assertCurrent(generation)
        let bearer = token
        if (allDevices) {
          coordinator.assertOwner(epoch)
          const intended = logoutSession(token, expectedUser)
          bearer = session.bearer()
          const current = logoutSession(bearer, expectedUser)
          if (current.sid !== intended.sid) throw new ApiError('STALE_SESSION')
          // A refused renewal can leave the refresh cookie valid.
          suppressRestore()
          if (current.exp * 1000 <= Date.now() + 5000) {
            const renewed = await coordinator.mutate(epoch, 'refresh', () => readIssued(auth.refresh()))
            session.assertCurrent(generation)
            if (!sameUser(expectedUser, renewed.user) || logoutSession(renewed.accessToken, expectedUser).sid !== intended.sid) {
              throw new ApiError('STALE_SESSION')
            }
            bearer = renewed.accessToken
          }
        }
        await coordinator.mutate(epoch, 'logout', async () => {
          const result = await (allDevices ? auth.logoutAll(bearer) : auth.logout(bearer))
          if (result.data !== null) throw new ApiError('INVALID_RESPONSE')
        })
        if (allDevices && session.snapshot().generation === generation) invalidate('unauthenticated')
      })
      return { revoked: true }
    } catch (raw) {
      const error = normalizeError(raw)
      if (session.snapshot().generation === generation) {
        if (allDevices || !suppressionSaved) {
          restoreBlocked = true
          session.invalidate()
        }
        if (error.code === 'RECOVERY_REQUIRED') {
          publish('recovery-required', { error, reset: allDevices })
        } else if (!suppressionSaved) {
          publish('unavailable', { error, errorMessage: incompleteLogout, reset: true })
        } else if (error.code === 'COORDINATION_BUSY' && !error.status) {
          invalidate('coordination-busy', { ...error, message: unconfirmedLogout },
            (next) => retrySignIn(next, error))
        } else {
          publish('unauthenticated', { error, errorMessage: unconfirmedLogout, reset: allDevices })
        }
      }
      throw error
    }
  }

  async function changePassword({ currentPassword, newPassword }, { signal } = {}) {
    if (signal?.aborted) throw new ApiError('CANCELLED')
    const { generation } = session.snapshot()
    const epoch = coordinator.currentEpoch()
    try {
      await coordinator.coordinate(async () => {
        session.assertCurrent(generation)
        if (signal?.aborted) throw new ApiError('CANCELLED')
        const token = session.bearer()
        if (!token) throw new ApiError('UNAUTHORIZED')
        getBaseUrl()

        // After dispatch the tab owns settlement, including a cleared cookie.
        await coordinator.mutate(epoch, 'change-password', async () => {
          const { data } = await auth.changePassword(token, { currentPassword, newPassword })
          if (data !== null) throw new ApiError('INVALID_RESPONSE')
          restoreBlocked = true
          coordinator.suppressRestore(epoch)
        })
        if (session.snapshot().generation === generation) invalidate('unauthenticated')
        coordinator.release()
      })
    } catch (raw) {
      const error = normalizeError(raw)
      if (['RECOVERY_REQUIRED', 'DISPLACED'].includes(error.code) ||
          (error.definitive && error.status === 401)) throw report(error, generation)
      session.assertCurrent(generation)
      throw error
    }
  }

  function takeover() {
    if (store.getState().auth.status === 'recovery-required') {
      return Promise.reject(new ApiError('RECOVERY_REQUIRED'))
    }
    invalidate('initializing')
    return acquireAndRestore(true, session.snapshot().generation)
  }

  const client = createApiClient({ send, session, refresh })
  async function requestEmailChange(credentials) {
    const { generation } = session.snapshot()
    const token = session.bearer()
    if (!token) throw new ApiError('UNAUTHORIZED')
    const { data } = await auth.requestEmailChange(token, credentials)
    session.assertCurrent(generation)
    if (data?.accepted !== true) throw new ApiError('INVALID_RESPONSE')
  }
  async function readTeacherSelf(actorId, callerSignal) {
    const { generation, revision, signal: sessionSignal } = session.snapshot()
    const signal = callerSignal ? AbortSignal.any([callerSignal, sessionSignal]) : sessionSignal

    function assertTeacher() {
      session.assertCurrent(generation)
      if (signal.aborted) throw new ApiError('CANCELLED')
      const { status, user } = store.getState().auth
      if (!session.bearer() || status !== 'authenticated') throw new ApiError('UNAUTHORIZED', { status: 401 })
      if (user?.id !== actorId || user?.role !== 'teacher') throw new ApiError('FORBIDDEN', { status: 403 })
    }

    async function read() {
      assertTeacher()
      let data
      try {
        ({ data } = await auth.me(session.bearer(), signal))
      } finally {
        assertTeacher()
      }
      const identity = projectUser(data)
      if (identity.id !== actorId || identity.role !== 'teacher') throw new ApiError('FORBIDDEN', { status: 403 })
      return data
    }

    try {
      return await read()
    } catch (error) {
      if (error.status !== 401 || signal.aborted) throw error
      assertTeacher()
      if (session.snapshot().revision === revision) await refresh(generation)
      return read()
    }
  }

  function observeRealtimeCredentials(listener) {
    let revision
    function sync() {
      const snapshot = session.snapshot()
      if (snapshot.revision === revision) return
      revision = snapshot.revision
      const { status, user } = store.getState().auth
      const accessToken = session.bearer()
      listener(status === 'authenticated' && accessToken && user ? {
        actorId: user.id, accessToken, generation: snapshot.generation, revision,
      } : null)
    }
    const unsubscribe = store.subscribe(sync)
    sync()
    return unsubscribe
  }

  return Object.freeze({
    observeRealtimeCredentials, readTeacherSelf,
    initialize, login, logout, changePassword, takeover, retryCoordination, client, requestEmailChange,
    acceptInvitation: auth.acceptInvitation, forgotPassword: auth.forgotPassword,
    resetPassword: auth.resetPassword, confirmEmailChange: auth.confirmEmailChange,
  })
}
