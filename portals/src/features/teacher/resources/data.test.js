import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseResourcePage, prepareResource, resourcePairs, safeResourceLink, validateResourceWrite } from './data.js'
import { beginRecovery, clearRecovery, readRecovery } from './recovery.js'

const id = (n) => n.toString(16).padStart(24, '0')
const actorId = id(1)
const ref = (n, classId = id(8)) => ({ _id: id(n), name: `Fixture ${n}`, classId })
const pair = { sectionId: id(3), subjectId: id(4) }
const fields = { title: ' Sample ', description: ' Example text ', url: ' ' }
const row = { _id: id(2), teacherId: actorId, ...pair, title: 'Sample', description: 'Example text', archived: false }
const token = (n) => () => `0feeeeee-1111-2222-3333-${String(n).padStart(12, '0')}`
const invalid = { code: 'INVALID_RESPONSE' }

test('resource options use only deduplicated subject allocations for the same class', () => {
  const allocation = { sectionId: ref(3), subjectId: ref(4) }
  const options = resourcePairs([allocation, allocation, { sectionId: ref(6), subjectId: ref(7, id(9)) },
    { sectionId: ref(5), subjectId: null }], new Map([[id(8), 'Class caption']]))
  assert.deepEqual(options, [{ ...pair, value: `${id(3)}:${id(4)}`, label: 'Class caption · Fixture 3 · Fixture 4' }])
})

test('forms validate limits, exact allocation, URL and archive reason', () => {
  assert.deepEqual(prepareResource('create', fields, pair), { errors: {}, payload: { ...pair, title: 'Sample', description: 'Example text' } })
  const bad = prepareResource('create', { title: 'x'.repeat(181), description: 'x'.repeat(2001), url: 'http://example.invalid' })
  assert.deepEqual(Object.keys(bad.errors), ['title', 'description', 'url', 'scope'])
  assert.deepEqual(prepareResource('create', { title: 'x'.repeat(180), description: 'x'.repeat(2000), url: 'https://example.invalid' }, pair).errors, {})
  assert.ok(prepareResource('archive', { reason: ' ' }).errors.reason)
  assert.ok(prepareResource('archive', { reason: 'x'.repeat(181) }).errors.reason)
  assert.equal(prepareResource('archive', { reason: ' Checked ' }).payload.reason, 'Checked')
})

test('resource edits omit immutable scope and leave a blank URL unchanged', () => {
  const original = { ...row, url: 'https://example.invalid' }
  assert.deepEqual(prepareResource('edit', { ...fields, title: ' Revised ' }, pair, original), { errors: {}, payload: { title: 'Revised' } })
  assert.ok(prepareResource('edit', fields, pair, original).errors.form)
})

test('only opens credential-free HTTPS URLs and preserves a saved link when an edit omits it', () => {
  const safeUrl = 'https://example.invalid/guide#section'
  assert.equal(safeResourceLink(safeUrl), safeUrl)
  for (const url of ['https://synthetic@example.invalid', 'http://example.invalid', 'javascript:alert(1)', '']) {
    assert.equal(safeResourceLink(url), null)
  }
  const saved = { ...row, url: 'https://synthetic@example.invalid' }
  assert.ok(prepareResource('create', { ...fields, url: saved.url }, pair).errors.url)
  assert.deepEqual(prepareResource('edit', { ...fields, title: 'Revised' }, pair, saved).payload, { title: 'Revised' })
})

test('list validation rejects another teacher, duplicates, archived rows and a mismatched page', () => {
  const query = { page: 2, limit: 25 }
  const page = { data: [row], pagination: { ...query, total: 26, totalPages: 2 } }
  assert.equal(parseResourcePage(page, actorId, query).rows[0]._id, row._id)
  for (const data of [[{ ...row, teacherId: id(9) }], [row, row], [{ ...row, archived: true }]]) {
    assert.throws(() => parseResourcePage({ ...page, data }, actorId, query), invalid)
  }
  assert.throws(() => parseResourcePage(page, actorId, { ...query, page: 1 }), invalid)
})

test('mutation validation checks identity, submitted and preserved fields, and archive state', () => {
  const original = { ...row, url: 'https://example.invalid' }
  const payload = { description: 'Revised' }
  const operation = { mode: 'edit', original, actorId, payload }
  const updated = { ...original, ...payload }
  assert.equal(validateResourceWrite(updated, operation).url, original.url)
  for (const changes of [{ _id: id(9) }, { teacherId: id(9) }, { sectionId: id(9) }, { url: undefined }, { description: 'Wrong' }]) {
    assert.throws(() => validateResourceWrite({ ...updated, ...changes }, operation), invalid)
  }
  const archive = { mode: 'archive', original, actorId, payload: { reason: 'Reviewed' } }
  assert.throws(() => validateResourceWrite(original, archive), invalid)
  assert.throws(() => validateResourceWrite({ ...original, archived: true, archiveReason: 'Other' }, archive), invalid)
  assert.equal(validateResourceWrite({ ...original, archived: true, archiveReason: 'Reviewed' }, archive).archived, true)
  const create = { mode: 'create', actorId, payload: prepareResource('create', fields, pair).payload }
  assert.equal(validateResourceWrite(row, create)._id, row._id)
  assert.throws(() => validateResourceWrite({ ...row, archived: true }, create), invalid)
})

test('the recovery marker is scoped to the actor and only the owning attempt can remove it', () => {
  const data = new Map()
  const storage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: (key) => data.delete(key) }
  const first = beginRecovery(actorId, null, storage, token(1))
  assert.deepEqual(JSON.parse([...data.values()][0]), { version: 1, actorId, resourceId: null, attemptId: token(1)() })
  assert.equal(readRecovery(id(20), storage), null)
  assert.equal(beginRecovery(actorId, row._id, storage, token(2)), null)
  assert.equal(clearRecovery(actorId, first, storage), true)
  const second = beginRecovery(actorId, row._id, storage, token(2))
  assert.equal(clearRecovery(actorId, first, storage), false)
  assert.deepEqual(readRecovery(actorId, storage), second)
  assert.equal(beginRecovery(id(30), null, { ...storage, setItem() {} }, token(3)), null)
  assert.equal(clearRecovery(actorId, second, { ...storage, removeItem() {} }), false)
  assert.deepEqual(readRecovery(actorId, { getItem: () => 'broken' }), { unavailable: true })
})
