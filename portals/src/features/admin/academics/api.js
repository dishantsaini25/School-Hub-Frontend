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
  if (id) return apiClient.patch(`${paths[kind]}/${id}`, values)
  return apiClient.post(paths[kind], values)
}

export async function archiveMasterRecord(kind, id, reason) {
  if (!Object.hasOwn(paths, kind)) invalidResponse()
  return apiClient.delete(`${paths[kind]}/${id}`, { data: { reason } })
}
