import { useEffect, useState } from 'react'
import { readAccount } from '../accounts/api.js'

export function useAcademicAccountNames(scope, ids) {
  const key = [...new Set(ids.filter(Boolean))].sort().join(',')
  const [settled, setSettled] = useState(null)
  useEffect(() => {
    if (!key) return
    const controller = new AbortController()
    const pendingIds = key.split(',')
    const names = new Map()
    async function load() {
      for (let index = 0; index < pendingIds.length && !controller.signal.aborted; index += 4) {
        await Promise.all(pendingIds.slice(index, index + 4).map(async (id) => {
          try {
            const row = await readAccount(scope, id, controller.signal, { status: 'all' })
            names.set(id, row.name + (row.archived ? ' (archived)' : ''))
          } catch {
            // A missing account label does not block the academic list.
          }
        }))
      }
      if (!controller.signal.aborted) setSettled({ scope, key, names })
    }
    void load()
    return () => controller.abort()
  }, [scope, key])
  return settled?.scope === scope && settled.key === key ? settled.names : null
}
