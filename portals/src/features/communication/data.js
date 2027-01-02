import { ApiError } from '../../shared/api/errors.js'
export const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
export const isId = (value) => typeof value === 'string' && value.length === 24 && /^[a-f0-9]{24}$/.test(value)

export function requireResponse(condition) {
  if (!condition) throw new ApiError('INVALID_RESPONSE')
}

export const nonempty = (value) => typeof value === 'string' && value.trim().length > 0
export const time = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value))
export const active = (row) => isRecord(row) && isId(row._id) && row.archived === false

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

export function parseConversationPage(response, actorId, role, { studentId, teacherId } = {}) {
  const pagination = response?.pagination
  requireResponse(isRecord(pagination) && pagination.limit === 25 && typeof pagination.hasMore === 'boolean' &&
    (pagination.hasMore ? typeof pagination.nextCursor === 'string' &&
      /^[A-Za-z0-9_.-]{1,140}$/.test(pagination.nextCursor) : pagination.nextCursor === null))
  const rows = parseRows(response.data, (row) => {
    const parsed = parseConversation(row, actorId, role)
    requireResponse((!studentId || parsed.studentId === studentId) && (!teacherId || parsed.teacherId === teacherId))
    return parsed
  })
  requireResponse(rows.length <= pagination.limit && (!pagination.hasMore || rows.length === pagination.limit))
  return { rows, pagination }
}

export function parseConversation(row, actorId, role = 'teacher') {
  requireResponse(active(row) && [row.studentId, row.teacherId, row.otherId].every(isId) &&
    row.teacherId !== row.otherId && row.teacherId !== row.studentId && time(row.createdAt) &&
    ((role === 'teacher' && row.teacherId === actorId) ||
      (row.otherId === actorId && ((role === 'student' && row.studentId === actorId) ||
        (role === 'parent' && row.studentId !== actorId)))))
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

export function validateSentMessage(row, conversation, payload, actorId = conversation.teacherId) {
  requireResponse(matchesSend(parseMessage(row, conversation), actorId, payload))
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

export function parseTeacherChoices(data) {
  requireResponse(Array.isArray(data))
  const teachers = new Map()
  for (const row of data) {
    requireResponse(active(row) && isId(row.sectionId))
    // A populated reference can be null if its account or subject is unavailable.
    if (row.teacherId === null || row.subjectId === null) continue
    requireResponse(isId(row.teacherId?._id) && nonempty(row.teacherId.name) &&
      isId(row.subjectId?._id) && nonempty(row.subjectId.name))
    const teacher = row.teacherId
    const choice = teachers.get(teacher._id) ?? { id: teacher._id, name: teacher.name, subjects: new Set() }
    requireResponse(choice.name === teacher.name)
    choice.subjects.add(row.subjectId.name)
    teachers.set(teacher._id, choice)
  }
  return [...teachers.values()].map(({ subjects, ...choice }) => ({ ...choice, subjects: [...subjects] }))
}

export function exactConversation(rows, { actorId, studentId, teacherId }) {
  return rows?.find((row) => row.otherId === actorId && row.studentId === studentId && row.teacherId === teacherId)
}
