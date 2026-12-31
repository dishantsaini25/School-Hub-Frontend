import { ApiError } from '../../../shared/api/errors.js'

export const audiences = [
  { value: 'admin', label: 'Administrators' },
  { value: 'teacher', label: 'Teachers' },
  { value: 'student', label: 'Students' },
  { value: 'parent', label: 'Parents' },
]

export function prepareAnnouncement(role, value) {
  const audience = audiences.find((option) => option.value === role)
  const text = typeof value === 'string' ? value.trim() : ''
  const errors = {}
  if (!audience) errors.role = 'Select an audience.'
  if (text.length < 1 || text.length > 2000) errors.text = 'Enter an announcement of 1 to 2000 characters.'
  return Object.keys(errors).length ? { errors } : { errors, payload: { role, text }, audience: audience.label }
}

export function parseAnnouncementCount(data) {
  if (!data || !Number.isSafeInteger(data.sent) || data.sent < 0) throw new ApiError('INVALID_RESPONSE')
  return data.sent
}
