
import { apiClient } from '../../app/store.js'
import { ApiError } from '../../shared/api/errors.js'
import { parseAttendance, parseResults, parseTimetable, studentIdPattern } from './academicData.js'
import { parseChildInvoices, parseParentPayments, parsePaymentReceipt } from './financeData.js'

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

export async function getPaymentReceipt(paymentId, signal) {
  requireFinanceId(paymentId)
  const { data } = await apiClient.get(`/payments/${paymentId}/receipt`, { signal })
  return parsePaymentReceipt(data, paymentId)
}
