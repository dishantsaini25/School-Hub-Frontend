import { apiClient } from '../../../app/store.js'
import { ApiError } from '../../../shared/api/errors.js'
import { newPasswordErrors, passwordPolicyError } from '../../auth/api.js'

export const accountScopes = Object.freeze({
  users: { path: '/admin/users', label: 'All users' },
  students: { path: '/admin/students', label: 'Students', role: 'student' },
  teachers: { path: '/admin/teachers', label: 'Teachers', role: 'teacher' },
  parents: { path: '/admin/parents', label: 'Parents', role: 'parent' },
})
export const accountRoles = ['admin', 'teacher', 'student', 'parent']
export const accountStatuses = ['active', 'archived', 'all']
export const accountSorts = ['newest', 'oldest', 'nameAsc', 'nameDesc']
export const accountSearchLimit = 180
export const invitationsEnabled = import.meta.env?.VITE_ACCOUNT_INVITATIONS === 'true'
const fields = ['name', 'email', 'code', 'phone']
const idPattern = /^[a-f0-9]{24}$/
const emailPattern = /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isId = (value) => typeof value === 'string' && idPattern.test(value)
const isEmail = (value) => typeof value === 'string' && value.length <= 160 && emailPattern.test(value)
const isText = (value) => typeof value === 'string' && value.trim().length > 0 && value.length <= 180
const isPhone = (value) => typeof value === 'string' && /^\d{10}$/.test(value)
const within = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max
const normalizeEmail = (value) => value.trim().toLowerCase()

function collection(scope) {
  if (!Object.hasOwn(accountScopes, scope)) throw new ApiError('INVALID')
  return accountScopes[scope]
}

export function accountPath(scope, id) {
  const { path } = collection(scope)
  if (id === undefined) return path
  if (!isId(id)) throw new ApiError('INVALID')
  return path + '/' + id
}

export function accountPayload(scope, values, original, { invite = false } = {}) {
  const { role } = collection(scope)
  const errors = {}
  const data = {}
  for (const field of fields) {
    const raw = values[field] ?? ''
    const value = field === 'email' ? normalizeEmail(raw) : field === 'phone' ? raw : raw.trim()
    const optional = field === 'code' || field === 'phone'
    if (optional && value.trim() === '') {
      if (original?.[field]) errors[field] = 'Clearing this value is not supported.'
      continue
    }
    if (original?.[field] === value) continue
    const valid = field === 'email' ? isEmail(value) : field === 'phone' ? isPhone(value) : isText(value)
    if (valid) data[field] = value
    else if (field === 'email') errors.email = 'Enter a valid email address of up to 160 characters.'
    else if (field === 'phone') errors.phone = 'Enter exactly 10 digits.'
    else errors[field] = 'Enter between 1 and 180 characters.'
  }
  if (!original) {
    if (!invite) {
      const password = values.password ?? ''
      const passwordError = passwordPolicyError(password)
      if (passwordError) errors.password = passwordError
      else data.password = password
    } else if (role) data.role = role
    if (!role) {
      if (accountRoles.includes(values.role)) data.role = values.role
      else errors.role = 'Select an account role.'
    }
  }
  if (original && !Object.keys(data).length && !Object.keys(errors).length) {
    errors.form = 'Change at least one editable field.'
  }
  return { data, errors }
}

function reasonPayload(value, action) {
  const reason = value.trim()
  return isText(reason)
    ? { data: { reason }, errors: {} }
    : { data: {}, errors: { reason: `Enter a reason of 1 to 180 characters to ${action} this account.` } }
}

export const archivePayload = (value) => reasonPayload(value, 'archive')
export const restorePayload = (value) => reasonPayload(value, 'restore')

export function resetPasswordPayload({ newPassword, confirmation, reason }) {
  const { data, errors } = reasonPayload(reason, 'reset the password for')
  const validation = newPasswordErrors(newPassword, confirmation)
  for (const [field, message] of Object.entries(validation)) {
    if (message) errors[field] = message
  }
  const credential = newPassword.trim()
  if (!validation.newPassword && credential && data.reason?.includes(credential)) {
    errors.reason = 'Keep the new password out of the reset reason.'
  }
  return { data: { ...data, newPassword }, errors }
}

function isTimestamp(value) {
  if (typeof value !== 'string') return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString() === value
}

export function validateAccount(value, scope, { archived = false, id, status, role: expectedRole } = {}) {
  const scopedRole = collection(scope).role
  if (!isRecord(value)) throw new ApiError('INVALID_RESPONSE')
  const { _id, name, email, role, code, phone, archiveReason, createdAt, updatedAt, archived: isArchived } = value
  const expectedArchive = status === undefined ? archived : status === 'archived'
  if (!isId(_id) || (id !== undefined && _id !== id) || !isText(name) || !isEmail(email) ||
      !accountRoles.includes(role) || (scopedRole && role !== scopedRole) || (expectedRole && role !== expectedRole) ||
      typeof isArchived !== 'boolean' || (status !== 'all' && isArchived !== expectedArchive) ||
      !isTimestamp(createdAt) || !isTimestamp(updatedAt) ||
      (Object.hasOwn(value, 'code') && !isText(code)) || (Object.hasOwn(value, 'phone') && !isPhone(phone)) ||
      (Object.hasOwn(value, 'archiveReason') && !isText(archiveReason)) ||
      (value.activationState !== undefined && !['active', 'pending'].includes(value.activationState)) ||
      (value.emailVerified !== undefined && typeof value.emailVerified !== 'boolean')) {
    throw new ApiError('INVALID_RESPONSE')
  }
  return {
    _id, name, email, role, archived: isArchived, createdAt, updatedAt,
    ...(code === undefined ? {} : { code }),
    ...(phone === undefined ? {} : { phone }),
    ...(archiveReason === undefined ? {} : { archiveReason }),
    ...(value.activationState === undefined ? {} : { activationState: value.activationState }),
    ...(value.emailVerified === undefined ? {} : { emailVerified: value.emailVerified }),
  }
}

export function validateAccountPage(response, scope, requested) {
  const { data, pagination } = response ?? {}
  if (!Array.isArray(data) || !isRecord(pagination)) throw new ApiError('INVALID_RESPONSE')
  const { page, limit, total, totalPages } = pagination
  if (!within(page, 1, 10000) || !within(limit, 1, 100) || !within(total, 0, Number.MAX_SAFE_INTEGER) ||
      totalPages !== Math.ceil(total / limit) || page !== requested.page || limit !== requested.limit ||
      data.length > limit) throw new ApiError('INVALID_RESPONSE')
  const rows = data.map((value) => validateAccount(value, scope, requested))
  if (new Set(rows.map(({ _id }) => _id)).size !== rows.length) throw new ApiError('INVALID_RESPONSE')
  return { rows, pagination: { page, limit, total, totalPages } }
}

export function accountListParams(scope, { page = 1, limit = 25, status = 'active', sort = 'newest', q = '', role } = {}) {
  const scopedRole = collection(scope).role
  if (!within(page, 1, 10000) || !within(limit, 1, 100) || !accountStatuses.includes(status) ||
      !accountSorts.includes(sort) || typeof q !== 'string' ||
      (role !== undefined && (scopedRole || !accountRoles.includes(role)))) throw new ApiError('INVALID')
  const search = q.trim()
  if (search.length > accountSearchLimit) throw new ApiError('INVALID')
  return {
    page, limit,
    ...(status === 'active' ? {} : { status }),
    ...(sort === 'newest' ? {} : { sort }),
    ...(search ? { q: search } : {}),
    ...(role === undefined ? {} : { role }),
  }
}

export async function listAccounts(scope, { signal, ...options } = {}) {
  const params = accountListParams(scope, options)
  return validateAccountPage(await apiClient.get(accountPath(scope), { params, signal }), scope, params)
}

function detailPath(scope, id) {
  if (!isId(id)) throw new ApiError('INVALID')
  return accountPath(scope, id)
}

export async function readAccount(scope, id, signal, { status = 'active', role } = {}) {
  if (!accountStatuses.includes(status)) throw new ApiError('INVALID')
  const params = status === 'active' ? undefined : { status }
  const { data } = await apiClient.get(detailPath(scope, id), { params, signal })
  return validateAccount(data, scope, { id, status, role })
}

export async function createAccount(scope, payload, signal) {
  const { data } = await apiClient.post(accountPath(scope), payload, { signal })
  const account = validateAccount(data, scope)
  if (account.email !== payload.email || account.role !== (collection(scope).role ?? payload.role)) {
    throw new ApiError('INVALID_RESPONSE')
  }
  return account
}

export async function sendAccountInvitation(account, payload, signal) {
  const path = account ? accountPath('users', account._id) + '/invitations/resend' : '/admin/users/invitations'
  const { data } = await apiClient.post(path, payload, { signal })
  if (!isId(data?.userId) || (account && data.userId !== account._id) ||
      data.activationState !== 'pending' || !isTimestamp(data.invitationExpiresAt))
    throw new ApiError('INVALID_RESPONSE')
  return data
}

export async function updateAccount(scope, id, payload, signal, role) {
  const { data } = await apiClient.patch(detailPath(scope, id), payload, { signal })
  return validateAccountMutation(data, scope, id, payload, false, role)
}

export async function archiveAccount(scope, id, payload, signal, role) {
  const { data } = await apiClient.delete(detailPath(scope, id), { data: payload, signal })
  return validateAccountMutation(data, scope, id, { archiveReason: payload.reason }, true, role)
}

export async function restoreAccount(scope, { _id, role }, payload, signal) {
  const { data } = await apiClient.post(detailPath('users', _id) + '/restore', payload, { signal })
  return validateAccountMutation(data, scope, _id, { archiveReason: undefined }, false, role)
}

export async function resetAccountPassword(id, payload, signal) {
  const { data } = await apiClient.patch(detailPath('users', id) + '/password', payload, { signal })
  if (data !== null) throw new ApiError('INVALID_RESPONSE')
}

function matchesChanges(account, changes) {
  return Object.entries(changes).every(([key, value]) => account[key] === value)
}

export function validateAccountMutation(value, scope, id, changes, archived = false, role) {
  const account = validateAccount(value, scope, { id, archived, role })
  if (!matchesChanges(account, changes)) throw new ApiError('INVALID_RESPONSE')
  return account
}

export function accountMutationContext(mode, scope, account, payload) {
  if (['archive', 'restore', 'reset'].includes(mode)) return { mode, scope, id: account._id, role: account.role }
  const changes = Object.fromEntries(fields.filter((field) => Object.hasOwn(payload, field))
    .map((field) => [field, payload[field]]))
  if (mode === 'create') {
    const email = normalizeEmail(payload.email)
    return { mode, scope, email, role: collection(scope).role ?? payload.role, changes: { ...changes, email } }
  }
  return { mode, scope, id: account._id, role: account.role, changes }
}

export function relatedAccountMutations(operations, account, email) {
  return operations.filter((operation) => operation.mode === 'create'
    ? operation.email === normalizeEmail(email) || operation.email === account?.email
    : operation.id === account?._id)
}

export async function reconcileAccount(operation, signal) {
  const { scope } = operation
  if (operation.mode === 'create') {
    const { rows } = await listAccounts(scope, {
      q: operation.email, status: 'all', limit: 100, signal,
      role: scope === 'users' ? operation.role : undefined,
    })
    if (rows.some((row) => row.email === operation.email && row.role === operation.role &&
      matchesChanges(row, operation.changes))) {
      return 'An account with the submitted email was found and its details match. The original creation remains unconfirmed.'
    }
    return 'The search did not establish a matching account. The outcome remains unconfirmed.'
  }
  const lifecycle = operation.mode === 'archive' || operation.mode === 'restore'
  const account = await readAccount(scope, operation.id, signal, {
    status: lifecycle ? 'all' : 'active', role: operation.role,
  }).catch((error) => {
    if (error.code === 'NOT_FOUND' && error.definitive) return null
    throw error
  })
  if (lifecycle && account) {
    const state = account.archived ? 'archived' : 'active'
    if (account.archived === (operation.mode === 'archive')) {
      return `The account is currently ${state}. The original ${operation.mode} outcome remains unconfirmed.`
    }
    return `The account is still ${state}. The requested state was not observed and the outcome remains unconfirmed.`
  }
  if (operation.mode === 'edit' && account && matchesChanges(account, operation.changes)) {
    return 'The active account matches the submitted changes. Review the refreshed list.'
  }
  return lifecycle
    ? 'The account details could not establish its current state. The outcome remains unconfirmed.'
    : 'The current active records did not confirm the requested change. The outcome remains unconfirmed.'
}
