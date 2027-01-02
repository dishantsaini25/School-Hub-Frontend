import { useEffect, useEffectEvent, useState } from 'react'
import { isDenial } from './data.js'

const loading = { status: 'loading' }

export function useConversationRead(read, onSettled) {
  const [attempt, setAttempt] = useState({ background: false })
  const [result, setResult] = useState(null)
  const settle = useEffectEvent((startedAttempt, startedRead, outcome) => {
    if (attempt !== startedAttempt || read !== startedRead) return
    setResult((previous) => {
      if (outcome.status === 'error' && attempt.background && !isDenial(outcome.error) &&
        previous?.read === read && previous.status === 'ready')
        return { ...previous, attempt }
      return { attempt, read, ...outcome }
    })
    onSettled?.(outcome)
  })

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller

    async function load() {
      // An abandoned effect, including StrictMode's first setup, need not dispatch a read.
      await Promise.resolve()
      if (signal.aborted) return
      try {
        const data = await read(signal)
        if (!signal.aborted) settle(attempt, read, { status: 'ready', data })
      } catch (error) {
        if (signal.aborted || ['CANCELLED', 'STALE_SESSION'].includes(error?.code)) return
        settle(attempt, read, { status: 'error', error })
      }
    }

    void load()
    return () => controller.abort()
  }, [attempt, read])

  const previousReady = result?.read === read && result.status === 'ready'
  const refreshing = attempt.background && previousReady && result.attempt !== attempt
  return {
    ...((result?.attempt === attempt && result?.read === read) || refreshing ? result : loading),
    refreshing,
    retry: () => setAttempt({ background: false }),
    revalidate: () => setAttempt({ background: true }),
  }
}
