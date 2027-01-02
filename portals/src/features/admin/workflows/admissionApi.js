import { apiClient } from '../../../app/store.js'
import { ApiError } from '../../../shared/api/errors.js'
import { parseManagementPage } from '../academics/api.js'
import { isFinanceId, isFinanceText, isPaise } from './finance.js'

const stages = ['submitted', 'approved', 'rejected', 'enrolled']
const decisions = ['approved', 'rejected']
const base = '/admin/applications'

export function canReview(row) {
  return row?.archived === false && row.status === 'submitted'
}

export function decisionBody(status, input) {
  const note = typeof input === 'string' ? input.trim() : ''
  if (!decisions.includes(status) || !isFinanceText(note)) return null
  return { status, note }
}

export function applicationDetails(row, id) {
  if (!isFinanceId(id) || row?._id !== id || !stages.includes(row.status) ||
      typeof row.archived !== 'boolean' || !isFinanceId(row.classId) || !isFinanceId(row.sessionId) ||
      !isFinanceText(row.studentName) || !isFinanceText(row.guardianName) ||
      (row.note != null && !isFinanceText(row.note)) || (row.studentId != null && !isFinanceId(row.studentId))) throw new ApiError('INVALID_RESPONSE')
  const { _id, studentName, guardianName, classId, sessionId, status, archived, note, studentId } = row
  const { guardianAssociationVersion, guardianDecision, enrollmentProvisioning } = row
  if (guardianAssociationVersion === undefined) return { _id, studentName, guardianName, classId, sessionId, status, archived, note, studentId }
  if (!Number.isSafeInteger(guardianAssociationVersion) || guardianAssociationVersion < 0 ||
      !['legacy', 'invite', 'unavailable'].includes(enrollmentProvisioning) ||
      (guardianDecision !== null && (!validGuardianDecision(guardianDecision) ||
        guardianDecision.version !== guardianAssociationVersion))) throw new ApiError('INVALID_RESPONSE')
  return { _id, studentName, guardianName, classId, sessionId, status, archived, note, studentId,
    guardianAssociationVersion, guardianDecision, enrollmentProvisioning }
}

function validGuardianDecision(value) {
  return value && ['existing', 'new'].includes(value.mode) && Number.isSafeInteger(value.version) && value.version > 0 &&
    (value.mode === 'existing' ? isFinanceId(value.parentId) : value.parentId === undefined) &&
    typeof value.verifiedAt === 'string' && typeof value.validUntil === 'string' &&
    Date.parse(value.validUntil) - Date.parse(value.verifiedAt) === 24 * 60 * 60 * 1000
}

export async function saveGuardianAssociation(row, body, signal) {
  const { data } = await apiClient.put(base + '/' + row._id + '/guardian-association', body, { signal })
  if (!validGuardianDecision(data) || data.version !== body.expectedVersion + 1 || data.mode !== body.mode ||
      data.parentId !== body.parentId) throw new ApiError('INVALID_RESPONSE')
  return data
}

export async function readApplication(id, signal) {
  if (!isFinanceId(id)) throw new ApiError('INVALID')
  const response = await apiClient.get(base, { params: { id, limit: 1 }, signal })
  const { rows, pagination } = parseManagementPage(response, (row) => applicationDetails(row, id))
  if (pagination.page !== 1 || pagination.limit !== 1 || pagination.total !== rows.length)
    throw new ApiError('INVALID_RESPONSE')
  if (!rows.length) throw new ApiError('NOT_FOUND')
  return rows[0]
}

export function invoiceEvidence(rows, total, id) {
  if (!total) return { state: 'unavailable' }
  if (total !== 1 || rows.length !== 1) return { state: 'conflicting' }
  const row = rows[0]
  if (row?.applicationId !== id || !isFinanceId(row._id) || row.head !== 'Admission' ||
      row.studentId != null || !isPaise(row.amountPaise) || typeof row.paid !== 'boolean' ||
      typeof row.archived !== 'boolean') return { state: 'conflicting' }
  return { state: row.archived ? 'archived' : row.paid ? 'paid' : 'unpaid', amountPaise: row.amountPaise }
}

export async function readAdmissionInvoice(applicationId, signal) {
  const response = await apiClient.get('/admin/invoices', { params: { applicationId, limit: 2 }, signal })
  const { rows, pagination } = parseManagementPage(response, (row) => row ?? {})
  if (pagination.page !== 1 || pagination.limit !== 2 || rows.length !== Math.min(2, pagination.total))
    throw new ApiError('INVALID_RESPONSE')
  return invoiceEvidence(rows, pagination.total, applicationId)
}

export async function reviewApplication(id, body, signal) {
  const { data } = await apiClient.patch(base + '/' + id + '/status', body, { signal })
  const row = applicationDetails(data, id)
  if (row.archived || row.status !== body.status || row.note !== body.note) throw new ApiError('INVALID_RESPONSE')
  return row
}

export function decisionEvidence(application, invoice, desired) {
  if (application.archived) return 'Conflicting evidence: the application is archived.'
  if (application.status === 'submitted') return invoice && invoice.state !== 'unavailable'
    ? 'Conflicting invoice evidence: the application is still submitted.'
    : 'Unchanged: the application is still submitted.'
  if (application.status !== desired) return 'Conflicting evidence: the current stage differs from the requested decision.'
  if (!invoice || invoice.state === 'unavailable') {
    if (desired === 'approved') return 'Invoice evidence is unavailable for the approved application.'
  } else if (desired !== 'approved' || !['unpaid', 'paid'].includes(invoice.state)) {
    return 'Conflicting invoice evidence for the requested decision.'
  }
  return 'Matching backend state. This does not prove which request caused it or verify the submitted note.'
}

export function readDecisionReview(owner) {
  try {
    const raw = globalThis.sessionStorage.getItem('schoolhub.admission-review.' + owner)
    if (raw === null) return null
    const value = JSON.parse(raw)
    if (value?.version === 1 && isFinanceId(value.id) && decisions.includes(value.status) &&
      Object.keys(value).length === 3) return value
  } catch { /* Unavailable storage must block writes. */ }
  return { invalid: true }
}

export function saveDecisionReview(owner, id, status) {
  globalThis.sessionStorage.setItem('schoolhub.admission-review.' + owner, JSON.stringify({ version: 1, id, status }))
}

export function clearDecisionReview(owner) {
  globalThis.sessionStorage.removeItem('schoolhub.admission-review.' + owner)
  if (readDecisionReview(owner)) throw new Error('Review storage is unavailable.')
}
