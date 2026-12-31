import { useEffect, useState } from 'react'
import { apiClient } from '../../../app/store.js'
import { ApiError } from '../../../shared/api/errors.js'
import { managementRecord, parseManagementPage } from '../academics/api.js'

export const editorialKinds = ['pages', 'heroes', 'gallery', 'notices', 'events', 'faqs', 'settings']
export const isManagementId = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)
const hasText = (value) => typeof value === 'string' && Boolean(value.trim())

function isTimestamp(value) {
  if (typeof value !== 'string') return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString() === value
}

function isMediaUrl(value) {
  if (!hasText(value)) return false
  try {
    const url = new globalThis.URL(value)
    return url.protocol === 'https:' && !url.username && !url.password
  } catch {
    return false
  }
}

function isEventDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function cmsRecord(kind, row, { status = 'active', publication, id, fullMedia = false } = {}) {
  managementRecord(row)
  if (typeof row.archived !== 'boolean' || (status !== 'all' && row.archived !== (status === 'archived')) ||
      (id !== undefined && row._id !== id) ||
      (row.archiveReason !== undefined && !hasText(row.archiveReason))) throw new ApiError('INVALID_RESPONSE')
  if (kind === 'media') {
    if (!isMediaUrl(row.url) || ((fullMedia || row.publicId !== undefined) && !hasText(row.publicId)) ||
        [row.createdAt, row.updatedAt].some((value) => value !== undefined && !isTimestamp(value))) {
      throw new ApiError('INVALID_RESPONSE')
    }
  } else if (!['draft', 'published'].includes(row.status) || (publication && row.status !== publication) ||
      !hasText(row.title) || !hasText(row.body) ||
      (kind === 'pages' && (typeof row.slug !== 'string' || !/^[a-z0-9-]{1,60}$/.test(row.slug))) ||
      (['heroes', 'gallery'].includes(kind) && !isManagementId(row.imageId)) ||
      (kind === 'events' && !isEventDate(row.date))) throw new ApiError('INVALID_RESPONSE')
  return row
}

function collection(kind) {
  if (editorialKinds.includes(kind)) return '/admin/cms/' + kind
  if (kind === 'media') return '/admin/media'
  throw new ApiError('INVALID_RESPONSE')
}

export async function listCms(kind, query, signal) {
  const path = kind === 'media' ? '/admin/media/catalog' : collection(kind)
  const read = async (params) => parseManagementPage(
    await apiClient.get(path, { params, signal }), (row) => cmsRecord(kind, row, params),
  )
  const result = await read(query)
  const last = Math.max(1, result.pagination.totalPages)
  return query.page > last && !signal.aborted ? read({ ...query, page: last }) : result
}

export async function readCmsDetail(kind, id, archived, signal) {
  if (!editorialKinds.includes(kind) || !isManagementId(id)) throw new ApiError('INVALID_RESPONSE')
  const validate = (row) => {
    const options = { id, status: archived ? 'all' : 'active' }
    if (kind === 'settings') settingRecord(row, options)
    else cmsRecord(kind, row, options)
    const { _id, title, body, status, archived: isArchived, archiveReason, createdAt, updatedAt } = row
    if ([createdAt, updatedAt].some((value) => value !== undefined && !isTimestamp(value))) {
      throw new ApiError('INVALID_RESPONSE')
    }
    return {
      _id, title, body, status, archived: isArchived, archiveReason, createdAt, updatedAt,
      ...(kind === 'pages' && { slug: row.slug }),
      ...(kind === 'events' && { date: row.date }),
      ...(['heroes', 'gallery'].includes(kind) && { imageId: row.imageId }),
    }
  }
  const path = collection(kind)
  if (!archived) {
    const { data } = await apiClient.get(path + '/' + id, { signal })
    return validate(data)
  }
  const params = { id, status: 'all', page: 1, limit: 1 }
  const response = await apiClient.get(path, { params, signal })
  const { rows, pagination } = parseManagementPage(response, validate)
  if (pagination.page !== 1 || pagination.limit !== 1 || pagination.total !== rows.length) {
    throw new ApiError('INVALID_RESPONSE')
  }
  // A record restored since listing no longer belongs to the archived selection.
  return rows[0]?.archived ? rows[0] : null
}

export const settingFields = ['title', 'body', 'status']

function settingRecord(row, options) {
  cmsRecord('settings', row, options)
  if (row.title.length > 180 || row.body.length > 2000 ||
      (row.archiveReason !== undefined && row.archiveReason.length > 180)) throw new ApiError('INVALID_RESPONSE')
  return row
}

export async function readSetting(id, signal) {
  if (!isManagementId(id)) throw new ApiError('INVALID_RESPONSE')
  const { data } = await apiClient.get('/admin/cms/settings/' + id, { signal })
  return settingRecord(data, { id })
}

export function settingChanges(record, values) {
  const title = values.title?.trim()
  const body = values.body?.trim()
  const status = values.status
  if (!title || title.length > 180) throw new Error('Enter a title of 1 to 180 characters.')
  if (!body || body.length > 2000) throw new Error('Enter a body of 1 to 2,000 characters.')
  if (!['draft', 'published'].includes(status)) throw new Error('Choose Draft or Published.')
  const normalized = { title, body, status }
  return Object.fromEntries(settingFields.filter((field) => normalized[field] !== record[field])
    .map((field) => [field, normalized[field]]))
}

export async function reconcileSetting(id, changes, signal) {
  if (!isManagementId(id)) throw new ApiError('INVALID_RESPONSE')
  const params = { id, status: 'all', page: 1, limit: 1 }
  const response = await apiClient.get('/admin/cms/settings', { params, signal })
  const { rows, pagination } = parseManagementPage(response, (row) => settingRecord(row, { id, status: 'all' }))
  if (pagination.page !== params.page || pagination.limit !== params.limit || pagination.total !== rows.length)
    throw new ApiError('INVALID_RESPONSE')
  const [row] = rows
  if (!row) return { resolution: 'missing' }
  if (row.archived) return { resolution: 'archived', record: row }
  if (!changes) return { resolution: 'active', record: row }
  const matches = Object.entries(changes).every(([field, value]) => row[field] === value)
  return { resolution: matches ? 'matching' : 'different' }
}

export async function listAdminPage(path, params, signal) {
  return parseManagementPage(await apiClient.get(path, { params, signal }), managementRecord)
}

export async function listAuditLogs(path, params, signal) {
  return parseManagementPage(await apiClient.get(path, { params, signal }), (row) => {
    managementRecord(row)
    const { _id, actorId, actorLabel, action, target, createdAt } = row
    if ((actorId !== null && !isManagementId(actorId)) || !hasText(actorLabel) || !hasText(action) ||
        (target !== null && typeof target !== 'string') || !isTimestamp(createdAt)) {
      throw new ApiError('INVALID_RESPONSE')
    }
    return { _id, actorId, actorLabel, action, target, createdAt }
  })
}

export async function loadActiveMedia(signal) {
  const { data } = await apiClient.get('/admin/media', { signal })
  if (!Array.isArray(data)) throw new ApiError('INVALID_RESPONSE')
  return data.map((row) => cmsRecord('media', row, { fullMedia: true }))
}

export async function writeCms(kind, mode, record, payload) {
  const path = collection(kind) + (record ? '/' + managementRecord(record)._id : '')
  const result = mode === 'archive' ? await apiClient.delete(path, { data: payload })
    : mode === 'restore' ? await apiClient.post(path + '/restore', payload)
      : mode === 'edit' ? await apiClient.patch(path, payload) : await apiClient.post(path, payload)
  const row = cmsRecord(kind, result.data, {
    id: record?._id,
    status: mode === 'archive' ? 'archived' : 'active',
    publication: mode === 'restore' ? 'draft' : payload.status,
    fullMedia: kind === 'media',
  })
  if ((mode === 'archive' && row.archiveReason !== payload.reason) ||
      (mode === 'restore' && row.archiveReason !== undefined)) throw new ApiError('INVALID_RESPONSE')
  if (kind === 'settings' && mode === 'edit' &&
      !Object.entries(payload).every(([field, value]) => row[field] === value)) throw new ApiError('INVALID_RESPONSE')
  return row
}

export function useAdminQuery() {
  const [query, setQuery] = useState({ page: 1 })
  const [search, setSearch] = useState('')
  const q = search.trim() || undefined
  useEffect(() => {
    if (q === query.q) return undefined
    const timer = globalThis.setTimeout(() => setQuery((previous) => ({ ...previous, q, page: 1 })), 250)
    return () => globalThis.clearTimeout(timer)
  }, [q, query.q])
  return {
    query, search, setSearch,
    filter: (key, value) => setQuery((previous) => ({ ...previous, [key]: value || undefined, page: 1 })),
    goToPage: (page) => setQuery((previous) => ({ ...previous, page })),
  }
}

export function useAdminList(load, resource, query, version) {
  const [result, setResult] = useState({ status: 'loading', rows: [] })
  useEffect(() => {
    const controller = new AbortController()
    async function read() {
      try {
        const list = await load(resource, query, controller.signal)
        if (!controller.signal.aborted) setResult({ status: 'ready', resource, query, version, ...list })
      } catch (error) {
        if (!controller.signal.aborted) setResult({ status: 'error', resource, query, version, rows: [], error })
      }
    }
    void read()
    return () => controller.abort()
  }, [load, resource, query, version])
  return result.resource === resource && result.query === query && result.version === version
    ? result : { status: 'loading', rows: [] }
}
