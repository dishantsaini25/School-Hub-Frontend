import { ApiError } from '../../shared/api/errors.js'
import { isId, isRecord } from './dashboard-data.js'

export const attendanceStatuses = ['present', 'absent', 'late', 'leave']
export const periodOptions = Array.from({ length: 8 }, (_, index) => ({ value: String(index + 1), label: `Period ${index + 1}` }))

export const todayIST = (now = Date.now()) => new Date(now + 330 * 60 * 1000).toISOString().slice(0, 10)

export function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function validAttendanceScope(scope, today = todayIST()) {
  return [scope.classId, scope.sectionId].every(isId) &&
    isCalendarDate(scope.date) && scope.date <= today &&
    Number.isInteger(scope.period) && scope.period >= 0 && scope.period <= 8 &&
    (scope.period === 0 ? scope.subjectId === undefined : isId(scope.subjectId))
}

const invalidResponse = () => { throw new ApiError('INVALID_RESPONSE') }

export function parseRoster(data, sectionId) {
  if (!Array.isArray(data) || !isId(sectionId)) invalidResponse()
  const studentIds = new Set()
  const enrollmentIds = new Set()
  let sessionId
  return data.map((row) => {
    if (!isRecord(row)) invalidResponse()
    const { _id, studentId, rollNo } = row
    if (!isId(_id) || enrollmentIds.has(_id) || row.sectionId !== sectionId || !isId(row.sessionId) ||
        (sessionId && sessionId !== row.sessionId) || typeof rollNo !== 'string' || !rollNo.trim() ||
        row.archived === true || !isRecord(studentId) || !isId(studentId._id) || studentIds.has(studentId._id) ||
        typeof studentId.name !== 'string' || !studentId.name.trim() ||
        (studentId.code !== undefined && typeof studentId.code !== 'string')) invalidResponse()
    sessionId = row.sessionId
    enrollmentIds.add(_id)
    studentIds.add(studentId._id)
    return { _id: studentId._id, name: studentId.name, code: studentId.code, rollNo }
  })
}

export function parseAttendance(data) {
  if (!Array.isArray(data)) invalidResponse()
  const ids = new Set()
  const slots = new Set()
  return data.map((row) => {
    if (!isRecord(row)) invalidResponse()
    const { _id, studentId, sectionId, subjectId, date, period, status, markedBy, revision } = row
    const slot = `${studentId}/${date}/${period}`
    if (![_id, studentId, sectionId, markedBy].every(isId) || ids.has(_id) || slots.has(slot) ||
        !isCalendarDate(date) || !Number.isInteger(period) || period < 0 || period > 8 ||
        (period === 0 ? subjectId !== undefined : !isId(subjectId)) ||
        !attendanceStatuses.includes(status) || row.archived === true ||
        (revision !== undefined && !isAttendanceRevision(revision))) invalidResponse()
    ids.add(_id)
    slots.add(slot)
    return { _id, studentId, sectionId, subjectId, date, period, status, markedBy, revision }
  })
}

export const isAttendanceRevision = (value) => Number.isSafeInteger(value) && value >= 0

export function correctionPayload(record, status, reason) {
  const text = reason.trim()
  if (!isAttendanceRevision(record.revision) || !attendanceStatuses.includes(status) || !text || text.length > 180) {
    throw new ApiError('INVALID')
  }
  return { status, reason: text, expectedRevision: record.revision }
}

export function validateCorrectedAttendance(data, record, payload) {
  const [updated] = parseAttendance([data])
  if (updated._id !== record._id || updated.studentId !== record.studentId || updated.markedBy !== record.markedBy ||
      !matchesAttendanceScope(updated, record) || updated.status !== payload.status ||
      updated.revision !== payload.expectedRevision + 1) invalidResponse()
  return updated
}

export function matchesAttendanceScope(record, scope) {
  return record.date === scope.date && record.sectionId === scope.sectionId &&
    record.subjectId === scope.subjectId && record.period === scope.period
}

export function recordedStudents(records, roster, scope) {
  const eligible = new Set(roster.map(({ _id }) => _id))
  return new Map(records.filter((record) => eligible.has(record.studentId) && matchesAttendanceScope(record, scope))
    .map((record) => [record.studentId, record]))
}

// The database's unique slot is student + date + period, even across subjects.
export function occupiedAttendanceSlots(records, roster, scope) {
  const eligible = new Set(roster.map(({ _id }) => _id))
  return new Map(records.filter((row) => eligible.has(row.studentId) && row.date === scope.date && row.period === scope.period)
    .map((row) => [row.studentId, row]))
}

export function sameAttendanceScope(a, b) {
  return a.classId === b.classId && matchesAttendanceScope(a, b)
}

export function sameAttendanceEntries(a, b) {
  const expected = new Map(a.map(({ studentId, status }) => [studentId, status]))
  return expected.size === a.length && b.length === a.length && new Set(b.map(({ studentId }) => studentId)).size === b.length &&
    b.every(({ studentId, status }) => expected.get(studentId) === status)
}

export function reconcileAttendanceBatch(batch, records) {
  const known = new Map(batch.confirmed.map(({ studentId, _id }) => [studentId, _id]))
  const slots = new Map(records.filter((row) => row.date === batch.scope.date && row.period === batch.scope.period)
    .map((row) => [row.studentId, row]))
  const matching = []
  const conflicting = []
  const missing = []
  for (const entry of batch.entries) {
    const row = slots.get(entry.studentId)
    if (!row) missing.push(entry)
    else if (row.markedBy !== batch.actorId || !matchesAttendanceScope(row, batch.scope) || row.status !== entry.status ||
        (known.has(entry.studentId) && known.get(entry.studentId) !== row._id)) conflicting.push(entry)
    else matching.push(row)
  }
  return {
    kind: conflicting.length ? 'conflicting' : missing.length ? 'inconclusive' : 'matching',
    matching, conflicting, missing,
    retryEntries: missing.filter(({ studentId }) => !known.has(studentId)),
  }
}

export function buildAttendancePayload(scope, roster, recorded, entries, today = todayIST()) {
  const eligible = new Set(roster.map(({ _id }) => _id))
  const seen = new Set()
  if (!validAttendanceScope(scope, today) || !Array.isArray(entries) || !entries.length || entries.length > 100) {
    throw new ApiError('INVALID')
  }
  for (const entry of entries) {
    if (!isRecord(entry) || !isId(entry.studentId) || !eligible.has(entry.studentId) || recorded.has(entry.studentId) ||
        seen.has(entry.studentId) || !attendanceStatuses.includes(entry.status)) throw new ApiError('INVALID')
    seen.add(entry.studentId)
  }
  const { sectionId, subjectId, date, period } = scope
  return { sectionId, ...(period === 0 ? {} : { subjectId }), date, period,
    entries: entries.map(({ studentId, status }) => ({ studentId, status })) }
}

export function validateCreatedAttendance(data, payload) {
  const rows = parseAttendance(data)
  const expected = new Map(payload.entries.map(({ studentId, status }) => [studentId, status]))
  if (rows.length !== expected.size || rows.some((row) => !matchesAttendanceScope(row, payload) || expected.get(row.studentId) !== row.status)) {
    invalidResponse()
  }
  return rows
}
