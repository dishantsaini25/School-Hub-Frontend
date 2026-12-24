import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from '../../../shared/api/errors.js'
import {
  accountListParams, accountMutationContext, accountPath, accountPayload, archivePayload, relatedAccountMutations, restorePayload,
  validateAccount, validateAccountMutation, validateAccountPage,
} from './api.js'

const fixture = {
  _id: '000000000000000000000001',
  name: 'Example Student',
  email: 'student@school.test',
  role: 'student',
  code: 'S-1',
  phone: '0101234567',
  archived: false,
  createdAt: '2026-12-15T10:00:00.000Z',
  updatedAt: '2026-12-15T10:00:00.000Z',
}
const password = '  example-pass  '
const creation = { name: ' New Account ', email: 'NEW@school.test', role: 'student', password }
const pagination = { page: 1, limit: 25, total: 1, totalPages: 1 }
const assertCode = (run, code = 'INVALID_RESPONSE') =>
  assert.throws(run, (error) => error instanceof ApiError && error.code === code)

test('restricts paths to the four known collections and lowercase object IDs', () => {
  for (const scope of ['users', 'students', 'teachers', 'parents']) {
    assert.equal(accountPath(scope), '/admin/' + scope)
    assert.equal(accountPath(scope, fixture._id), '/admin/' + scope + '/' + fixture._id)
  }
  for (const scope of ['admins', 'constructor', '../users', 'toString']) {
    assertCode(() => accountPath(scope), 'INVALID')
  }
  for (const id of [null, '', 'a'.repeat(23), 'A'.repeat(24), fixture._id + '?x=1']) {
    assertCode(() => accountPath('users', id), 'INVALID')
  }
})

test('normalizes generic creation and omits blank optional fields', () => {
  assert.deepEqual(accountPayload('users', { ...creation, code: ' ', phone: '' }), {
    data: { name: 'New Account', email: 'new@school.test', role: 'student', password }, errors: {},
  })
  for (const scope of ['students', 'teachers', 'parents']) {
    assert.deepEqual(accountPayload(scope, { ...creation, code: ' CODE ', phone: '0101234567' }), {
      data: { name: 'New Account', email: 'new@school.test', code: 'CODE', phone: '0101234567', password },
      errors: {},
    })
  }
})

test('validates required fields, email, optional code and phone', () => {
  const invalid = accountPayload('users', {
    name: ' ', email: 'bad..address@school.test', code: 'X'.repeat(181), phone: '+0101234567', password: 'short',
  })
  assert.deepEqual(Object.keys(invalid.errors).sort(), ['code', 'email', 'name', 'password', 'phone', 'role'])
  for (const email of ['name@x', 'name@-school.test', 'name@school.t', 'a'.repeat(150) + '@school.test']) {
    assert.ok(accountPayload('users', { ...creation, email }).errors.email)
  }
})

test('preserves password whitespace and checks the UTF-8 byte and length bounds', () => {
  for (const value of ['a'.repeat(12), 'a'.repeat(72), '\u00e9'.repeat(36), ' '.repeat(12), password]) {
    assert.equal(accountPayload('users', { ...creation, password: value }).data.password, value)
  }
  for (const value of ['a'.repeat(11), 'a'.repeat(73), '\u00e9'.repeat(37)]) {
    assert.ok(accountPayload('users', { ...creation, password: value }).errors.password)
  }
})

test('builds a changed-fields-only patch and rejects empty edits or optional clearing', () => {
  assert.deepEqual(accountPayload('students', { ...fixture, name: ' Edited ', role: 'admin', password }, fixture), {
    data: { name: 'Edited' }, errors: {},
  })
  assert.ok(accountPayload('students', fixture, fixture).errors.form)
  const clearing = accountPayload('students', { ...fixture, code: ' ', phone: '' }, fixture)
  assert.deepEqual(clearing.data, {})
  assert.deepEqual(Object.keys(clearing.errors), ['code', 'phone'])
})

test('generates a trimmed, bounded archive reason payload', () => {
  assert.deepEqual(archivePayload(' End of term '), { data: { reason: 'End of term' }, errors: {} })
  for (const reason of ['', ' ', 'x'.repeat(181)]) assert.ok(archivePayload(reason).errors.reason)
  assert.equal(archivePayload('x'.repeat(180)).data.reason.length, 180)
})

test('validates restore reasons after trimming', () => {
  assert.deepEqual(restorePayload('  Approved return  '), { data: { reason: 'Approved return' }, errors: {} })
  assert.equal(restorePayload(' ' + 'x'.repeat(180) + ' ').data.reason.length, 180)
  for (const reason of ['', '  ', 'x'.repeat(181)]) assert.ok(restorePayload(reason).errors.reason)
})

test('builds only applicable account query parameters, preserving legacy defaults', () => {
  assert.deepEqual(accountListParams('students'), { page: 1, limit: 25 })
  assert.deepEqual(accountListParams('parents', { status: 'active', sort: 'newest', q: '  ' }), { page: 1, limit: 25 })
  assert.deepEqual(accountListParams('users', {
    page: 10000, limit: 100, status: 'archived', q: '  Exact-Code  ', role: 'teacher', sort: 'nameDesc',
  }), { page: 10000, limit: 100, status: 'archived', q: 'Exact-Code', role: 'teacher', sort: 'nameDesc' })
  for (const sort of ['oldest', 'nameAsc', 'nameDesc']) assert.equal(accountListParams('users', { sort }).sort, sort)
  assert.equal(accountListParams('users', { q: ' ' + 'x'.repeat(180) }).q.length, 180)
  for (const options of [
    { q: 'x'.repeat(181) }, { q: ['name'] }, { status: 'unknown' }, { sort: 'email' },
    { role: 'unknown' }, { page: 10001 }, { limit: 0 },
  ]) assertCode(() => accountListParams('users', options), 'INVALID')
  assertCode(() => accountListParams('students', { role: 'student' }), 'INVALID')
})

test('projects safe detail fields and validates archive state and item identity', () => {
  assert.deepEqual(validateAccount({ ...fixture, passwordHash: 'ignored', tokenHash: 'ignored' }, 'students'), fixture)
  const archived = { ...fixture, archived: true, archiveReason: 'Left' }
  assert.deepEqual(validateAccount(archived, 'users', { id: fixture._id, archived: true }), archived)
  for (const [value, scope, options] of [
    [fixture, 'parents'], [fixture, 'users', { id: 'a'.repeat(24) }],
    [archived, 'students'], [{ ...archived, archiveReason: null }, 'students', { archived: true }],
    [{ ...fixture, phone: null }, 'students'], [{ ...fixture, code: 2 }, 'students'],
    [{ ...fixture, email: 'invalid' }, 'students'], [{ ...fixture, createdAt: '2026-02-30T10:00:00.000Z' }, 'students'],
    [{ ...fixture, updatedAt: null }, 'students'], [[], 'users'], [{ ...fixture, name: '' }, 'students'],
  ]) assertCode(() => validateAccount(value, scope, options))
  const legacy = { ...fixture, archived: true }
  assert.deepEqual(validateAccount(legacy, 'students', { status: 'all' }), legacy)
  assertCode(() => validateAccount(archived, 'users', { status: 'all', role: 'teacher' }))
})

test('preserves server ordering and accepts empty pages with zero total pages', () => {
  const second = { ...fixture, _id: 'a'.repeat(24), name: 'Later entry' }
  const meta = { ...pagination, total: 2 }
  assert.deepEqual(validateAccountPage({ data: [second, fixture], pagination: meta }, 'students', meta),
    { rows: [second, fixture], pagination: meta })
  const empty = { ...pagination, total: 0, totalPages: 0 }
  assert.deepEqual(validateAccountPage({ data: [], pagination: empty }, 'users', empty),
    { rows: [], pagination: empty })
})

test('rejects malformed pagination and invalid scoped list items', () => {
  for (const [data, meta, scope] of [
    [null, pagination], [[fixture], null], [[fixture], { ...pagination, page: '1' }],
    [[fixture], { ...pagination, limit: 101 }], [[fixture], { ...pagination, totalPages: 2 }],
    [[fixture], { ...pagination, total: -1 }], [[fixture], { ...pagination, page: 2 }],
    [[fixture, fixture], pagination], [[fixture], pagination, 'teachers'],
  ]) assertCode(() => validateAccountPage({ data, pagination: meta }, scope ?? 'students', pagination))
})

test('accepts mixed visibility only when requested and verifies the generic role filter', () => {
  const archived = { ...fixture, _id: 'a'.repeat(24), archived: true }
  const meta = { ...pagination, total: 2 }
  const response = { data: [fixture, archived], pagination: meta }
  assert.deepEqual(validateAccountPage(response, 'users', { ...meta, status: 'all', role: 'student' }),
    { rows: [fixture, archived], pagination: meta })
  assertCode(() => validateAccountPage(response, 'users', { ...meta, status: 'archived' }))
  assertCode(() => validateAccountPage(response, 'users', { ...meta, status: 'all', role: 'parent' }))
})

test('records only the fields needed to check an unresolved operation', () => {
  const create = accountMutationContext('create', 'parents', undefined, creation)
  const edit = accountMutationContext('edit', 'students', fixture, { name: 'Edited', password })
  const archive = accountMutationContext('archive', 'users', fixture, { reason: 'Ended', password })
  const restore = accountMutationContext('restore', 'students', fixture, { reason: 'Returned', password })
  assert.deepEqual(create, {
    mode: 'create', scope: 'parents', email: 'new@school.test', role: 'parent',
    changes: { name: creation.name, email: 'new@school.test' },
  })
  assert.deepEqual(edit, { mode: 'edit', scope: 'students', id: fixture._id, role: 'student', changes: { name: 'Edited' } })
  assert.deepEqual(archive, { mode: 'archive', scope: 'users', id: fixture._id, role: 'student' })
  assert.deepEqual(restore, { mode: 'restore', scope: 'students', id: fixture._id, role: 'student' })
  assert.deepEqual(relatedAccountMutations([create, edit, archive], null, ' NEW@school.test '), [create])
  assert.deepEqual(relatedAccountMutations([create, edit, archive], fixture, fixture.email), [edit, archive])
  assert.deepEqual(relatedAccountMutations([create], { ...fixture, email: create.email }, ''), [create])
})

test('requires the original ID and role, active status and cleared reason for restore success', () => {
  const expected = { archiveReason: undefined }
  assert.deepEqual(validateAccountMutation(fixture, 'users', fixture._id, expected, false, 'student'), fixture)
  for (const response of [
    { ...fixture, role: 'teacher' }, { ...fixture, _id: 'a'.repeat(24) },
    { ...fixture, archived: true }, { ...fixture, archiveReason: 'Earlier reason' },
  ]) assertCode(() => validateAccountMutation(response, 'users', fixture._id, expected, false, 'student'))
})
test('requires the normalized submitted values in an update success response', () => {
  const { data } = accountPayload('students', {
    ...fixture, name: ' Edited ', email: ' UPDATED@school.test ', code: ' NEW ',
  }, fixture)
  const updated = { ...fixture, ...data }
  assert.deepEqual(validateAccountMutation(updated, 'students', fixture._id, data), updated)
  assertCode(() => validateAccountMutation({ ...updated, name: fixture.name }, 'students', fixture._id, data))
  const { code: omitted, ...withoutCode } = updated
  assert.equal(omitted, 'NEW')
  assertCode(() => validateAccountMutation(withoutCode, 'students', fixture._id, data))
  assertCode(() => validateAccountMutation(updated, 'parents', fixture._id, data))
  assertCode(() => validateAccountMutation(updated, 'students', 'a'.repeat(24), data))
})

test('requires the submitted reason and archived state in an archive success response', () => {
  const changes = { archiveReason: archivePayload(' End of term ').data.reason }
  const archived = { ...fixture, archived: true, ...changes }
  assert.deepEqual(validateAccountMutation(archived, 'students', fixture._id, changes, true), archived)
  for (const response of [fixture, { ...archived, archiveReason: 'Different reason' }]) {
    assertCode(() => validateAccountMutation(response, 'students', fixture._id, changes, true))
  }
})
