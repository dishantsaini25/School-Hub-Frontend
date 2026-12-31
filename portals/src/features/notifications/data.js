import { active, isId, nonempty, parsePage, requireResponse, time } from '../communication/data.js'

export const notificationPageSize = 25

function projectNotification(row, actorId) {
  requireResponse(active(row) && isId(actorId) && row.userId === actorId &&
    typeof row.read === 'boolean' && nonempty(row.text) && time(row.createdAt))
  const { _id, text, read, createdAt } = row
  return { _id, text, read, createdAt }
}

export function parseNotificationPage(envelope, actorId, page) {
  requireResponse(isId(actorId))
  return parsePage(envelope, page, (row) => projectNotification(row, actorId))
}

export function parseReadAcknowledgement(data, actorId, previous) {
  const row = projectNotification(data, actorId)
  requireResponse(row._id === previous._id && row.read && row.text === previous.text && row.createdAt === previous.createdAt)
  return row
}
