import { ApiError } from '../../shared/api/errors.js'
import { isText, studentIdPattern } from './academicData.js'

const isId = (value) => typeof value === 'string' && studentIdPattern.test(value)
const isRecord = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const isAmount = (value) => Number.isSafeInteger(value) && value > 0
const optional = (value, validate) => value == null || validate(value)
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })
const paymentDate = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
})

function isTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString() === value
}

function isDueDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    isTimestamp(value + 'T00:00:00.000Z')
}

function validMetadata(row) {
  return typeof row.archived === 'boolean' &&
    optional(row.archiveReason, (value) => typeof value === 'string') &&
    optional(row.createdAt, isTimestamp) && optional(row.updatedAt, isTimestamp)
}

function parseCollection(response, parseRow) {
  if (!isRecord(response) || Object.hasOwn(response, 'pagination') || !Array.isArray(response.data)) {
    throw new ApiError('INVALID_RESPONSE')
  }

  const ids = new Set()
  return response.data.map((row) => {
    if (!isRecord(row) || !isId(row._id) || ids.has(row._id) || !validMetadata(row)) {
      throw new ApiError('INVALID_RESPONSE')
    }
    ids.add(row._id)
    return parseRow(row)
  })
}

export function invoiceTotals(invoices) {
  const totals = { totalPaise: 0, paidPaise: 0, activeOutstandingPaise: 0 }
  for (const { amountPaise, paid, archived } of invoices) {
    if (!isAmount(amountPaise) || typeof paid !== 'boolean' || typeof archived !== 'boolean') {
      throw new ApiError('INVALID_RESPONSE')
    }
    totals.totalPaise += amountPaise
    if (paid) totals.paidPaise += amountPaise
    if (!paid && !archived) totals.activeOutstandingPaise += amountPaise
    if (!Number.isSafeInteger(totals.totalPaise)) throw new ApiError('INVALID_RESPONSE')
  }
  return totals
}

export function parseChildInvoices(response, studentId) {
  const invoices = parseCollection(response, (row) => {
    const { _id, head, amountPaise, dueDate, paid, archived } = row
    if (!isId(studentId) || row.studentId !== studentId || !isText(head) || !isAmount(amountPaise) ||
      (row.currency !== undefined && row.currency !== 'INR') ||
      !isDueDate(dueDate) || typeof paid !== 'boolean' || !optional(row.applicationId, isId)) {
      throw new ApiError('INVALID_RESPONSE')
    }
    return { id: _id, head, amountPaise, dueDate, paid, archived, ...(row.applicationId && { applicationId: row.applicationId }) }
  })
  return { invoices, totals: invoiceTotals(invoices) }
}

export function parseParentPayments(response, payerId) {
  return parseCollection(response, (row) => {
    const { _id, invoiceId, status, paidAt, archived, createdAt } = row
    if (!isId(payerId) || row.payerId !== payerId || !isId(invoiceId) ||
      !['creating', 'created', 'paid'].includes(status) || !optional(paidAt, isTimestamp) ||
      !optional(row.orderId, isText) || !optional(row.providerId, isText)) {
      throw new ApiError('INVALID_RESPONSE')
    }
    return { id: _id, invoiceId, status, archived, paidAt: paidAt ?? null, createdAt: createdAt ?? null }
  })
}

function financePagination(pagination, rows, request) {
  const { page, limit, total, totalPages } = pagination ?? {}
  if (page !== request.page || limit !== request.limit || !Number.isSafeInteger(total) || total < 0 ||
    totalPages !== Math.ceil(total / limit) ||
    rows.length !== Math.min(limit, Math.max(0, total - (page - 1) * limit))) {
    throw new ApiError('INVALID_RESPONSE')
  }
  return { page, limit, total, totalPages }
}

export function parseChildInvoicePage(response, studentId, request) {
  if (!isRecord(response)) throw new ApiError('INVALID_RESPONSE')
  if (!Object.hasOwn(response, 'pagination')) return parseChildInvoices(response, studentId)
  const { invoices } = parseChildInvoices({ data: response.data }, studentId)
  const pagination = financePagination(response.pagination, invoices, request)
  const { totalPaise, paidPaise, activeOutstandingPaise } = response.totals ?? {}
  if (![totalPaise, paidPaise, activeOutstandingPaise].every((sum) => Number.isSafeInteger(sum) && sum >= 0) ||
    paidPaise > totalPaise || activeOutstandingPaise > totalPaise - paidPaise ||
    (request.id && invoices.some(({ id }) => id !== request.id))) throw new ApiError('INVALID_RESPONSE')
  return { invoices, pagination, totals: { totalPaise, paidPaise, activeOutstandingPaise } }
}

export function parseParentPaymentPage(response, payerId, request) {
  if (!isRecord(response)) throw new ApiError('INVALID_RESPONSE')
  if (!Object.hasOwn(response, 'pagination')) return { rows: parseParentPayments(response, payerId) }
  const rows = parseParentPayments({ data: response.data }, payerId)
  if (request.state && rows.some(({ status }) => status !== request.state)) throw new ApiError('INVALID_RESPONSE')
  return { rows, pagination: financePagination(response.pagination, rows, request) }
}

export function parsePaymentReceipt(data, paymentId) {
  if (!isRecord(data) || !isId(paymentId) || data.receiptNo !== 'TEST-' + paymentId ||
    !isAmount(data.amountPaise) || !isTimestamp(data.paidAt) || data.currency !== 'INR') {
    throw new ApiError('INVALID_RESPONSE')
  }
  const { receiptNo, amountPaise, paidAt, currency } = data
  return { receiptNo, amountPaise, paidAt, currency }
}

export function formatInr(amountPaise) {
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 0) throw new ApiError('INVALID_RESPONSE')
  const paise = BigInt(amountPaise)
  const fraction = String(paise % 100n).padStart(2, '0')
  return currency.formatToParts(paise / 100n)
    .map((part) => part.type === 'fraction' ? fraction : part.value).join('')
}

export function formatPaymentDate(timestamp) {
  return paymentDate.format(new Date(timestamp))
}

export function sortPaymentRows(rows) {
  return [...rows].sort((a, b) =>
    (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || b.id.localeCompare(a.id),
  )
}

export function pageFinanceRows(rows, page) {
  const limit = 10
  const total = rows.length
  const totalPages = Math.ceil(total / limit)
  const current = Math.max(1, Math.min(page, totalPages))
  return {
    rows: rows.slice((current - 1) * limit, current * limit),
    pagination: { page: current, limit, total, totalPages },
  }
}

export function invoicePage(invoices, { status, visibility, sort, page }) {
  const rows = invoices.filter((invoice) =>
    (status === 'all' || invoice.paid === (status === 'paid')) &&
    (visibility === 'all' || invoice.archived === (visibility === 'archived')),
  )
  rows.sort((a, b) => {
    const difference = sort === 'amount-desc'
      ? b.amountPaise - a.amountPaise
      : a.dueDate.localeCompare(b.dueDate) * (sort === 'due-desc' ? -1 : 1)
    return difference || a.id.localeCompare(b.id)
  })
  return pageFinanceRows(rows, page)
}
