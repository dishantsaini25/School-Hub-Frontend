import { useEffect, useState } from 'react'
import { readKnowledge } from './api.js'

export function useKnowledgeRead(actorId) {
  const [request, setRequest] = useState({})
  const [result, setResult] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      await Promise.resolve()
      if (signal.aborted) return
      try {
        const rows = await readKnowledge(actorId, signal)
        if (!signal.aborted) setResult({ request, status: 'ready', rows })
      } catch (error) {
        if (!signal.aborted && !['CANCELLED', 'STALE_SESSION'].includes(error?.code)) setResult({ request, status: 'error', error })
      }
    }
    void load()
    return () => controller.abort()
  }, [actorId, request])

  return {
    ...(result?.request === request ? result : { status: 'loading' }),
    reviewedAttempt: request.reviewedAttempt,
    refresh: (reviewedAttempt) => setRequest({ reviewedAttempt }),
  }
}
