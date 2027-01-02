import { apiClient } from '../../../app/store.js'
import { ApiError } from '../../../shared/api/errors.js'
import { listAccounts } from '../accounts/api.js'
import { listAllMasterRecords, listMasterRecords, managementRecord, parseManagementPage, parseMasterRecord } from '../academics/api.js'
import { collectFinancePages, isDueDate, isFinanceId, isFinanceText, isPaise, matchesFeeClass } from './finance.js'

const feePath = '/admin/fee-structures'
const invoicePath = '/admin/invoices'

function invalidResponse() {
  throw new ApiError('INVALID_RESPONSE')
}

function feeRecord(row) {
  managementRecord(row)
  if (![row.sessionId, row.classId].every(isFinanceId) || !isFinanceText(row.head) ||
    !isPaise(row.amountPaise) || typeof row.archived !== 'boolean') invalidResponse()
  return row
}

function invoiceRecord(row) {
  managementRecord(row)
  const { studentId, applicationId, dueDate, head, amountPaise, archived, paid } = row
  if ((studentId != null && !isFinanceId(studentId)) || (applicationId != null && !isFinanceId(applicationId)) ||
    !isDueDate(dueDate) || !isFinanceText(head) || !isPaise(amountPaise) ||
    typeof archived !== 'boolean' || typeof paid !== 'boolean') invalidResponse()
  return row
}

async function getPage(path, parseRow, params, signal) {
  return parseManagementPage(await apiClient.get(path, { params, signal }), parseRow)
}

function allPages(path, parseRow, filters, signal) {
  return collectFinancePages((page, limit) => getPage(path, parseRow, { ...filters, page, limit, sort: 'oldest' }, signal))
}

export async function feeReferences(signal) {
  const [sessions, classes] = await Promise.all([
    listAllMasterRecords('sessions', signal), listAllMasterRecords('classes', signal),
  ])
  return { sessions: sessions.filter((row) => !row.archived), classes: classes.filter((row) => !row.archived) }
}

export async function archiveFeeLabels(record, signal) {
  async function label(kind, id) {
    const { rows } = await listMasterRecords(kind, { id, status: 'all', limit: 1, signal })
    return rows.find((row) => row._id === id)?.name
  }
  // Archiving a fee does not require its academic references to remain active or available.
  const [session, klass] = await Promise.allSettled([
    label('sessions', record.sessionId), label('classes', record.classId),
  ])
  return {
    session: session.status === 'fulfilled' ? session.value : undefined,
    klass: klass.status === 'fulfilled' ? klass.value : undefined,
  }
}

export async function academicLabels(rows, signal) {
  async function labels(kind, field) {
    const ids = [...new Set(rows.map((row) => row[field]).filter(isFinanceId))]
    const names = await Promise.all(ids.map(async (id) => {
      const { rows } = await listMasterRecords(kind, { id, limit: 1, status: 'all', signal })
      return rows.find((row) => row._id === id)?.name
    }).map((lookup) => lookup.catch(() => undefined)))
    return new Map(ids.map((id, index) => [id, names[index]]))
  }
  const [sessionId, classId] = await Promise.all([labels('sessions', 'sessionId'), labels('classes', 'classId')])
  return { sessionId, classId }
}

export function searchInvoiceStudents(q, page, signal) {
  return listAccounts('students', { q, page, status: 'active', sort: 'nameAsc', signal })
}

export async function searchInvoiceFees(q, page, signal) {
  const limit = 25
  const result = await getPage(feePath, feeRecord, { q: q || undefined, page, limit, status: 'active', sort: 'headAsc' }, signal)
  if (result.pagination.page !== page || result.pagination.limit !== limit ||
    result.rows.some((row) => row.archived) || new Set(result.rows.map((row) => row._id)).size !== result.rows.length) {
    invalidResponse()
  }
  return result
}

export async function readInvoiceFee(id, signal) {
  const { data } = await apiClient.get(feePath + '/' + id, { signal })
  const fee = feeRecord(data)
  if (fee._id !== id || fee.archived) invalidResponse()
  return fee
}

export async function eligibleEnrollment(studentId, fee, signal) {
  const params = { studentId, sessionId: fee.sessionId, status: 'active', page: 1, limit: 2 }
  const { rows, pagination } = await getPage('/admin/enrollments', managementRecord, params, signal)
  if (pagination.page !== 1 || pagination.limit !== 2 ||
    pagination.total !== rows.length || rows.length > 1) invalidResponse()
  const [enrollment] = rows
  if (!enrollment) return false
  if (enrollment.studentId !== studentId || enrollment.sessionId !== fee.sessionId ||
    enrollment.archived !== false || !isFinanceId(enrollment.sectionId)) invalidResponse()
  try {
    const { data } = await apiClient.get('/admin/sections/' + enrollment.sectionId, { signal })
    const section = parseMasterRecord('sections', data)
    return matchesFeeClass(enrollment, section, studentId, fee)
  } catch (error) {
    if (error.status === 404 && error.definitive) return false
    throw error
  }
}

export async function writeFee(mode, record, body) {
  const path = record ? feePath + '/' + record._id : feePath
  const { data } = mode === 'archive' ? await apiClient.delete(path, { data: body })
    : mode === 'edit' ? await apiClient.patch(path, body) : await apiClient.post(path, body)
  const row = feeRecord(data)
  if ((record && row._id !== record._id) || row.archived !== (mode === 'archive') ||
    !(mode === 'archive' ? row.archiveReason === body.reason
      : Object.entries(body).every(([key, value]) => row[key] === value))) invalidResponse()
  return row
}

export async function writeInvoice(body, issuanceKey) {
  const { data } = await apiClient.post(invoicePath, body, { issuanceKey })
  const row = invoiceRecord(data)
  if (row.studentId !== body.studentId || row.dueDate !== body.dueDate || row.paid ||
    row.archived || row.applicationId != null) invalidResponse()
  return row
}

export async function recoverInvoice({ body, issuanceKey }, signal) {
  const { data } = await apiClient.get(invoicePath + '/issuance', {
    issuanceKey, signal,
  })
  const row = invoiceRecord(data)
  if (row.studentId !== body.studentId || row.dueDate !== body.dueDate || row.applicationId != null) invalidResponse()
  return row
}

export async function invoicesForSubmission({ studentId, dueDate }, signal) {
  const rows = await allPages(invoicePath, invoiceRecord, { studentId, dueFrom: dueDate, dueTo: dueDate }, signal)
  if (rows.some((row) => row.studentId !== studentId || row.dueDate !== dueDate)) invalidResponse()
  return rows
}

export function feesForSubmission({ mode, record, body }, signal) {
  const filters = mode === 'create' ? { sessionId: body.sessionId, classId: body.classId, q: body.head, status: 'all' }
    : { id: record._id, status: 'all' }
  return allPages(feePath, feeRecord, filters, signal)
}
