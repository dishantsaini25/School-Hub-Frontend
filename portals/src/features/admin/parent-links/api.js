import { apiClient } from '../../../app/store.js'
import { ApiError } from '../../../shared/api/errors.js'
import { listAccounts, readAccount } from '../accounts/api.js'
import { parseManagementPage } from '../academics/api.js'

const endpoint = '/admin/parent-links'
const maxPage = 10000
const optionLimit = 100
const isId = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)
const isText = (value) => typeof value === 'string' && value.trim() === value && value.length >= 1 && value.length <= 180

function isTimestamp(value) {
  if (typeof value !== 'string') return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString() === value
}

export function parentLinkPath(id) {
  if (!isId(id)) throw new ApiError('INVALID')
  return endpoint + '/' + id
}

export function parentLinkPayload({ parentId, studentId, relation }, parents, students) {
  const errors = {}
  const normalized = typeof relation === 'string' ? relation.trim() : ''
  if (!isId(parentId) || !parents.has(parentId)) errors.parentId = 'Select an active parent.'
  if (!isId(studentId) || !students.has(studentId)) errors.studentId = 'Select an active student.'
  if (!isText(normalized)) errors.relation = 'Enter a relationship of 1 to 180 characters.'
  return { data: { parentId, studentId, relation: normalized }, errors }
}

export function linkArchivePayload(value) {
  const reason = typeof value === 'string' ? value.trim() : ''
  return { data: { reason }, errors: isText(reason) ? {} : { reason: 'Enter an archive reason of 1 to 180 characters.' } }
}

export function matchPair(left, right) {
  return left.parentId === right.parentId && left.studentId === right.studentId
}

export function validateParentLink(value, { expected, archived = false } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ApiError('INVALID_RESPONSE')
  const { _id, parentId, studentId, relation, archiveReason, createdAt, updatedAt } = value
  if (![_id, parentId, studentId].every(isId) || value.archived !== archived || !isText(relation) ||
      !isTimestamp(createdAt) || !isTimestamp(updatedAt) ||
      ((archived || Object.hasOwn(value, 'archiveReason')) && !isText(archiveReason)) ||
      (expected && (archived
        ? _id !== expected._id || archiveReason !== expected.reason || !matchPair(value, expected)
        : !matchPair(value, expected) || relation !== expected.relation))) {
    throw new ApiError('INVALID_RESPONSE')
  }
  return { _id, parentId, studentId, relation, archived, createdAt, updatedAt,
    ...(archiveReason === undefined ? {} : { archiveReason }) }
}

export function validateParentLinks(data) {
  if (!Array.isArray(data)) throw new ApiError('INVALID_RESPONSE')
  const links = data.map((link) => validateParentLink(link))
  if (new Set(links.map(({ _id }) => _id)).size !== links.length) throw new ApiError('INVALID_RESPONSE')
  return links
}

export async function listParentLinks(signal) {
  const { data } = await apiClient.get(endpoint, { signal })
  return validateParentLinks(data)
}

export async function browseParentLinks(params, signal) {
  return parseParentLinkPage(await apiClient.get(endpoint + '/browse', { params, signal }), params)
}

export function parseParentLinkPage(response, params) {
  const page = parseManagementPage(response, (value) => {
    if (typeof value?.archived !== 'boolean' ||
        (params.status !== 'all' && value.archived !== (params.status === 'archived')) ||
        (params.id && value._id !== params.id) ||
        (params.parentId && value.parentId !== params.parentId) ||
        (params.studentId && value.studentId !== params.studentId)) {
      throw new ApiError('INVALID_RESPONSE')
    }
    return validateParentLink(value, { archived: value.archived })
  })
  if (page.pagination.page !== (params.page ?? 1) || page.pagination.limit !== (params.limit ?? 25))
    throw new ApiError('INVALID_RESPONSE')
  return page
}

export async function createParentLink(payload, signal) {
  const { data } = await apiClient.post(endpoint, payload, { signal })
  return validateParentLink(data, { expected: payload })
}

export async function archiveParentLink(link, payload, signal) {
  const { data } = await apiClient.delete(parentLinkPath(link._id), { data: payload, signal })
  return validateParentLink(data, { archived: true, expected: { ...link, reason: payload.reason } })
}

export function linkChangePayload(mode, { relation, reason }, link) {
  if (mode === 'archive') return linkArchivePayload(reason)
  const data = { reason: reason.trim() }
  const errors = {}
  if (!isText(data.reason)) errors.reason = 'Enter a reason of 1 to 180 characters.'
  if (mode === 'edit') {
    data.relation = relation.trim()
    data.expectedRelation = link.relation
    if (!isText(data.relation)) errors.relation = 'Enter a relationship of 1 to 180 characters.'
  }
  return { data, errors }
}

export async function changeParentLink(mode, link, payload, signal) {
  if (mode === 'archive') return archiveParentLink(link, payload, signal)
  const path = parentLinkPath(link._id)
  const { data } = mode === 'edit' ? await apiClient.patch(path, payload, { signal })
    : await apiClient.post(path + '/restore', payload, { signal })
  const result = validateParentLink(data, { expected: { ...link, relation: payload.relation ?? link.relation } })
  if (result._id !== link._id || (mode === 'restore' && result.archiveReason !== undefined))
    throw new ApiError('INVALID_RESPONSE')
  return result
}

export async function searchLinkAccounts(scope, q, signal, read = listAccounts) {
  if (!['parents', 'students'].includes(scope)) throw new ApiError('INVALID')
  const { rows } = await read(scope, { page: 1, limit: 15, q, signal })
  return rows.map(({ _id: value, name, email, code }) => ({
    value, label: [name, email, code].filter(Boolean).join(' / '),
  }))
}

export async function readLinkedAccounts(rows, signal, read = readAccount) {
  const parents = new Map()
  const students = new Map()
  const targets = [
    ...[...new Set(rows.map((row) => row.parentId))].map((id) => ['parents', id, parents]),
    ...[...new Set(rows.map((row) => row.studentId))].map((id) => ['students', id, students]),
  ]
  for (let index = 0; index < targets.length && !signal.aborted; index += 4) {
    await Promise.all(targets.slice(index, index + 4).map(async ([scope, id, accounts]) => {
      try { accounts.set(id, await read(scope, id, signal, { status: 'all' })) }
      catch { /* Keep the record ID when an account cannot be resolved. */ }
    }))
  }
  return { parents, students }
}

export async function loadLinkAccounts(scope, signal, read = listAccounts) {
  if (scope !== 'parents' && scope !== 'students') throw new ApiError('INVALID')
  const accounts = new Map()
  let expectedTotal
  for (let page = 1; page <= maxPage; page += 1) {
    if (signal?.aborted) throw new ApiError('CANCELLED')
    const { rows, pagination } = await read(scope, { page, limit: optionLimit, signal })
    if (signal?.aborted) throw new ApiError('CANCELLED')
    expectedTotal ??= pagination.total
    const expectedRows = Math.max(0, Math.min(optionLimit, expectedTotal - (page - 1) * optionLimit))
    if (pagination.page !== page || pagination.limit !== optionLimit || pagination.total !== expectedTotal ||
        pagination.totalPages !== Math.ceil(expectedTotal / optionLimit) || pagination.totalPages > maxPage ||
        rows.length !== expectedRows) throw new ApiError('INVALID_RESPONSE')

    for (const { _id, name, email } of rows) accounts.set(_id, { name, email })
    if (page >= pagination.totalPages) {
      if (accounts.size !== expectedTotal) throw new ApiError('INVALID_RESPONSE')
      return accounts
    }
  }
  throw new ApiError('INVALID_RESPONSE')
}

export function linkedAccountLabel(accounts, id, role) {
  const account = accounts?.get(id)
  return account ? account.name + ' (' + account.email + ')' : 'Unresolved ' + role + ' (' + id + ')'
}

export function matchesUnresolvedLink(operation, target) {
  return (operation.id !== undefined && operation.id === target._id) || matchPair(operation, target)
}

export function describeLinkOutcome(links, operation) {
  if (operation.mode === 'archive') {
    return links.some(({ _id }) => _id === operation.id)
      ? 'The exact link ID is still active. The archive outcome remains unconfirmed.'
      : 'The exact link ID is absent from the active list. This does not confirm that the archive request committed.'
  }
  const active = links.find((link) => matchPair(link, operation))
  if (!active) return 'The pair was not found in the active list. The creation outcome remains unconfirmed.'
  return active.relation === operation.relation
    ? 'The active pair matches the submitted relationship. This does not confirm that the creation request committed.'
    : 'The pair is active with a different relationship. The creation outcome remains unconfirmed.'
}

export async function reconcileParentLink(operation, signal) {
  if (operation.mode === 'edit' || operation.mode === 'restore') {
    const { rows } = await browseParentLinks({ id: operation.id, status: 'all', limit: 1 }, signal)
    const current = rows[0]
    const matched = current && !current.archived && matchPair(current, operation) &&
      (operation.mode === 'restore' || current.relation === operation.relation)
    return matched
      ? 'The current record matches the requested change. The original outcome remains unconfirmed.'
      : 'The current record does not match the requested change. The original outcome remains unconfirmed.'
  }
  if (operation.mode === 'archive') {
    const { rows } = await browseParentLinks({ id: operation.id, status: 'all', limit: 2 }, signal)
    const current = rows.find(({ _id }) => _id === operation.id)
    return current?.archived
      ? 'The exact link ID is archived. This does not confirm that the archive request committed.'
      : describeLinkOutcome(current ? [current] : [], operation)
  }
  const { rows } = await browseParentLinks({
    parentId: operation.parentId, studentId: operation.studentId, status: 'active', limit: 2,
  }, signal)
  return describeLinkOutcome(rows, operation)
}
