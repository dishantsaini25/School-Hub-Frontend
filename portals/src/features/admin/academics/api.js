import { apiClient } from '../../../app/store.js'
import { ApiError } from '../../../shared/api/errors.js'

const paths = {
  sessions: '/admin/sessions',
  classes: '/admin/classes',
  sections: '/admin/sections',
  subjects: '/admin/subjects',
}
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isId = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)
const isText = (value) => typeof value === 'string' && Boolean(value.trim())
const isoDate = (value) => {
  if (!isText(value) || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function invalidResponse() {
  throw new ApiError('INVALID_RESPONSE')
}

export function parseMasterRecord(kind, row) {
  if (!isRecord(row) || !isId(row._id) || !isText(row.name)) invalidResponse()
  if (kind === 'sessions' && (!isoDate(row.startDate) || !isoDate(row.endDate) ||
      row.endDate <= row.startDate || typeof row.isCurrent !== 'boolean')) invalidResponse()
  if (kind === 'classes' && !isText(row.name)) invalidResponse()
  if (kind === 'sections' && (!isId(row.sessionId) || !isId(row.classId) || !isText(row.name) ||
      !Number.isInteger(row.capacity) || row.capacity < 1 || row.capacity > 100_000_000 ||
      !isId(row.classTeacherId))) invalidResponse()
  if (kind === 'subjects' && (!isId(row.classId) || !isText(row.name) || !isText(row.code))) invalidResponse()
  if (!Object.hasOwn(paths, kind)) invalidResponse()
  return row
}

export function parseMasterList(response, kind) {
  if (!isRecord(response) || !Array.isArray(response.data) || !isRecord(response.pagination)) invalidResponse()
  const { page, limit, total, totalPages } = response.pagination
  if (![page, limit, total, totalPages].every(Number.isSafeInteger) || page < 1 || limit < 1 ||
      limit > 100 || total < 0 || totalPages < 0 || totalPages !== Math.ceil(total / limit)) invalidResponse()
  return { rows: response.data.map((row) => parseMasterRecord(kind, row)), pagination: response.pagination }
}

export function parseTeachers(response) {
  if (!isRecord(response) || !Array.isArray(response.data) || !isRecord(response.pagination)) invalidResponse()
  const { page, limit, total, totalPages } = response.pagination
  if (![page, limit, total, totalPages].every(Number.isSafeInteger) || page < 1 || limit < 1 ||
      limit > 100 || total < 0 || totalPages < 0 || totalPages !== Math.ceil(total / limit)) invalidResponse()
  return {
    rows: response.data.map((row) => {
      if (!isRecord(row) || !isId(row._id) || !isText(row.name) || row.role !== 'teacher') invalidResponse()
      return { _id: row._id, name: row.name }
    }),
    pagination: response.pagination,
  }
}

export async function listMasterRecords(kind, { page = 1, limit = 25, signal } = {}) {
  if (!Object.hasOwn(paths, kind)) invalidResponse()
  return parseMasterList(await apiClient.get(paths[kind], { params: { page, limit }, signal }), kind)
}

export async function listAllMasterRecords(kind, signal) {
  const rows = []
  let page = 1
  let hasMore = true
  while (hasMore) {
    const result = await listMasterRecords(kind, { page, limit: 100, signal })
    rows.push(...result.rows)
    page += 1
    hasMore = page <= result.pagination.totalPages
  }
  return rows
}

export async function listAllTeachers(signal) {
  const rows = []
  let page = 1
  let hasMore = true
  while (hasMore) {
    const result = parseTeachers(await apiClient.get('/admin/teachers', {
      params: { page, limit: 100 }, signal,
    }))
    rows.push(...result.rows)
    page += 1
    hasMore = page <= result.pagination.totalPages
  }
  return rows
}

export async function saveMasterRecord(kind, values, id) {
  if (!Object.hasOwn(paths, kind)) invalidResponse()
  if (id !== undefined && !isId(id)) invalidResponse()
  const response = id
    ? await apiClient.patch(`${paths[kind]}/${id}`, values)
    : await apiClient.post(paths[kind], values)
  return validateMasterMutation(kind, response.data, { mode: id ? 'edit' : 'create', id, changes: values })
}

export async function archiveMasterRecord(kind, id, reason) {
  if (!Object.hasOwn(paths, kind) || !isId(id)) invalidResponse()
  const response = await apiClient.delete(`${paths[kind]}/${id}`, { data: { reason } })
  return validateMasterMutation(kind, response.data, { mode: 'archive', id, changes: { archiveReason: reason } })
}

function matchesChanges(row, changes) {
  return Object.entries(changes).every(([field, value]) => row[field] === value)
}

export function validateMasterMutation(kind, value, { mode, id, changes }) {
  const row = parseMasterRecord(kind, value)
  if (!['create', 'edit', 'archive'].includes(mode) ||
      (mode !== 'create' && (!isId(id) || row._id !== id)) ||
      row.archived !== (mode === 'archive') || !matchesChanges(row, changes)) invalidResponse()
  return row
}

export function masterMutationContext(kind, mode, record, changes) {
  return { kind, mode, id: record?._id, record: record ? { ...record } : null, changes: { ...changes } }
}

export async function reconcileMaster(operation, signal) {
  const { kind, mode, id, changes } = operation
  if (mode === 'create') {
    // A matching record cannot establish which request created it.
    const rows = await listAllMasterRecords(kind, signal)
    return rows.some((row) => matchesChanges(row, changes))
      ? { confirmed: false, message: 'An active record matches the submitted values. Review it before creating another.' }
      : { confirmed: false, message: 'No matching active record was found. The creation remains unconfirmed.' }
  }
  if (!Object.hasOwn(paths, kind) || !isId(id)) invalidResponse()
  let row
  try {
    const response = await apiClient.get(`${paths[kind]}/${id}`, { signal })
    row = parseMasterRecord(kind, response.data)
    if (row._id !== id || row.archived !== false) invalidResponse()
  } catch (error) {
    if (error.code !== 'NOT_FOUND' || !error.definitive) throw error
    row = null
  }
  if (mode === 'edit' && row && matchesChanges(row, changes))
    return { confirmed: true, message: 'The active record matches the submitted changes.' }
  if (mode === 'archive' && !row)
    return { confirmed: false, message: 'The record is unavailable in active details. The archive outcome remains unconfirmed.' }
  return { confirmed: false, message: 'The active record does not confirm the requested change.' }
}
