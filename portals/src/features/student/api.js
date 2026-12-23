import { apiClient } from '../../app/store.js'

export async function getStudentDashboard({ signal } = {}) {
  const { data } = await apiClient.get('/student/dashboard', { signal })
  return data
}
