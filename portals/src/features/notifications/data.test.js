import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseNotificationPage, parseReadAcknowledgement } from './data.js'

const id = (n) => n.toString(16).padStart(24, '0')
const actor = id(1)
const raw = { _id: id(2), userId: actor, read: false, archived: false, text: 'Synthetic reminder', createdAt: '2026-12-01T00:00:00Z' }
const page = { page: 2, limit: 25, total: 26, totalPages: 2 }
const invalid = { code: 'INVALID_RESPONSE' }

test('keeps only notification presentation fields and permits an empty page', () => {
  const result = parseNotificationPage({ data: [{ ...raw, extra: 'private' }], pagination: page }, actor, 2)
  assert.deepEqual(result, { rows: [{ _id: raw._id, read: false, text: raw.text, createdAt: raw.createdAt }], pagination: page })
  assert.deepEqual(parseNotificationPage({ data: [], pagination: { ...page, page: 1, total: 0, totalPages: 0 } }, actor, 1).rows, [])
})

test('rejects wrong recipients, archived rows, malformed dates and duplicate IDs', () => {
  for (const data of [[{ ...raw, userId: id(3) }], [{ ...raw, archived: true }], [{ ...raw, createdAt: 'invalid' }], [raw, raw]]) {
    assert.throws(() => parseNotificationPage({ data, pagination: { ...page, total: 27 } }, actor, 2), invalid)
  }
})

test('rejects incorrect page, limit and total metadata', () => {
  for (const changes of [{ page: 1 }, { limit: 10 }, { totalPages: 4 }, { total: 0 }]) {
    assert.throws(() => parseNotificationPage({ data: [raw], pagination: { ...page, ...changes } }, actor, 2), invalid)
  }
  const oversized = Array.from({ length: 26 }, (_, n) => ({ ...raw, _id: id(n + 10) }))
  assert.throws(() => parseNotificationPage({ data: oversized, pagination: page }, actor, 2), invalid)
})

test('acknowledgement must match the original notification and recipient and confirm read state', () => {
  assert.equal(parseReadAcknowledgement({ ...raw, read: true }, actor, raw).read, true)
  for (const changes of [{ _id: id(3) }, { read: false }, { userId: id(3) }, { text: 'Other message' }, { archived: true }]) {
    assert.throws(() => parseReadAcknowledgement({ ...raw, read: true, ...changes }, actor, raw), invalid)
  }
})
