import { apiClient } from '../../app/store.js'
import { parseAllocations, parseDashboardCounts } from './dashboard-data.js'

export async function readDashboard(signal) {
  const { data } = await apiClient.get('/teacher/dashboard', { signal })
  return parseDashboardCounts(data)
}

export async function readClasses(signal) {
  const { data } = await apiClient.get('/teacher/classes', { signal })
  return parseAllocations(data)
}
