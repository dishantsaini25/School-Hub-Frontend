import { useSelector } from 'react-redux'
import { selectParentSession } from '../childSlice.js'
import { useParentRead } from './useParentRead.js'

export function findLinkedChild(linked, session, selectedId) {
  if (!session || linked.session !== session || linked.status !== 'success') return null
  return linked.children.find((child) => child.id === selectedId) ?? null
}

export function useLinkedChildRead(linked, load) {
  const session = useSelector(selectParentSession)
  const { selectedId, selectionRevision } = useSelector((state) => state.child)
  const child = findLinkedChild(linked, session, selectedId)
  const read = useParentRead({
    session,
    enabled: Boolean(child),
    load,
    studentId: child?.id ?? null,
    authorization: linked.children,
    revision: selectionRevision,
  })

  return { ...read, child, selectionRevision }
}
