import { ApiError } from '../../../shared/api/errors.js'

export const categories = [
  { value: 'faq', label: 'FAQ' }, { value: 'admission', label: 'Admission' }, { value: 'fee', label: 'Fee' },
  { value: 'calendar', label: 'Calendar' }, { value: 'notice', label: 'Notice' },
]
export const audiences = [
  { value: 'admin', label: 'Administrators' }, { value: 'teacher', label: 'Teachers' },
  { value: 'student', label: 'Students' }, { value: 'parent', label: 'Parents' }, { value: 'all', label: 'All roles' },
]

const id = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)
const trim = (value) => typeof value === 'string' ? value.trim() : ''
const inRange = (value, min, max) => value.length >= min && value.length <= max
const hasOption = (options, value) => options.some((option) => option.value === value)
const invalid = () => { throw new ApiError('INVALID_RESPONSE') }

export function prepareIngestion(fields) {
  const { category, audience, approved } = fields
  const title = trim(fields.title)
  const text = trim(fields.text)
  const errors = {}
  if (!inRange(title, 1, 180)) errors.title = 'Enter a title of 1 to 180 characters.'
  if (!hasOption(categories, category)) errors.category = 'Select a supported category.'
  if (!hasOption(audiences, audience)) errors.audience = 'Select a supported audience.'
  if (approved !== true) errors.approved = 'Confirm approval before continuing.'
  if (!inRange(text, 10, 12000)) errors.text = 'Enter document text of 10 to 12000 characters.'
  return Object.keys(errors).length ? { errors } : { errors, payload: { title, category, audience, approved, text } }
}

export function prepareArchive(value) {
  const reason = trim(value)
  return inRange(reason, 1, 180) ? { payload: { reason } } : { error: 'Enter an archive reason of 1 to 180 characters.' }
}

function readMetadata(row, archived) {
  if (!row || !id(row._id) || !id(row.uploadedBy) || !inRange(trim(row.title), 1, 180) ||
    !hasOption(categories, row.category) || !hasOption(audiences, row.audience) || row.archived !== archived ||
    typeof row.createdAt !== 'string' || !Number.isFinite(Date.parse(row.createdAt))) invalid()
  const { _id, title, category, audience, createdAt, uploadedBy } = row
  return { _id, title, category, audience, createdAt, uploadedBy }
}

export function parseKnowledgeMetadata(data) {
  if (!Array.isArray(data)) invalid()
  const rows = data.map((row) => readMetadata(row, false))
  if (new Set(rows.map(({ _id }) => _id)).size !== rows.length) invalid()
  return rows
}

export function parseIngestionResult(data) {
  if (!data || !id(data.docId) || !Number.isSafeInteger(data.chunkCount) || data.chunkCount < 1) invalid()
  return { docId: data.docId, chunkCount: data.chunkCount }
}

export function verifyArchive(data, original, reason) {
  const row = readMetadata(data, true)
  if (data.archiveReason !== reason || Object.keys(row).some((key) => row[key] !== original[key])) invalid()
}

export function permissionDenied(error) {
  return [401, 403].includes(error?.status) || ['UNAUTHORIZED', 'FORBIDDEN'].includes(error?.code)
}
