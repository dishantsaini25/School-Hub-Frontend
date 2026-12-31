import { ApiError } from '../../../shared/api/errors.js'
import { validAllocationPairs } from '../academic-data.js'
import { isId, isRecord } from '../dashboard-data.js'

const textWithin = (text, limit) => typeof text === 'string' && text.trim().length > 0 && text.trim().length <= limit
const invalidResponse = () => { throw new ApiError('INVALID_RESPONSE') }

function isHttps(value) {
  try {
    return typeof value === 'string' && new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

export function safeResourceLink(value) {
  if (!isHttps(value)) return null
  const url = new URL(value)
  return url.username || url.password ? null : value
}

export function resourcePairs(allocations, classNames) {
  const options = new Map()
  for (const { sectionId, subjectId } of validAllocationPairs(allocations)) {
    const value = `${sectionId._id}:${subjectId._id}`
    const classLabel = classNames?.get(sectionId.classId) ?? `Class ID: ${sectionId.classId}`
    options.set(value, { value, label: `${classLabel} · ${sectionId.name} · ${subjectId.name}`, sectionId: sectionId._id, subjectId: subjectId._id })
  }
  return [...options.values()]
}

export function prepareResource(mode, fields, pair, original) {
  const errors = {}
  if (mode === 'archive') {
    if (!textWithin(fields.reason, 180)) errors.reason = 'Enter an archive reason of 1 to 180 characters.'
    return { errors, payload: { reason: fields.reason.trim() } }
  }
  const { title, description, url } = fields
  if (!textWithin(title, 180)) errors.title = 'Enter a title of 1 to 180 characters.'
  if (!textWithin(description, 2000)) errors.description = 'Enter a description of 1 to 2000 characters.'
  if (url.trim() && !safeResourceLink(url.trim())) errors.url = 'Enter a valid HTTPS URL.'
  if (mode === 'create' && !pair) errors.scope = 'Select an allocated section and subject.'

  const values = { title: title.trim(), description: description.trim(), ...(url.trim() && { url: url.trim() }) }
  const payload = mode === 'create'
    ? { ...values, ...(pair && { sectionId: pair.sectionId, subjectId: pair.subjectId }) }
    : Object.fromEntries(Object.entries(values).filter(([field, value]) => value !== original[field]))
  if (mode === 'edit' && !Object.keys(payload).length) errors.form = 'Change at least one field before saving.'
  return { errors, payload }
}

export function parseResource(data, actorId, id, archived = false) {
  if (!isRecord(data) || !isId(data._id) || (id !== undefined && data._id !== id) ||
    !isId(actorId) || data.teacherId !== actorId || !isId(data.sectionId) || !isId(data.subjectId) ||
    data.archived !== archived || !textWithin(data.title, 180) || !textWithin(data.description, 2000) ||
    (data.url !== undefined && !isHttps(data.url)) || (archived && !textWithin(data.archiveReason, 180))) invalidResponse()
  const { _id, teacherId, sectionId, subjectId, title, description, url, archiveReason } = data
  return { _id, teacherId, sectionId, subjectId, title, description, url, archived, archiveReason }
}

export function parseResourcePage(envelope, actorId, requested) {
  const { data, pagination } = envelope ?? {}
  if (!Array.isArray(data) || !isRecord(pagination) || pagination.page !== requested.page ||
    pagination.limit !== requested.limit || !Number.isSafeInteger(pagination.total) || pagination.total < 0 ||
    pagination.totalPages !== Math.ceil(pagination.total / requested.limit) || data.length > requested.limit) invalidResponse()
  const rows = data.map((row) => parseResource(row, actorId))
  if (new Set(rows.map(({ _id }) => _id)).size !== rows.length) invalidResponse()
  return { rows, pagination }
}

export function validateResourceWrite(result, { mode, actorId, original, payload }) {
  const row = parseResource(result, actorId, original?._id, mode === 'archive')
  const expected = mode === 'archive' ? { ...original, archiveReason: payload.reason }
    : { ...original, ...payload }
  const fields = ['sectionId', 'subjectId', 'title', 'description', 'url']
  if (mode === 'archive') fields.push('archiveReason')
  if (fields.some((field) => row[field] !== expected[field])) invalidResponse()
  return row
}

export function accessDenied(error) {
  return [401, 403, 404].includes(error?.status) || ['UNAUTHORIZED', 'FORBIDDEN', 'NOT_FOUND'].includes(error?.code)
}
