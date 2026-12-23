import { ApiError } from './errors.js'

export function createSession() {
  let token
  let generation = 0
  let revision = 0
  let controller = new AbortController()

  return {
    snapshot: () => ({ generation, revision, signal: controller.signal }),
    bearer: () => token,
    assertCurrent(expected) {
      if (expected !== generation) throw new ApiError('STALE_SESSION')
    },
    setBearer(value) {
      token = value
      revision += 1
    },
    invalidate() {
      token = undefined
      generation += 1
      revision += 1
      controller.abort()
      controller = new AbortController()
    },
  }
}
