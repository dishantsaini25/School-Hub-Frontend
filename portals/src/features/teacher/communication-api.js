import { apiClient } from '../../app/store.js'
import { readClassTeacherSections } from './api.js'
import { parseRoster } from './attendance-data.js'
import { ApiError } from '../../shared/api/errors.js'
import {
  parseNotification, parsePage, parsePendingLeaves, validateLeaveDecision, validateNotificationRead,
} from './communication-data.js'

export async function readTeacherLeaves(signal) {
  const { data } = await apiClient.get('/teacher/leaves', { signal })
  return parsePendingLeaves(data)
}

export async function readLeaveStudentIdentities(leaves, signal) {
  if (!leaves?.length) return new Map()
  const studentsBySection = Map.groupBy(leaves, (leave) => leave.sectionId)
  const sections = await readClassTeacherSections(signal)
  signal.throwIfAborted()
  const identities = await Promise.all(sections.filter((section) => studentsBySection.has(section._id)).map(async (section) => {
    const studentIds = new Set(studentsBySection.get(section._id).map((leave) => leave.studentId))
    try {
      const { data } = await apiClient.get('/teacher/classes/' + section.classId._id + '/students', {
        params: { sectionId: section._id, mode: 'daily' }, signal,
      })
      if (!Array.isArray(data) || data.some((row) => row?.sessionId !== section.sessionId || row.archived !== false)) {
        throw new ApiError('INVALID_RESPONSE')
      }
      return parseRoster(data, section._id).filter((student) => studentIds.has(student._id))
        .map((student) => [section._id + '/' + student._id, student])
    } catch (error) {
      // This optional read cannot change the decision or authorize a different section.
      signal.throwIfAborted()
      if (error?.code === 'STALE_SESSION') throw error
      return []
    }
  }))
  return new Map(identities.flat())
}

export async function decideTeacherLeave(leave, decision) {
  const { data } = await apiClient.patch('/teacher/leaves/' + leave._id, decision)
  return validateLeaveDecision(data, leave, decision)
}

export async function readNotifications(actorId, page, signal) {
  return parsePage(await apiClient.get('/notifications', { params: { page, limit: 25 }, signal }),
    page, (row) => parseNotification(row, actorId))
}

export async function markNotificationRead(id, actorId) {
  const { data } = await apiClient.patch('/notifications/' + id + '/read', {})
  return validateNotificationRead(data, id, actorId)
}
