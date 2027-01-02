import { authService } from '../../app/store.js'
import { ApiError } from '../../shared/api/errors.js'

const text = (value) => typeof value === 'string' && value.trim().length > 0

export function parseTeacherProfile(data, actorId) {
  if (!data || data._id !== actorId || data.role !== 'teacher')
    throw new ApiError('FORBIDDEN', { status: 403 })
  if (!text(data.name) || !text(data.email) ||
    [data.code, data.phone].some((value) => value != null && typeof value !== 'string'))
    throw new ApiError('INVALID_RESPONSE')
  return {
    name: data.name,
    role: data.role,
    email: data.email,
    ...(text(data.code) && { code: data.code }),
    ...(text(data.phone) && { phone: data.phone }),
  }
}

export async function readTeacherProfile(actorId, signal) {
  return parseTeacherProfile(await authService.readTeacherSelf(actorId, signal), actorId)
}
