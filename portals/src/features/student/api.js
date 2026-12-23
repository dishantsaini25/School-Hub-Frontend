import { apiClient } from '../../app/store.js'
import { validateStudentDashboard } from './dashboardContract.js'

export async function getStudentDashboard({ signal } = {}) {
  const { data } = await apiClient.get('/student/dashboard', { signal })
  return validateStudentDashboard(data)
}
