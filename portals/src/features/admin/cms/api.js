import { useEffect, useState } from 'react'
import { apiClient } from '../../../app/store.js'
import { ApiError } from '../../../shared/api/errors.js'
import { managementRecord, parseManagementPage } from '../academics/api.js'

export const editorialKinds = ['pages', 'heroes', 'gallery', 'notices', 'events', 'faqs', 'settings']
export const isManagementId = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)
const hasText = (value) => typeof value === 'string' && Boolean(value.trim())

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
    if (!isMediaUrl(row.url) || ((fullMedia || row.publicId !== undefined) && !hasText(row.publicId)))
      throw new ApiError('INVALID_RESPONSE')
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
  const response = await apiClient.get(path, { params: query, signal })
  return parseManagementPage(response, (row) => cmsRecord(kind, row, query))
}

export async function listAdminPage(path, params, signal) {
  return parseManagementPage(await apiClient.get(path, { params, signal }), managementRecord)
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
