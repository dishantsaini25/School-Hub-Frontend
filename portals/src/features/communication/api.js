import { apiClient } from '../../app/store.js'
import { parseConversation, parseConversationPage, parseMessage, parsePage, parseTeacherChoices, requireResponse,
  validateConversationRead, validateSentMessage } from './data.js'

export async function readConversations(actorId, role, { cursor, studentId, teacherId }, signal) {
  const scope = { studentId, teacherId }
  const response = await apiClient.get('/chat/conversations', {
    params: { limit: 25, cursor, ...scope }, signal,
  })
  return parseConversationPage(response, actorId, role, scope)
}

export async function findConversation(actorId, role, studentId, teacherId, signal) {
  const result = await readConversations(actorId, role, { studentId, teacherId }, signal)
  requireResponse(result.rows.length <= 1 && !result.pagination.hasMore)
  return result.rows[0] ?? null
}

export async function readMessages(conversation, page, signal) {
  const response = await apiClient.get('/chat/conversations/' + conversation._id + '/messages', {
    params: { page, limit: 25 }, signal,
  })
  return parsePage(response, page, (row) => parseMessage(row, conversation))
}

export async function sendMessage(conversation, payload, actorId) {
  const { data } = await apiClient.post('/chat/conversations/' + conversation._id + '/messages', payload)
  return validateSentMessage(data, conversation, payload, actorId)
}

export async function markConversationRead(conversation) {
  const { data } = await apiClient.patch('/chat/conversations/' + conversation._id + '/read', {})
  return validateConversationRead(data)
}

export async function openConversation(actorId, role, studentId, teacherId) {
  const { data } = await apiClient.post('/chat/conversations', { studentId, teacherId })
  const row = parseConversation(data, actorId, role)
  requireResponse(row.studentId === studentId && row.teacherId === teacherId)
  return row
}

export async function readTeacherChoices(role, studentId, signal) {
  const path = role === 'student' ? '/student/teachers' : '/parent/children/' + studentId + '/teachers'
  const { data } = await apiClient.get(path, { signal })
  return parseTeacherChoices(data)
}
