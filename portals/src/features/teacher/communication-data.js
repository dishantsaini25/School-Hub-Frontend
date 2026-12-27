import { ApiError } from '../../shared/api/errors.js'
import { isId, isRecord } from './dashboard-data.js'

function requireResponse(condition) {
  if (!condition) throw new ApiError('INVALID_RESPONSE')
}

const nonempty = (value) => typeof value === 'string' && value.trim().length > 0
const time = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value))
const date = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  time(value) && new Date(value).toISOString().slice(0, 10) === value
const active = (row) => isRecord(row) && isId(row._id) && row.archived === false

export function parseRows(rows, parse) {
  requireResponse(Array.isArray(rows))
  const parsed = rows.map(parse)
  requireResponse(new Set(parsed.map(({ _id }) => _id)).size === rows.length)
  return parsed
}

export function parsePage(response, expectedPage, parse) {
  const p = response?.pagination
  requireResponse(isRecord(p) && Number.isSafeInteger(p.total) && p.total >= 0 &&
    p.page === expectedPage && p.limit === 25 && p.totalPages === Math.ceil(p.total / p.limit))
  const rows = parseRows(response.data, parse)
  requireResponse(rows.length <= p.limit)
  return { rows, pagination: p }
}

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

export function parseConversation(row, actorId) {
  requireResponse(active(row) && [row.studentId, row.teacherId, row.otherId].every(isId) &&
    row.teacherId === actorId && row.otherId !== actorId && time(row.createdAt))
  return row
}

export function parseMessage(row, conversation) {
  requireResponse(active(row) && row.conversationId === conversation._id &&
    [conversation.teacherId, conversation.otherId].includes(row.senderId) && nonempty(row.text) &&
    nonempty(row.clientMsgId) && typeof row.read === 'boolean' && time(row.createdAt))
  return row
}

export function matchesSend(row, actorId, payload) {
  return row.senderId === actorId && row.clientMsgId === payload.clientMsgId && row.text === payload.text
}

export function validateSentMessage(row, conversation, payload) {
  requireResponse(matchesSend(parseMessage(row, conversation), conversation.teacherId, payload))
  return row
}

export function validateConversationRead(data) {
  requireResponse(isRecord(data) && Number.isSafeInteger(data.updated) && data.updated >= 0)
  return data
}

export function isDenial(error) {
  return [401, 403, 404].includes(error?.status)
}

export function trimmedText(value, max) {
  if (typeof value !== 'string') return null
  const clean = value.trim()
  return clean.length > 0 && clean.length <= max ? clean : null
}
