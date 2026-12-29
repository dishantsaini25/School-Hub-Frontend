import { ApiError } from '../../../shared/api/errors.js'

export const isFinanceId = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)
export const isFinanceText = (value) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 180
export const isPaise = (value) => Number.isSafeInteger(value) && value >= 1 && value <= 100_000_000

export function isDueDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function rupeesToPaise(value) {
  const parts = typeof value === 'string' && /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(value.trim())
  if (!parts) return null
  const paise = BigInt(parts[1]) * 100n + BigInt((parts[2] ?? '').padEnd(2, '0'))
  return paise >= 1n && paise <= 100_000_000n ? Number(paise) : null
}

export function paiseInput(amount) {
  return String(Math.floor(amount / 100)) + '.' + String(amount % 100).padStart(2, '0')
}

export function formatInr(amount) {
  if (!Number.isSafeInteger(amount)) return 'Unavailable'
  return (amount / 100).toLocaleString('en-IN', { style: 'currency', currency: 'INR' })
}

export function feeInput(values, mode, original) {
  const errors = {}
  if (mode === 'archive') {
    const reason = values.reason.trim()
    if (!isFinanceText(reason)) errors.reason = 'Enter an archive reason of 1–180 characters.'
    return { errors, body: { reason } }
  }

  const { sessionId, classId } = values
  const head = values.head.trim()
  const amountPaise = rupeesToPaise(values.amount)
  if (!isFinanceId(sessionId)) errors.sessionId = 'Choose an active academic session.'
  if (!isFinanceId(classId)) errors.classId = 'Choose an active class.'
  if (!isFinanceText(head)) errors.head = 'Enter a fee head of 1–180 characters.'
  if (amountPaise === null) errors.amount = 'Enter ₹0.01 to ₹10,00,000 with up to two decimal places.'
  const body = { sessionId, classId, head, amountPaise }
  if (mode !== 'edit' || Object.keys(errors).length) return { errors, body }

  const changes = Object.fromEntries(Object.entries(body).filter(([key, value]) => value !== original[key]))
  if (!Object.keys(changes).length) errors.form = 'Change at least one field before saving.'
  return { errors, body: changes }
}

export function invoiceInput(values) {
  const { studentId, feeId, dueDate } = values
  const errors = {}
  if (!isFinanceId(studentId)) errors.studentId = 'Choose an active student.'
  if (!isFinanceId(feeId)) errors.feeId = 'Choose an active fee structure.'
  if (!isDueDate(dueDate)) errors.dueDate = 'Enter a valid due date.'
  return { errors, body: { studentId, feeId, dueDate } }
}

export function matchesFeeClass(enrollment, section, studentId, fee) {
  return enrollment?.archived === false && enrollment.studentId === studentId &&
    enrollment.sessionId === fee.sessionId && section?.archived === false &&
    section._id === enrollment.sectionId && section.sessionId === fee.sessionId && section.classId === fee.classId
}

export function invoiceCandidates(rows, { body, fee, knownIds }) {
  return rows.filter((row) => !knownIds.has(row._id) &&
    row.studentId === body.studentId && row.dueDate === body.dueDate &&
    row.applicationId == null && row.head === fee.head && row.amountPaise === fee.amountPaise)
}

export function classifyInvoiceCheck(rows, attempt) {
  const candidates = invoiceCandidates(rows, attempt)
  if (candidates.length === 1) return 'One new matching invoice was found. It does not prove the original submission succeeded. Administrator review is required.'
  if (candidates.length > 1) return 'Multiple new matching invoices were found. The outcome is uncertain. Administrator review is required.'
  return 'No new matching invoice was found. The outcome is still uncertain. Administrator review is required.'
}

export function observedFeeChange(rows, { mode, body, record }) {
  if (mode === 'create') {
    return rows.some((row) => !row.archived &&
      Object.entries(body).every(([field, value]) => row[field] === value))
  }
  return rows.some((row) => row._id === record._id && (mode === 'archive'
    ? row.archived && (!body || row.archiveReason === body.reason)
    : !row.archived && Object.entries(body).every(([field, value]) => row[field] === value)))
}

// Stable ordering, complete pages and distinct IDs are required before using a list as evidence.
export async function collectFinancePages(load) {
  const rows = new Map()
  const limit = 100
  let total
  for (let page = 1; page <= 10_000; page += 1) {
    const result = await load(page, limit)
    const meta = result.pagination
    total ??= meta.total
    const expected = Math.max(0, Math.min(limit, total - (page - 1) * limit))
    if (meta.page !== page || meta.limit !== limit || meta.total !== total ||
      meta.totalPages !== Math.ceil(total / limit) || meta.totalPages > 10_000 ||
      result.rows.length !== expected) throw new ApiError('INVALID_RESPONSE')
    for (const row of result.rows) {
      if (rows.has(row._id)) throw new ApiError('INVALID_RESPONSE')
      rows.set(row._id, row)
    }
    if (page >= meta.totalPages) return [...rows.values()]
  }
  throw new ApiError('INVALID_RESPONSE')
}
