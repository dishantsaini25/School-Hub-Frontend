import { apiClient } from '../../app/store.js'
import { validateStudentDashboard } from './dashboardContract.js'
import { parseStudentProfile } from './profileContract.js'

export async function getStudentDashboard({ signal } = {}) {
  const { data } = await apiClient.get('/student/dashboard', { signal })
  return validateStudentDashboard(data)
}

export async function getStudentProfile({ signal } = {}) {
  const { data } = await apiClient.get('/student/profile', { signal })
  return parseStudentProfile(data)
}
