import { apiClient, store } from '../../../app/store.js'
import { ApiError } from '../../../shared/api/errors.js'
import { parseAnnouncementCount } from './data.js'

export async function sendAnnouncement(actorId, payload) {
  const { status, user } = store.getState().auth
  if (status !== 'authenticated' || user?.role !== 'admin' || user.id !== actorId) {
    throw new ApiError('STALE_SESSION', { definitive: true })
  }
  const { data } = await apiClient.post('/admin/announcements', payload)
  return parseAnnouncementCount(data)
}
