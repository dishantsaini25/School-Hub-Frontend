import test from 'node:test'
import assert from 'node:assert/strict'
import {
  matchesSend, parseConversation, parseMessage, parseNotification, parsePage, parsePendingLeaves, trimmedText,
  validateConversationRead, validateLeaveDecision, validateNotificationRead, validateSentMessage,
} from './communication-data.js'

const id = (n) => String(n).padStart(24, '0')
const actor = id(1)
const student = id(2)
const base = { _id: id(3), archived: false, createdAt: '2026-12-19T10:00:00.000Z' }
const invalid = { code: 'INVALID_RESPONSE' }
const conversation = { ...base, teacherId: actor, studentId: student, otherId: student }

test('validates trimmed decision remarks and message bounds', () => {
  assert.equal(trimmedText('  reason  ', 180), 'reason')
  assert.equal(trimmedText(' ', 180), null)
  assert.equal(trimmedText(null, 2000), null)
  assert.equal(trimmedText('a'.repeat(181), 180), null)
  assert.equal(trimmedText('a'.repeat(2000), 2000).length, 2000)
  assert.equal(trimmedText('a'.repeat(2001), 2000), null)
})

test('accepts pending leave rows and validates decisions against the original record and exact note', () => {
  const leave = { ...base, studentId: student, parentId: id(4), sectionId: id(5),
    fromDate: '2026-12-19', toDate: '2026-12-20', reason: 'Appointment', status: 'pending' }
  const body = { status: 'approved', note: 'Checked' }
  assert.deepEqual(parsePendingLeaves([leave]), [leave])
  assert.throws(() => parsePendingLeaves([{ ...leave, status: 'approved' }]), invalid)
  assert.throws(() => parsePendingLeaves([{ ...leave, fromDate: '2026-02-30' }]), invalid)
  assert.deepEqual(validateLeaveDecision({ ...leave, ...body }, leave, body), { ...leave, ...body })
  assert.throws(() => validateLeaveDecision({ ...leave, ...body, studentId: id(8) }, leave, body), invalid)
  assert.throws(() => validateLeaveDecision({ ...leave, ...body, note: 'Other' }, leave, body), invalid)
})

test('rejects notification scope, identity and read-state mismatches and invalid pagination', () => {
  const row = { ...base, userId: actor, text: 'Notice', read: false }
  const response = { data: [row], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } }
  const parse = (item) => parseNotification(item, actor)
  assert.deepEqual(parsePage(response, 1, parse).rows, [row])
  assert.throws(() => parsePage(response, 2, parse), invalid)
  assert.throws(() => parsePage({ ...response, data: [row, row] }, 1, parse), invalid)
  assert.throws(() => parseNotification({ ...row, userId: student }, actor), invalid)
  assert.throws(() => validateNotificationRead(row, row._id, actor), invalid)
  assert.throws(() => validateNotificationRead({ ...row, read: true }, id(7), actor), invalid)
  assert.equal(validateNotificationRead({ ...row, read: true }, row._id, actor).read, true)
})

test('validates conversation membership projections and exact send identity', () => {
  const payload = { text: 'Message', clientMsgId: 'some-id' }
  const row = { ...base, _id: id(6), conversationId: conversation._id, senderId: actor, read: false, ...payload }
  assert.deepEqual(parseConversation(conversation, actor), conversation)
  assert.throws(() => parseConversation(conversation, student), invalid)
  assert.throws(() => parseMessage({ ...row, senderId: id(8) }, conversation), invalid)
  assert.throws(() => validateSentMessage({ ...row, senderId: student }, conversation, payload), invalid)
  assert.throws(() => validateSentMessage({ ...row, conversationId: id(9) }, conversation, payload), invalid)
  assert.deepEqual(validateSentMessage(row, conversation, payload), row)
  assert.equal(matchesSend({ ...row, clientMsgId: 'different' }, actor, payload), false)
  assert.throws(() => validateConversationRead({ updated: -1 }), invalid)
  assert.deepEqual(validateConversationRead({ updated: 0 }), { updated: 0 })
})
