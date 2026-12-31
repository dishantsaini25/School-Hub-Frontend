import { apiClient } from '../../../app/store.js'
import { ApiError } from '../../../shared/api/errors.js'
import { managementRecord, parseManagementPage } from '../academics/api.js'

export const maxEnquiryPage = 10_000

const hasText = (value, max) => typeof value === 'string' && Boolean(value.trim()) && value.length <= max

function isTimestamp(value) {
  if (typeof value !== 'string') return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString() === value
}

function enquiryRecord(row) {
  managementRecord(row)
  if (!hasText(row.name, 180) || !hasText(row.email, 160) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email) ||
      !hasText(row.message, 2000) || typeof row.archived !== 'boolean' ||
      !isTimestamp(row.createdAt) || !isTimestamp(row.updatedAt) ||
      (row.archiveReason !== undefined && !hasText(row.archiveReason, 180))) {
    throw new ApiError('INVALID_RESPONSE')
  }
  return row
}

export async function listEnquiries(_resource, params, signal) {
  const { page, limit } = params
  const response = await apiClient.get('/admin/enquiries', { params, signal })
  const result = parseManagementPage(response, enquiryRecord)
  if (result.pagination.page !== page || result.pagination.page > maxEnquiryPage ||
      result.pagination.limit !== limit) throw new ApiError('INVALID_RESPONSE')
  return result
}
