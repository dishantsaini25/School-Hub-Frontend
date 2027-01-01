import { useEffect, useRef, useState } from 'react'
import { readAccount } from '../accounts/api.js'

export function useAcademicAccountNames(scope, ids) {
  const key = [...new Set(ids.filter(Boolean))].sort().join(',')
  const [settled, setSettled] = useState(null)
  const previous = useRef(null)
  useEffect(() => {
    if (!key) return
    const controller = new AbortController()
    const requested = key.split(',')
    const names = new Map()
    // Reuse overlapping labels from the last list rendered in this mounted admin view.
    const cached = previous.current?.scope === scope ? previous.current.names : new Map()
    const pendingIds = requested.filter((id) => {
      if (!cached.has(id)) return true
      names.set(id, cached.get(id))
      return false
    })
    let denied = false
    async function load() {
      for (let index = 0; index < pendingIds.length && !controller.signal.aborted; index += 4) {
        await Promise.all(pendingIds.slice(index, index + 4).map(async (id) => {
          try {
            const row = await readAccount(scope, id, controller.signal, { status: 'all' })
            names.set(id, row.name + (row.archived ? ' (archived)' : ''))
          } catch (error) {
            // A missing account label does not block the academic list.
            if ([401, 403].includes(error?.status) || ['STALE_SESSION', 'DISPLACED'].includes(error?.code)) denied = true
          }
        }))
      }
      if (controller.signal.aborted) return
      const result = { scope, key, names: denied ? new Map() : names }
      previous.current = result
      setSettled(result)
    }
    void load()
    return () => controller.abort()
  }, [scope, key])
  return settled?.scope === scope && settled.key === key ? settled.names : null
}
