import { ApiError } from '../../shared/api/errors.js'
import { isId, isRecord } from './dashboard-data.js'
import { validAllocationPairs } from './academic-data.js'

export const timetableDays = Array.from({ length: 6 }, (_, index) => ({ day: index + 1, label: `Day ${index + 1}` }))

export function parseTimetable(data) {
  if (!Array.isArray(data)) throw new ApiError('INVALID_RESPONSE')
  const ids = new Set()
  return data.map((row) => {
    if (!isRecord(row)) throw new ApiError('INVALID_RESPONSE')
    const { _id, sessionId, teacherId, sectionId, subjectId, day, period, room } = row
    if (![_id, sessionId, teacherId, sectionId, subjectId].every(isId) || ids.has(_id) ||
        !Number.isInteger(day) || day < 1 || day > 6 || !Number.isInteger(period) || period < 1 || period > 8 ||
        typeof room !== 'string' || !room.trim() || room.length > 180 || row.archived === true) throw new ApiError('INVALID_RESPONSE')
    ids.add(_id)
    return { _id, sessionId, teacherId, sectionId, subjectId, day, period, room }
  })
}

export function groupTimetable(rows, allocations = [], classNames) {
  const pairs = new Map(validAllocationPairs(allocations).map(({ sectionId, subjectId }) =>
    [`${sectionId._id}/${subjectId._id}`, { sectionId, subjectId }],
  ))
  return timetableDays.map(({ day, label }) => ({
    day, label,
    entries: rows.filter((row) => row.day === day).sort((a, b) => a.period - b.period || a._id.localeCompare(b._id)).map((row) => {
      const pair = pairs.get(`${row.sectionId}/${row.subjectId}`)
      const classId = pair?.sectionId.classId
      return {
        ...row,
        className: classId ? classNames?.get(classId) ?? `Class ID: ${classId}` : 'Class unavailable',
        sectionName: pair?.sectionId.name ?? `Section ID: ${row.sectionId}`,
        subjectName: pair?.subjectId.name ?? `Subject ID: ${row.subjectId}`,
      }
    }),
  }))
}
