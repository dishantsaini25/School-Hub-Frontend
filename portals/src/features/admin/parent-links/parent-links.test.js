import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from '../../../shared/api/errors.js'
import {
  describeLinkOutcome, linkArchivePayload, linkedAccountLabel, loadLinkAccounts, searchLinkAccounts, matchesUnresolvedLink, readLinkedAccounts,
  parentLinkPath, parentLinkPayload, validateParentLink, validateParentLinks,
} from './api.js'

const id = (index) => String(index).padStart(24, '0')
const time = '2026-12-15T10:00:00.000Z'
const parent = { _id: id(2), name: 'Shared Name', email: 'parent@school.test' }
const student = { _id: id(1), name: 'Shared Name', email: 'student@school.test' }
const parents = new Map([[parent._id, parent]])
const students = new Map([[student._id, student]])
const payload = { parentId: parent._id, studentId: student._id, relation: 'Family contact' }
const link = { ...payload, _id: id(1001), archived: false, createdAt: time, updatedAt: time }
const invalid = (error) => error instanceof ApiError && error.code === 'INVALID_RESPONSE'

test('validates actual account IDs and trims free-text relationships', () => {
  assert.deepEqual(parentLinkPayload({ ...payload, relation: '  Family contact  ' }, parents, students),
    { data: payload, errors: {} })
  for (const value of ['', ' ', 'x'.repeat(181), null]) {
    assert.ok(parentLinkPayload({ ...payload, relation: value }, parents, students).errors.relation)
  }
  for (const value of ['', 'A'.repeat(24), student._id, id(4)]) {
    assert.ok(parentLinkPayload({ ...payload, parentId: value }, parents, students).errors.parentId)
  }
  for (const value of [null, '1'.repeat(23), parent._id, id(4)]) {
    assert.ok(parentLinkPayload({ ...payload, studentId: value }, parents, students).errors.studentId)
  }
})

test('validates a relationship record ID and an archive reason', () => {
  assert.equal(parentLinkPath(link._id), '/admin/parent-links/' + link._id)
  for (const value of [undefined, 'a'.repeat(23), 'A'.repeat(24), link._id + '?page=1']) {
    assert.throws(() => parentLinkPath(value), { code: 'INVALID' })
  }
  assert.deepEqual(linkArchivePayload('  End of term  '), { data: { reason: 'End of term' }, errors: {} })
  for (const reason of [' ', null, 'x'.repeat(181)]) assert.ok(linkArchivePayload(reason).errors.reason)
})

test('projects safe relationship fields and preserves server order', () => {
  const second = { ...link, _id: id(1002), parentId: id(3) }
  assert.deepEqual(validateParentLinks([{ ...second, before: 'ignored' }, link]), [second, link])
  assert.deepEqual(validateParentLinks([]), [])
})

test('rejects malformed lists, records, optional fields and duplicate row IDs', () => {
  for (const value of [null, {}, [null], [link, link]]) assert.throws(() => validateParentLinks(value), invalid)
  for (const change of [
    { _id: 'hello' }, { parentId: { _id: parent._id } }, { studentId: '' }, { relation: ' ' },
    { archiveReason: 1 }, { archived: true }, { updatedAt: 'yesterday' }, { createdAt: undefined },
  ]) assert.throws(() => validateParentLinks([{ ...link, ...change }]), invalid)
})

test('requires consistent create and archive success responses', () => {
  assert.deepEqual(validateParentLink(link, { expected: payload }), link)
  for (const change of [{ parentId: id(3) }, { studentId: id(4) }, { relation: 'Different' }]) {
    assert.throws(() => validateParentLink({ ...link, ...change }, { expected: payload }), invalid)
  }
  const archived = { ...link, archived: true, archiveReason: 'Ended' }
  const options = { archived: true, expected: { ...link, reason: 'Ended' } }
  assert.deepEqual(validateParentLink(archived, options), archived)
  for (const change of [{ _id: id(8) }, { archived: false }, { archiveReason: 'Unexpected' }, { parentId: id(3) }]) {
    assert.throws(() => validateParentLink({ ...archived, ...change }, options), invalid)
  }
})

test('search requests a single bounded page and projects only option labels', async () => {
  const { signal } = new AbortController()
  const account = { _id: id(200), name: 'Shared Name', email: 'example@school.test', code: 'FIXTURE', passwordHash: 'ignored' }
  for (const scope of ['parents', 'students']) {
    const result = await searchLinkAccounts(scope, 'Shared', signal, (actual, request) => {
      assert.equal(actual, scope)
      assert.deepEqual(request, { page: 1, limit: 15, signal, q: 'Shared' })
      return { rows: [account] }
    })
    assert.deepEqual(result, [{ value: account._id, label: 'Shared Name / example@school.test / FIXTURE' }])
  }
  assert.deepEqual(await searchLinkAccounts('parents', 'missing', signal, () => ({ rows: [] })), [])
  await assert.rejects(searchLinkAccounts('teachers', '', signal), { code: 'INVALID' })
})

const accountRows = Array.from({ length: 102 }, (_, index) => ({
  _id: id(200 + index), name: 'Identical name', email: 'option' + index + '@school.test', passwordHash: 'ignored',
}))
function accountPage({ page, limit }, rows = accountRows) {
  const offset = (page - 1) * limit
  return { rows: rows.slice(offset, offset + limit),
    pagination: { page, limit, total: rows.length, totalPages: Math.ceil(rows.length / limit) } }
}

test('loads every page in either supported scope and forwards cancellation', async () => {
  const { signal } = new AbortController()
  for (const scope of ['parents', 'students']) {
    const calls = []
    const result = await loadLinkAccounts(scope, signal, (actualScope, request) => {
      assert.equal(actualScope, scope)
      assert.equal(request.signal, signal)
      calls.push([request.page, request.limit])
      return accountPage(request)
    })
    assert.deepEqual(calls, [[1, 100], [2, 100]])
    assert.equal(result.size, 102)
    assert.deepEqual(result.get(accountRows[101]._id), {
      name: accountRows[101].name, email: accountRows[101].email,
    })
    assert.notEqual(linkedAccountLabel(result, accountRows[0]._id, 'parent'),
      linkedAccountLabel(result, accountRows[101]._id, 'parent'))
  }
})

test('accepts empty options and rejects incomplete, over-limit, or inconsistent inventories', async () => {
  assert.equal((await loadLinkAccounts('parents', undefined, (_scope, request) => accountPage(request, []))).size, 0)
  await assert.rejects(loadLinkAccounts('teachers'), { code: 'INVALID' })
  for (const alter of [
    (response) => { response.rows.pop() },
    (response) => { response.pagination.page = 1 },
    (response) => { response.rows[0] = accountRows[0] },
  ]) {
    await assert.rejects(loadLinkAccounts('students', undefined, (_scope, request) => {
      const response = accountPage(request)
      if (request.page === 2) alter(response)
      return response
    }), invalid)
  }
  let calls = 0
  await assert.rejects(loadLinkAccounts('students', undefined, (_scope, request) => {
    calls += 1
    return { rows: accountRows.slice(0, 100), pagination: { ...request, total: 1_000_001, totalPages: 10_001 } }
  }), invalid)
  assert.equal(calls, 1)
})

test('does not return partial options on a failed page or an abort between pages', async () => {
  await assert.rejects(loadLinkAccounts('parents', undefined, (_scope, request) => {
    if (request.page === 2) throw new ApiError('NETWORK')
    return accountPage(request)
  }), { code: 'NETWORK' })
  const controller = new AbortController()
  let requests = 0
  await assert.rejects(loadLinkAccounts('parents', controller.signal, (_scope, request) => {
    requests += 1
    controller.abort()
    return accountPage(request)
  }), { code: 'CANCELLED' })
  assert.equal(requests, 1)
})

test('joins references by ID in separate role maps and preserves unresolved IDs', () => {
  assert.equal(linkedAccountLabel(parents, parent._id, 'parent'), 'Shared Name (parent@school.test)')
  assert.equal(linkedAccountLabel(students, student._id, 'student'), 'Shared Name (student@school.test)')
  assert.equal(linkedAccountLabel(parents, student._id, 'parent'), 'Unresolved parent (' + student._id + ')')
})

test('reconciles by pair or exact link ID without inferring whether a write committed', () => {
  const create = { mode: 'create', ...payload }
  const archive = { mode: 'archive', id: link._id, parentId: link.parentId, studentId: link.studentId }
  const replacement = { ...link, _id: id(1002) }
  assert.equal(matchesUnresolvedLink(create, link), true)
  assert.equal(matchesUnresolvedLink(archive, replacement), true)
  assert.equal(matchesUnresolvedLink(create, { parentId: link.studentId, studentId: link.parentId }), false)
  assert.match(describeLinkOutcome([link], create), /matches.*does not confirm/)
  assert.match(describeLinkOutcome([{ ...link, relation: 'Different' }], create), /different relationship/)
  assert.match(describeLinkOutcome([], create), /not found.*unconfirmed/)
  assert.match(describeLinkOutcome([link], archive), /still active/)
  assert.match(describeLinkOutcome([replacement], archive), /absent.*does not confirm/)
})

test('propagates scoped account search errors without falling back to an unrestricted query', async () => {
  const controller = new AbortController()
  let calls = 0
  await assert.rejects(searchLinkAccounts('students', 'fixture', controller.signal, (_scope, request) => {
    calls += 1
    assert.equal(request.signal, controller.signal)
    throw new ApiError('NETWORK')
  }), { code: 'NETWORK' })
  assert.equal(calls, 1)
})

test('enrichment deduplicates visible role IDs and only requests authorized account details', async () => {
  const requests = []
  const { signal } = new AbortController()
  const link = { parentId: parent._id, studentId: student._id }
  const labels = await readLinkedAccounts([link, link], signal, async (scope, accountId, actual, options) => {
    assert.equal(actual, signal)
    assert.deepEqual(options, { status: 'all' })
    requests.push([scope, accountId])
    if (scope === 'students') throw new ApiError('FORBIDDEN')
    return parent
  })
  assert.deepEqual(requests, [['parents', parent._id], ['students', student._id]])
  assert.equal(labels.parents.get(parent._id), parent)
  assert.equal(linkedAccountLabel(labels.students, student._id, 'student'), 'Unresolved student (' + student._id + ')')
})
