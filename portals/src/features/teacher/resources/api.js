import { apiClient, store } from '../../../app/store.js'
import { ApiError } from '../../../shared/api/errors.js'
import { parseResource, parseResourcePage, validateResourceWrite } from './data.js'

function assertTeacher(actorId) {
  const { status, user } = store.getState().auth
  if (status !== 'authenticated' || user?.role !== 'teacher' || user.id !== actorId) {
    throw new ApiError('STALE_SESSION', { definitive: true })
  }
}

export async function readResources(actorId, params, signal) {
  assertTeacher(actorId)
  return parseResourcePage(await apiClient.get('/teacher/resources', { params, signal }), actorId, params)
}

export async function readResource(actorId, id, signal) {
  assertTeacher(actorId)
  const { data } = await apiClient.get(`/teacher/resources/${id}`, { signal })
  return parseResource(data, actorId, id)
}

export async function readResourceRecovery(actorId, marker, signal) {
  // Reconciliation always checks the authorized list. For a known target, check its current visibility too.
  await readResources(actorId, { page: 1, limit: 25 }, signal)
  if (!marker.resourceId) return
  try {
    await readResource(actorId, marker.resourceId, signal)
  } catch (error) {
    // Archival and scope loss can both produce 404. Neither proves the earlier request succeeded.
    if (error.status !== 404) throw error
  }
}

export async function writeResource(operation) {
  const { mode, original, payload } = operation
  assertTeacher(operation.actorId)
  const path = original ? `/teacher/resources/${original._id}` : '/teacher/resources'
  const { data } = await (mode === 'create' ? apiClient.post(path, payload)
    : mode === 'edit' ? apiClient.patch(path, payload) : apiClient.delete(path, { data: payload }))
  return validateResourceWrite(data, operation)
}
