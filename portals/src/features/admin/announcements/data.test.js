import assert from 'node:assert/strict'
import { test } from 'node:test'
import { audiences, parseAnnouncementCount, prepareAnnouncement } from './data.js'
import { announcementRecoveryKey, clearAnnouncementRecovery, readAnnouncementRecovery, startAnnouncementRecovery } from './recovery.js'

const actor = '000000000000000000000001'
const other = '000000000000000000000002'
const uuid = (n) => () => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function storageFixture() {
  const values = new Map()
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  }
}

test('announcement validation accepts the four role values and sends only trimmed text and role', () => {
  assert.deepEqual(audiences.map(({ value }) => value), ['admin', 'teacher', 'student', 'parent'])
  for (const { value, label } of audiences) {
    assert.deepEqual(prepareAnnouncement(value, '  Hello  '), { errors: {}, payload: { role: value, text: 'Hello' }, audience: label })
  }
  assert.equal(prepareAnnouncement('admin', ` ${'a'.repeat(2000)} `).payload.text.length, 2000)
  for (const role of ['', 'all', 'Teacher', undefined]) assert.ok(prepareAnnouncement(role, 'Test').errors.role)
  for (const text of ['  ', 'a'.repeat(2001), null]) assert.ok(prepareAnnouncement('admin', text).errors.text)
})

test('successful response requires a nonnegative safe integer and accepts zero', () => {
  assert.equal(parseAnnouncementCount({ sent: 0 }), 0)
  assert.equal(parseAnnouncementCount({ sent: 19 }), 19)
  for (const data of [null, {}, { sent: -1 }, { sent: '1' }, { sent: 1.5 }, { sent: Number.MAX_SAFE_INTEGER + 1 }]) {
    assert.throws(() => parseAnnouncementCount(data), { code: 'INVALID_RESPONSE' })
  }
})

test('recovery stores only actor and attempt metadata and prevents a second unresolved attempt', () => {
  const storage = storageFixture()
  const first = startAnnouncementRecovery(actor, storage, uuid(1))
  assert.deepEqual(JSON.parse(storage.getItem(announcementRecoveryKey(actor))), { version: 1, actorId: actor, attemptId: uuid(1)() })
  assert.equal(readAnnouncementRecovery(other, storage), null)
  assert.equal(startAnnouncementRecovery(actor, storage, uuid(2)), null)
  assert.equal(clearAnnouncementRecovery(other, first, storage), false)
  assert.equal(clearAnnouncementRecovery(actor, first, storage), true)
  const second = startAnnouncementRecovery(actor, storage, uuid(2))
  assert.equal(clearAnnouncementRecovery(actor, first, storage), false)
  assert.deepEqual(readAnnouncementRecovery(actor, storage), second)
})

test('invalid markers, unsuccessful persistence and failed cleanup are detected', () => {
  const storage = storageFixture()
  assert.equal(startAnnouncementRecovery(actor, { ...storage, setItem() {} }, uuid(1)), null)
  const current = startAnnouncementRecovery(actor, storage, uuid(1))
  assert.equal(clearAnnouncementRecovery(actor, current, { ...storage, removeItem() {} }), false)
  assert.deepEqual(readAnnouncementRecovery(actor, storage), current)
  for (const corrupt of ['invalid JSON', JSON.stringify({ ...current, version: 2 }), JSON.stringify({ ...current, text: 'extra' })]) {
    storage.setItem(announcementRecoveryKey(actor), corrupt)
    assert.deepEqual(readAnnouncementRecovery(actor, storage), { unavailable: true })
    assert.equal(startAnnouncementRecovery(actor, storage, uuid(2)), null)
  }
})
