import { apiClient, store } from '../../app/store.js'
import { ApiError } from '../../shared/api/errors.js'
import { isId } from '../communication/data.js'
import { notificationPageSize, parseNotificationPage, parseReadAcknowledgement } from './data.js'

function requireRecipient(actorId, role) {
  const { status, user } = store.getState().auth
  if (status !== 'authenticated' || user?.role !== role || user.id !== actorId) {
    throw new ApiError('STALE_SESSION', { definitive: true })
  }
}

export async function readNotifications(actorId, role, page, signal) {
  requireRecipient(actorId, role)
  const envelope = await apiClient.get('/notifications', { params: { page, limit: notificationPageSize }, signal })
  return parseNotificationPage(envelope, actorId, page)
}

export async function markNotificationRead(actorId, role, previous) {
  requireRecipient(actorId, role)
  if (!isId(previous._id)) throw new ApiError('INVALID', { definitive: true })
  const { data } = await apiClient.patch(`/notifications/${previous._id}/read`, {})
  return parseReadAcknowledgement(data, actorId, previous)
}
