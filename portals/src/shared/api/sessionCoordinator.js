const ownerLock = 'schoolhub.portal.owner'
const transitionLock = 'schoolhub.portal.transition'
const ownerKey = 'schoolhub.portal.ownership'
const operationKey = 'schoolhub.portal.unresolved'
const suppressionKey = 'schoolhub.portal.restore-suppressed'

export class CoordinationError extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}

export function createSessionCoordinator({ locks, storage, channel, uuid, waitMs = 3000 } = {}) {
  let ownerId
  let owner
  let releaseLock
  let onDisplaced = () => {}
  let transitioning = false
  let displaced = false

  function storageCall(method, ...args) {
    try {
      return storage[method](...args)
    } catch {
      throw new CoordinationError('COORDINATION_UNAVAILABLE')
    }
  }

  function ready() {
    if (!locks || !storage || !channel || !uuid) {
      throw new CoordinationError('COORDINATION_UNAVAILABLE')
    }
    // A released lock cannot establish what happened to an abandoned HTTP request.
    // Keep the marker until a definitive response. Recovery requires a separate cookie jar.
    if (storageCall('getItem', operationKey) !== null) {
      throw new CoordinationError('RECOVERY_REQUIRED')
    }
  }

  function release() {
    owner = undefined
    releaseLock?.()
    releaseLock = undefined
  }

  if (channel) {
    channel.onmessage = ({ data }) => {
      if (!transitioning && owner && data?.type === 'takeover' && data.epoch === owner.epoch) {
        displaced = true
        try {
          onDisplaced()
        } finally {
          release()
        }
      }
    }
  }

  async function coordinate(work) {
    if (!locks || !storage || !channel || !uuid) {
      throw new CoordinationError('COORDINATION_UNAVAILABLE')
    }
    try {
      return await locks.request(transitionLock, { signal: AbortSignal.timeout(waitMs) }, async () => {
        ready()
        transitioning = true
        try {
          return await work()
        } finally {
          transitioning = false
        }
      })
    } catch (error) {
      if (['AbortError', 'TimeoutError'].includes(error?.name)) {
        throw new CoordinationError('COORDINATION_BUSY')
      }
      throw error
    }
  }

  function assertOwner(epoch) {
    if (!owner || owner.epoch !== epoch || storageCall('getItem', ownerKey) !== owner.record) {
      throw new CoordinationError('DISPLACED')
    }
  }

  async function acquire(takeover) {
    if (!transitioning) throw new CoordinationError('COORDINATION_UNAVAILABLE')
    if (owner) {
      assertOwner(owner.epoch)
      return owner.epoch
    }
    if (displaced && !takeover) throw new CoordinationError('DISPLACED')
    if (takeover) {
      const record = storageCall('getItem', ownerKey)
      if (record) {
        try {
          const { epoch } = JSON.parse(record)
          if (typeof epoch === 'string') channel.postMessage({ type: 'takeover', epoch })
        } catch {
          // The owner lock remains authoritative if metadata or notification fails.
        }
      }
    }
    const options = takeover ? { signal: AbortSignal.timeout(waitMs) } : { ifAvailable: true }
    return new Promise((resolve, reject) => {
      locks.request(ownerLock, options, (lock) => {
        if (!lock) {
          displaced = true
          reject(new CoordinationError('DISPLACED'))
          return
        }
        ownerId ??= uuid()
        const epoch = uuid()
        const record = JSON.stringify({ id: ownerId, epoch })
        storageCall('setItem', ownerKey, record)
        owner = { epoch, record }
        displaced = false
        const held = new Promise((unlock) => { releaseLock = unlock })
        resolve(epoch)
        return held
      }).catch(reject)
    })
  }

  return {
    onDisplaced(handler) { onDisplaced = handler },
    release,
    coordinate,
    acquire,
    assertOwner,
    currentEpoch: () => owner?.epoch,
    restoreSuppressed: () => storageCall('getItem', suppressionKey) !== null,
    suppressRestore(epoch) {
      assertOwner(epoch)
      storageCall('setItem', suppressionKey, '1')
    },
    allowRestore: () => storageCall('removeItem', suppressionKey),
    async mutate(epoch, kind, dispatch) {
      // Holding the transition lock covers dispatch through the definitive outcome.
      if (!transitioning) throw new CoordinationError('COORDINATION_UNAVAILABLE')
      ready()
      assertOwner(epoch)
      storageCall('setItem', operationKey, JSON.stringify({ epoch, kind }))
      let result
      try {
        result = await dispatch()
      } catch (error) {
        if (!error?.definitive) throw new CoordinationError('RECOVERY_REQUIRED')
        complete(epoch)
        throw error
      }
      complete(epoch)
      return result
    },
  }

  function complete(epoch) {
    try {
      assertOwner(epoch)
      storageCall('removeItem', operationKey)
    } catch {
      throw new CoordinationError('RECOVERY_REQUIRED')
    }
  }
}

export function browserCoordinator() {
  try {
    if (!globalThis.navigator?.locks || !globalThis.BroadcastChannel ||
        !globalThis.crypto?.randomUUID || !globalThis.localStorage) {
      return createSessionCoordinator()
    }
    return createSessionCoordinator({
      locks: globalThis.navigator.locks,
      storage: globalThis.localStorage,
      channel: new globalThis.BroadcastChannel('schoolhub.portal.session'),
      uuid: () => globalThis.crypto.randomUUID(),
    })
  } catch {
    return createSessionCoordinator()
  }
}
