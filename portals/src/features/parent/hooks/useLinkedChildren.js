import { useSelector } from 'react-redux'
import { ApiError } from '../../../shared/api/errors.js'
import { studentIdPattern } from '../academicData.js'
import { getLinkedChildren } from '../api.js'
import { selectParentSession } from '../childSlice.js'
import { useParentRead } from './useParentRead.js'

const emptyChildren = []

export function parseLinkedChildren(records) {
  if (!Array.isArray(records)) throw new ApiError('INVALID_RESPONSE')

  const seen = new Set()
  return records.map((link) => {
    const student = link?.studentId
    if (typeof student?._id !== 'string' || !studentIdPattern.test(student._id) ||
      typeof student.name !== 'string' || !student.name.trim() || seen.has(student._id) ||
      typeof link.relation !== 'string' || !link.relation.trim()) {
      throw new ApiError('INVALID_RESPONSE')
    }
    seen.add(student._id)
    return { id: student._id, name: student.name, relation: link.relation }
  })
}

async function loadChildren(_, signal) {
  return parseLinkedChildren(await getLinkedChildren(signal))
}

export function useLinkedChildren() {
  const session = useSelector(selectParentSession)
  const read = useParentRead({ session, enabled: Boolean(session), load: loadChildren })
  const children = read.data ?? emptyChildren
  const status = read.status === 'success' && !children.length ? 'empty' : read.status
  return { ...read, status, children, session }
}
