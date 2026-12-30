import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseIngestionResult, parseKnowledgeMetadata, prepareArchive, prepareIngestion, verifyArchive } from './data.js'
import { beginRecovery, clearRecovery, knowledgeRecoveryKey, readRecovery } from './recovery.js'

const id = (number) => number.toString(16).padStart(24, '0')
const draft = { title: ' Example ', text: ' Synthetic policy text. ', category: 'faq', audience: 'all', approved: true }
const metadata = { _id: id(1), uploadedBy: id(2), title: 'Example', category: 'faq', audience: 'all',
  archived: false, createdAt: '2026-01-01T00:00:00.000Z' }
const invalidResponse = { code: 'INVALID_RESPONSE' }
const uuid = (n) => () => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('ingestion trims title and text, checks lengths, enum values and explicit approval', () => {
  assert.deepEqual(prepareIngestion(draft).payload, { ...draft, title: 'Example', text: 'Synthetic policy text.' })
  assert.ok(prepareIngestion({ ...draft, title: 'x'.repeat(181) }).errors.title)
  assert.ok(prepareIngestion({ ...draft, text: 'x'.repeat(12001) }).errors.text)
  assert.ok(prepareIngestion({ ...draft, text: '         x ' }).errors.text)
  assert.ok(prepareIngestion({ ...draft, title: '   ' }).errors.title)
  assert.deepEqual(Object.keys(prepareIngestion({ ...draft, category: 'other', audience: 'everyone', approved: 'true' }).errors),
    ['category', 'audience', 'approved'])
  assert.equal(prepareIngestion({ ...draft, title: 'x'.repeat(180), text: 'x'.repeat(12000) }).payload.text.length, 12000)
  assert.equal(prepareIngestion({ ...draft, title: 'x', text: '0123456789' }).payload.title, 'x')
})

test('archive reason must contain 1–180 characters after trimming', () => {
  assert.deepEqual(prepareArchive(' Replaced '), { payload: { reason: 'Replaced' } })
  assert.ok(prepareArchive('   ').error)
  assert.ok(prepareArchive('x'.repeat(181)).error)
  assert.equal(prepareArchive('x'.repeat(180)).payload.reason.length, 180)
})

test('metadata projection discards raw content and vectors and rejects invalid or duplicate active identities', () => {
  const [row] = parseKnowledgeMetadata([{ ...metadata, chunks: ['protected'], vectors: [[0]], text: 'raw' }])
  assert.deepEqual(Object.keys(row), ['_id', 'title', 'category', 'audience', 'createdAt', 'uploadedBy'])
  for (const data of [[metadata, metadata], [{ ...metadata, archived: true }], [{ ...metadata, audience: 'unknown' }],
    [{ ...metadata, _id: 'wrong' }], [{ ...metadata, createdAt: 'unknown' }]]) {
    assert.throws(() => parseKnowledgeMetadata(data), invalidResponse)
  }
})

test('write responses require an exact archive result and a valid ingestion identifier and count', () => {
  const [row] = parseKnowledgeMetadata([metadata])
  const archived = { ...metadata, archived: true, archiveReason: 'Reviewed' }
  assert.doesNotThrow(() => verifyArchive(archived, row, 'Reviewed'))
  for (const changed of [{ _id: id(3) }, { archived: false }, { archiveReason: 'Wrong reason' }, { audience: 'admin' }]) {
    assert.throws(() => verifyArchive({ ...archived, ...changed }, row, 'Reviewed'), invalidResponse)
  }
  const result = { docId: id(1), chunkCount: 2 }
  assert.deepEqual(parseIngestionResult({ ...result, chunks: ['protected'] }), result)
  for (const data of [{ ...result, chunkCount: 0 }, { ...result, chunkCount: 1.5 }, { ...result, docId: 'wrong' }]) {
    assert.throws(() => parseIngestionResult(data), invalidResponse)
  }
})

test('recovery stores only the actor-scoped opaque attempt and verifies storage and removal', () => {
  const values = new Map()
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) }
  const first = beginRecovery(id(1), storage, uuid(1))
  assert.deepEqual([...values.entries()], [[knowledgeRecoveryKey(id(1)), uuid(1)()]])
  assert.equal(readRecovery(id(2), storage), null)
  assert.equal(beginRecovery(id(1), storage, uuid(2)), null)
  assert.equal(clearRecovery(id(2), first, storage), false)
  assert.equal(clearRecovery(id(1), first, { ...storage, removeItem() {} }), false)
  assert.equal(clearRecovery(id(1), first, storage), true)
  const second = beginRecovery(id(1), storage, uuid(2))
  assert.equal(clearRecovery(id(1), first, storage), false)
  assert.deepEqual(readRecovery(id(1), storage), second)
  assert.equal(beginRecovery(id(2), { ...storage, setItem() {} }, uuid(3)), null)
  storage.setItem(knowledgeRecoveryKey(id(1)), '{"privateText":"unexpected"}')
  assert.deepEqual(readRecovery(id(1), storage), { unavailable: true })
})
