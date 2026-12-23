
import { apiClient } from '../../app/store.js'
import { ApiError } from '../../shared/api/errors.js'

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
