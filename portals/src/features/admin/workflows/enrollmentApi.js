import { apiClient } from '../../../app/store.js'
import { ApiError } from '../../../shared/api/errors.js'
import { listMasterRecords, parseManagementPage, parseMasterRecord } from '../academics/api.js'
import { collectFinancePages, isFinanceId, isFinanceText } from './finance.js'
import { readApplication } from './admissionApi.js'

const emailPattern = /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/

export function guardianProvisioningEligible(row, mode) {
  if (mode === 'existing') return row.enrollmentProvisioning === 'invite'
  return mode === 'new' && ['legacy', 'invite'].includes(row.enrollmentProvisioning)
}

export function enrollmentEligible(row, invoice) {
  return row?.archived === false && row.status === 'approved' && invoice?.state === 'paid' &&
    (row.guardianAssociationVersion === undefined || (Date.parse(row.guardianDecision?.validUntil) > Date.now() &&
      guardianProvisioningEligible(row, row.guardianDecision.mode)))
}

export function sectionMatches(section, row) {
  return section?.archived === false && isFinanceId(section._id) &&
    section.sessionId === row.sessionId && section.classId === row.classId
}

export function enrollmentInput(values, decision) {
  const { sectionId, studentPassword, parentPassword } = values
  const rollNo = values.rollNo.trim()
  const studentEmail = values.studentEmail.trim().toLowerCase()
  const errors = {}
  if (!isFinanceId(sectionId)) errors.sectionId = 'Choose an eligible section.'
  if (!isFinanceText(rollNo)) errors.rollNo = 'Enter a roll number of 1 to 180 characters.'
  if (studentEmail.length > 160 || !emailPattern.test(studentEmail)) errors.studentEmail = 'Enter a valid student email.'
  if (decision) return { errors, body: { sectionId, rollNo, studentEmail,
    guardianMode: decision.mode, expectedAssociationVersion: decision.version } }
  for (const field of ['studentPassword', 'parentPassword']) {
    if (values[field].length < 12 || new globalThis.TextEncoder().encode(values[field]).length > 72)
      errors[field] = 'Use at least 12 characters and no more than 72 UTF-8 bytes.'
  }
  return { errors, body: { sectionId, rollNo, studentEmail, studentPassword, parentPassword } }
}

export async function enrollmentAcademics(row, signal) {
  async function activeMaster(kind, id) {
    const { rows, pagination } = await listMasterRecords(kind, { id, limit: 1, status: 'active', signal })
    if (pagination.page !== 1 || pagination.limit !== 1 || pagination.total !== 1 ||
        rows.length !== 1 || rows[0]._id !== id || rows[0].archived) throw new ApiError('INVALID_RESPONSE')
    return rows[0]
  }

  const [session, klass, sections] = await Promise.all([
    activeMaster('sessions', row.sessionId), activeMaster('classes', row.classId),
    collectFinancePages((page, limit) => listMasterRecords('sections', {
      sessionId: row.sessionId, classId: row.classId, status: 'active', page, limit, signal,
    })),
  ])
  return { session, klass, sections: sections.filter((section) => sectionMatches(section, row)) }
}

export async function enrollmentSection(row, sectionId, signal) {
  const { data } = await apiClient.get('/admin/sections/' + sectionId, { signal })
  const section = parseMasterRecord('sections', data)
  return section._id === sectionId && sectionMatches(section, row) ? section : null
}

function validEnrollment(row) {
  if (!isFinanceId(row?._id) || !isFinanceId(row.studentId) ||
      !isFinanceId(row.sessionId) || !isFinanceId(row.sectionId) ||
      row.archived !== false || !isFinanceText(row.rollNo)) throw new ApiError('INVALID_RESPONSE')
  return row
}

export async function enrollApplication(application, body, signal) {
  const { data } = await apiClient.post('/admin/applications/' + application._id + '/enroll', body, { signal })
  const enrolled = validEnrollment(data)
  if (enrolled.sessionId !== application.sessionId || enrolled.sectionId !== body.sectionId ||
      enrolled.rollNo !== body.rollNo) throw new ApiError('INVALID_RESPONSE')
  return enrolled
}

export async function readEnrollment(application, signal) {
  if (!isFinanceId(application.studentId)) return null
  const params = { studentId: application.studentId, sessionId: application.sessionId, status: 'active', limit: 2 }
  const response = await apiClient.get('/admin/enrollments', { params, signal })
  const { rows, pagination } = parseManagementPage(response, validEnrollment)
  if (pagination.page !== 1 || pagination.limit !== 2 || pagination.total !== rows.length || rows.length > 1 ||
      rows.some((row) => row.studentId !== application.studentId || row.sessionId !== application.sessionId))
    throw new ApiError('INVALID_RESPONSE')
  return rows[0] ?? null
}

export async function recheckEnrollment(evidence, signal) {
  const row = await readApplication(evidence.applicationId, signal)
  if (row.archived || row.sessionId !== evidence.sessionId || row.classId !== evidence.classId ||
      !['approved', 'enrolled'].includes(row.status)) return 'Conflicting application state.'
  if (row.status === 'approved') return 'Unchanged: the application is still approved.'
  const enrollment = await readEnrollment(row, signal)
  if (!enrollment) return 'Enrollment evidence is unavailable.'
  if (enrollment.sectionId !== evidence.sectionId) return 'Conflicting enrollment placement.'
  return 'Matching enrollment placement is recorded. This does not establish which request created it.'
}

const key = (owner) => 'schoolhub.enrollment-review.' + owner

export function readEnrollmentReview(owner) {
  try {
    const raw = globalThis.sessionStorage.getItem(key(owner))
    if (raw === null) return null
    const value = JSON.parse(raw)
    if (value?.version === 1 && Object.keys(value).length === 5 &&
        [value.applicationId, value.sessionId, value.classId, value.sectionId].every(isFinanceId)) return value
  } catch { /* Unavailable storage must block enrollment. */ }
  return { invalid: true }
}

export function saveEnrollmentReview(owner, row, sectionId) {
  globalThis.sessionStorage.setItem(key(owner), JSON.stringify({
    version: 1, applicationId: row._id, sessionId: row.sessionId, classId: row.classId, sectionId,
  }))
}

export function clearEnrollmentReview(owner) {
  globalThis.sessionStorage.removeItem(key(owner))
  if (readEnrollmentReview(owner)) throw new Error('Review storage could not be cleared.')
}
