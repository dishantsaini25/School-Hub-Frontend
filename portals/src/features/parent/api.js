
import { apiClient } from '../../app/store.js'
import { parseCheckoutOrder, parseCheckoutStatus, parseCheckoutVerification } from './checkoutData.js'
import { ApiError } from '../../shared/api/errors.js'
import { parseAttendance, parseExaminations, parseResults, parseTeacherAllocations, parseTimetable, studentIdPattern } from './academicData.js'
import { parseChildAssignments, parseLeave, parseLeaveHistory, parseProgress, validateLeaveFields } from './childLearningData.js'
import { parseChildInvoicePage, parseChildInvoices, parseParentPaymentPage, parseParentPayments, parsePaymentReceipt } from './financeData.js'
import { parsePolicyResponse, validatePolicyQuestion } from './policyData.js'

export async function getLinkedChildren(signal) {
  const { data } = await apiClient.get('/parent/children', {
    signal,
  })

  if (!Array.isArray(data)) {
    throw new ApiError('INVALID_RESPONSE')
  }

  return data
}

export async function getChildDashboard(studentId, signal) {
  if (
    typeof studentId !== 'string' ||
    !/^[a-fA-F0-9]{24}$/.test(studentId)
  ) {
    throw new ApiError('INVALID')
  }

  const { data } = await apiClient.get(
    `/parent/children/${studentId}/dashboard`,
    { signal },
  )

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new ApiError('INVALID_RESPONSE')
  }

  return data
}

async function getChildAcademic(studentId, signal, operation, parse) {
  if (typeof studentId !== 'string' || !studentIdPattern.test(studentId)) {
    throw new ApiError('INVALID')
  }
  const { data } = await apiClient.get(`/parent/children/${studentId}/${operation}`, { signal })
  return parse(data, studentId)
}

export function getChildAttendance(studentId, signal) {
  return getChildAcademic(studentId, signal, 'attendance', parseAttendance)
}

export function getChildTimetable(studentId, signal) {
  return getChildAcademic(studentId, signal, 'timetable', parseTimetable)
}

export function getChildResults(studentId, signal) {
  return getChildAcademic(studentId, signal, 'results', parseResults)
}

export function getChildExams(studentId, signal) {
  return getChildAcademic(studentId, signal, 'exams', parseExaminations)
}

export function getChildTeachers(studentId, signal) {
  return getChildAcademic(studentId, signal, 'teachers', parseTeacherAllocations)
}

function requireFinanceId(id) {
  if (typeof id !== 'string' || !studentIdPattern.test(id)) throw new ApiError('INVALID')
}

export async function getChildInvoices(studentId, signal) {
  requireFinanceId(studentId)
  const response = await apiClient.get(`/parent/children/${studentId}/invoices`, { signal })
  return parseChildInvoices(response, studentId)
}

export async function getParentPayments(payerId, signal) {
  requireFinanceId(payerId)
  const response = await apiClient.get('/parent/payments', { signal })
  return parseParentPayments(response, payerId)
}

export async function getChildInvoicePage(studentId, signal, params) {
  requireFinanceId(studentId)
  if (params.id !== undefined) requireFinanceId(params.id)
  const response = await apiClient.get(`/parent/children/${studentId}/invoices`, { params, signal })
  return parseChildInvoicePage(response, studentId, params)
}

export async function getChildInvoice(studentId, invoiceId, signal) {
  const { invoices } = await getChildInvoicePage(studentId, signal, { id: invoiceId, page: 1, limit: 1 })
  return invoices.find(({ id }) => id === invoiceId)
}

export async function getParentPaymentPage(payerId, signal, params) {
  requireFinanceId(payerId)
  const response = await apiClient.get('/parent/payments', { params, signal })
  return parseParentPaymentPage(response, payerId, params)
}

export async function getPaymentReceipt(paymentId, signal) {
  requireFinanceId(paymentId)
  const { data } = await apiClient.get(`/payments/${paymentId}/receipt`, { signal })
  return parsePaymentReceipt(data, paymentId)
}

export function getChildProgress(studentId, signal) {
  return getChildAcademic(studentId, signal, 'progress', parseProgress)
}

export function getChildAssignments(studentId, signal) {
  return getChildAcademic(studentId, signal, 'assignments', parseChildAssignments)
}

export function getChildLeaves(studentId, parentId, signal) {
  return getChildAcademic(studentId, signal, 'leaves', (data) => parseLeaveHistory(data, studentId, parentId))
}

export async function submitChildLeave(studentId, parentId, fields, signal) {
  if (![studentId, parentId].every((id) => typeof id === 'string' && studentIdPattern.test(id))) {
    throw new ApiError('INVALID')
  }
  const { fieldErrors, body } = validateLeaveFields(fields)
  if (Object.keys(fieldErrors).length) throw new ApiError('INVALID', { fieldErrors })
  const { data } = await apiClient.post(`/parent/children/${studentId}/leaves`, body, { signal })
  const leave = parseLeave(data, studentId, parentId)
  if (leave.status !== 'pending' || leave.fromDate !== body.fromDate ||
    leave.toDate !== body.toDate || leave.reason !== body.reason) throw new ApiError('INVALID_RESPONSE')
  return leave
}

export async function createParentPaymentOrder(invoiceId, amountPaise, signal) {
  requireFinanceId(invoiceId)
  const { data } = await apiClient.post('/payments/orders', { invoiceId, checkoutIntent: 'new-only' }, { signal })
  return parseCheckoutOrder(data, amountPaise)
}

export async function verifyParentPayment(paymentId, proof, signal) {
  const { data } = await apiClient.post('/payments/verify', proof, { signal })
  return parseCheckoutVerification(data, paymentId)
}

export async function getParentPaymentStatus(invoiceId, amountPaise, signal) {
  requireFinanceId(invoiceId)
  const { message, data } = await apiClient.get(`/payments/invoices/${invoiceId}/status`, { signal })
  if (message !== 'OK') throw new ApiError('INVALID_RESPONSE')
  return parseCheckoutStatus(data, invoiceId, amountPaise)
}

export async function queryParentPolicy(value, signal) {
  const question = validatePolicyQuestion(value)
  const { data, message } = await apiClient.post('/ai/query', { question }, { signal })
  if (message !== 'OK') throw new ApiError('INVALID_RESPONSE')
  return parsePolicyResponse(data)
}
