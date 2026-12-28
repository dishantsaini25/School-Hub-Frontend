import { useEffect, useState } from 'react'

const loading = { status: 'loading' }

export function useConversationRead(read) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller

    async function load() {
      // An abandoned effect, including StrictMode's first setup, need not dispatch a read.
      await Promise.resolve()
      if (signal.aborted) return
      try {
        const data = await read(signal)
        if (!signal.aborted) setResult({ attempt, read, status: 'ready', data })
      } catch (error) {
        if (signal.aborted || ['CANCELLED', 'STALE_SESSION'].includes(error?.code)) return
        setResult({ attempt, read, status: 'error', error })
      }
    }

    void load()
    return () => controller.abort()
  }, [attempt, read])

  return {
    ...(result?.attempt === attempt && result?.read === read ? result : loading),
    retry: () => setAttempt((current) => current + 1),
  }
}
