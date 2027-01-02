import test from 'node:test'
import assert from 'node:assert/strict'
import { exactConversation, parseConversation, parseTeacherChoices, validateSentMessage } from './data.js'
import { clearCreation, creationKey, ownsCreation, readCreation, startCreation } from './creation-recovery.js'

const id = (n) => String(n).padStart(24, '0')
const row = { _id: id(1), teacherId: id(2), studentId: id(3), otherId: id(3), archived: false,
  createdAt: '2026-12-19T10:00:00.000Z' }
const parent = { ...row, _id: id(4), otherId: id(5) }
const attemptId = '00000000-0000-4000-8000-000000000001'
const invalidResponse = { code: 'INVALID_RESPONSE' }

test('conversation identities are checked by role and recovery matches the exact child and participant', () => {
  assert.equal(parseConversation(row, row.studentId, 'student'), row)
  assert.equal(parseConversation(parent, parent.otherId, 'parent'), parent)
  assert.equal(parseConversation(parent, parent.teacherId, 'teacher'), parent)
  assert.throws(() => parseConversation(parent, row.studentId, 'student'), invalidResponse)
  assert.throws(() => parseConversation(row, row.otherId, 'parent'), invalidResponse)
  assert.throws(() => parseConversation(parent, id(8), 'parent'), invalidResponse)
  const target = { actorId: parent.otherId, studentId: row.studentId, teacherId: row.teacherId }
  assert.equal(exactConversation([{ ...parent, studentId: id(9) }, row, parent], target), parent)
  assert.equal(exactConversation([row], target), undefined)
})

test('checks the sending actor along with the conversation, text and client ID', () => {
  const payload = { clientMsgId: attemptId, text: 'A synthetic message' }
  const reply = { ...payload, _id: id(6), conversationId: parent._id, senderId: parent.otherId,
    archived: false, createdAt: row.createdAt, read: false }
  assert.equal(validateSentMessage(reply, parent, payload, parent.otherId), reply)
  assert.throws(() => validateSentMessage({ ...reply, senderId: parent.teacherId }, parent, payload, parent.otherId), invalidResponse)
})

test('directory choices deduplicate populated teachers and discard missing references', () => {
  const allocation = { _id: id(12), sectionId: id(13), archived: false,
    teacherId: { _id: id(2), name: 'Example teacher' }, subjectId: { _id: id(14), name: 'Science' } }
  assert.deepEqual(parseTeacherChoices([allocation, { ...allocation, _id: id(15) },
    { ...allocation, _id: id(16), teacherId: null },
    { ...allocation, _id: id(17), subjectId: { _id: id(19), name: 'History' } },
  ]), [{ id: id(2), name: 'Example teacher', subjects: ['Science', 'History'] }])
  assert.throws(() => parseTeacherChoices([{ ...allocation, teacherId: { name: 'Unverified' } }]), invalidResponse)
})

test('creation recovery verifies storage, scopes by actor and child, and preserves newer attempts', () => {
  const values = new Map()
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key) }
  const marker = { actorId: parent.otherId, studentId: parent.studentId, teacherId: parent.teacherId, attemptId }
  const key = creationKey(marker.actorId, marker.studentId)
  assert.equal(startCreation(marker, { ...storage, setItem() {} }).started, false)
  assert.equal(startCreation(marker, storage).started, true)
  assert.deepEqual(JSON.parse(values.get(key)), marker)
  const recovered = readCreation(marker.actorId, marker.studentId, storage)
  assert.equal(ownsCreation(recovered, marker), true)
  for (const field of ['actorId', 'studentId', 'teacherId']) {
    assert.equal(ownsCreation(recovered, { ...marker, [field]: id(90) }), false)
  }
  assert.equal(readCreation(id(9), marker.studentId, storage).kind, 'empty')
  assert.equal(readCreation(marker.actorId, id(9), storage).kind, 'empty')
  assert.equal(startCreation(marker, storage).started, false)
  assert.equal(clearCreation(marker, storage).kind, 'empty')
  const newer = { ...marker, attemptId: attemptId.slice(0, -1) + '2' }
  assert.equal(startCreation(newer, storage).started, true)
  assert.equal(ownsCreation(readCreation(marker.actorId, marker.studentId, storage), marker), false)
  assert.deepEqual(clearCreation(marker, storage).marker, newer)
  values.set(key, JSON.stringify({ ...newer, text: 'Unexpected private content' }))
  assert.equal(readCreation(marker.actorId, marker.studentId, storage).kind, 'blocked')
})

test('conversation cursor pages reject data for another child and malformed pagination', async () => {
  const { parseConversationPage } = await import('./data.js')
  const actorId = '1'.repeat(24)
  const studentId = '2'.repeat(24)
  const teacherId = '3'.repeat(24)
  const row = { _id: '4'.repeat(24), studentId, teacherId, otherId: actorId, archived: false,
    createdAt: '2026-12-20T10:00:00.000Z' }
  const pagination = { limit: 25, hasMore: false, nextCursor: null }
  assert.deepEqual(parseConversationPage({ data: [row], pagination }, actorId, 'parent', { studentId }),
    { rows: [row], pagination })
  assert.throws(() => parseConversationPage({ data: [row], pagination }, actorId, 'parent', { studentId: actorId }))
  assert.throws(() => parseConversationPage({ data: [row], pagination: { ...pagination, hasMore: true } }, actorId, 'parent'))
})
