import { apiClient, store } from '../../../app/store.js'
import { ApiError } from '../../../shared/api/errors.js'
import { parseIngestionResult, parseKnowledgeMetadata, verifyArchive } from './data.js'

function requireCurrentAdmin(actorId) {
  const { status, user } = store.getState().auth
  if (status !== 'authenticated' || user?.role !== 'admin' || user.id !== actorId) {
    throw new ApiError('STALE_SESSION', { definitive: true })
  }
}

export async function readKnowledge(actorId, signal) {
  requireCurrentAdmin(actorId)
  const { data } = await apiClient.get('/admin/knowledge', { signal })
  return parseKnowledgeMetadata(data)
}

export async function ingestKnowledge(actorId, payload) {
  requireCurrentAdmin(actorId)
  const { data } = await apiClient.post('/admin/knowledge', payload)
  return parseIngestionResult(data)
}

export async function archiveKnowledge(actorId, row, payload) {
  requireCurrentAdmin(actorId)
  const { data } = await apiClient.delete(`/admin/knowledge/${row._id}`, { data: payload })
  verifyArchive(data, row, payload.reason)
}
