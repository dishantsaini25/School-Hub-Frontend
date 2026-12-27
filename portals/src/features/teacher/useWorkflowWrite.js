import { useLayoutEffect, useRef, useState } from 'react'
import { isDenial } from './communication-data.js'

export function useWorkflowWrite(scope, refresh) {
  const [outcomes, setOutcomes] = useState({})
  const [pending, setPending] = useState(null)
  const lock = useRef(false)
  const current = useRef(null)
  useLayoutEffect(() => {
    current.current = scope
    return () => { current.current = null }
  }, [scope])

  function forget(key) {
    setOutcomes((previous) => {
      const next = { ...previous }
      delete next[key]
      return next
    })
  }

  async function run(key, payload, send, { retry = false, onSuccess } = {}) {
    const earlier = outcomes[key]
    if (current.current !== scope || lock.current || (earlier?.kind === 'uncertain' && !retry)) return
    lock.current = true
    setPending(key)
    let result
    let failure
    try {
      result = await send()
    } catch (error) {
      failure = error
    }
    lock.current = false
    if (current.current === null) return
    setPending(null)
    const kind = !failure ? 'success' : !failure.definitive || earlier?.kind === 'uncertain' ? 'uncertain'
      : failure.status === 409 ? 'conflict' : isDenial(failure) ? 'denied' : 'rejected'
    setOutcomes((previous) => ({ ...previous, [key]: { kind, payload } }))
    if (!failure) onSuccess?.(result)
    if (current.current !== scope && !isDenial(failure)) return
    if (kind !== 'rejected' || isDenial(failure)) refresh(failure)
  }

  return { pending, outcomes, run, forget }
}

export function outcomeMessage(kind) {
  return {
    success: 'The server accepted the change. Check the refreshed list for the current state.',
    uncertain: 'The earlier request outcome is unknown. No automatic retry was made.',
    conflict: 'The server reported a conflict. Review the refreshed state before making another change.',
    denied: 'The server denied this action. Access must be checked again.',
    rejected: 'The server rejected this action. Check the current state before trying again.',
  }[kind]
}
