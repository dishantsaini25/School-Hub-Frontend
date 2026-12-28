import { isId } from './dashboard-data.js'

import { active, nonempty, time, requireResponse, parseRows } from '../communication/data.js'
export { parseRows, parsePage, parseConversation, parseMessage, matchesSend, validateSentMessage, validateConversationRead, isDenial, trimmedText } from '../communication/data.js'

const date = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  time(value) && new Date(value).toISOString().slice(0, 10) === value
function parseLeave(row) {
  requireResponse(active(row) && [row.studentId, row.parentId, row.sectionId].every(isId) &&
    date(row.fromDate) && date(row.toDate) && row.fromDate <= row.toDate && nonempty(row.reason) &&
    ['pending', 'approved', 'rejected'].includes(row.status))
  return row
}

export function parsePendingLeaves(rows) {
  return parseRows(rows, (row) => {
    const leave = parseLeave(row)
    requireResponse(leave.status === 'pending')
    return leave
  })
}

export function validateLeaveDecision(row, original, decision) {
  const leave = parseLeave(row)
  requireResponse(['_id', 'studentId', 'parentId', 'sectionId', 'fromDate', 'toDate', 'reason']
    .every((key) => leave[key] === original[key]) && leave.status === decision.status && leave.note === decision.note)
  return leave
}

export function parseNotification(row, actorId) {
  requireResponse(active(row) && isId(actorId) && row.userId === actorId && nonempty(row.text) &&
    typeof row.read === 'boolean' && time(row.createdAt))
  return row
}

export function validateNotificationRead(row, id, actorId) {
  const notification = parseNotification(row, actorId)
  requireResponse(notification._id === id && notification.read === true)
  return notification
}
