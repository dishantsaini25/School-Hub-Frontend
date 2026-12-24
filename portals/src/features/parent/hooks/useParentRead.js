import { useCallback, useEffect, useState } from 'react'
import { normalizeError } from '../../../shared/api/errors.js'

export function matchesParentRead(settled, { session, studentId, authorization, revision, attempt, load }) {
  return Boolean(settled && session && settled.session === session &&
    settled.studentId === studentId && settled.authorization === authorization &&
    settled.revision === revision && settled.attempt === attempt && settled.load === load)
}

export function useParentRead({ session, enabled, load, studentId, authorization, revision }) {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState(null)
  const retry = useCallback(() => setAttempt((previous) => previous + 1), [])

  useEffect(() => {
    if (!enabled || !session) return

    const controller = new AbortController()
    let current = true
    const request = { session, studentId, authorization, revision, attempt, load }

    async function read() {
      try {
        const data = await load(studentId, controller.signal)
        if (current) setSettled({ ...request, status: 'success', data, error: null })
      } catch (error) {
        if (current) {
          setSettled({ ...request, status: 'error', data: null, error: normalizeError(error) })
        }
      }
    }

    void read()
    return () => {
      current = false
      controller.abort()
    }
  }, [session, enabled, load, studentId, authorization, revision, attempt])

  const matches = enabled && matchesParentRead(settled, {
    session, studentId, authorization, revision, attempt, load,
  })

  return {
    status: matches ? settled.status : enabled && session ? 'loading' : 'idle',
    data: matches ? settled.data : null,
    error: matches ? settled.error : null,
    retry,
  }
}
