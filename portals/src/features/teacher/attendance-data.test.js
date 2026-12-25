import assert from 'node:assert/strict'
import test from 'node:test'
import { academicOptions, changeAcademicSelection, dailyOptions, parseClassTeacherSections, parsePublicClasses } from './academic-data.js'
import { buildAttendancePayload, correctionPayload, isCalendarDate, matchesAttendanceScope, occupiedAttendanceSlots, parseAttendance, parseRoster, reconcileAttendanceBatch, recordedStudents, sameAttendanceEntries, sameAttendanceScope, todayIST, validAttendanceScope, validateCorrectedAttendance, validateCreatedAttendance } from './attendance-data.js'
import { parseAllocations } from './dashboard-data.js'
import { workflowFixtures as f } from './tests/response-fixtures.js'

const selected = { classId: f.classId, sectionId: f.cedar._id, subjectId: f.science._id, date: '2026-08-10', period: 1 }
const today = '2026-08-11'
const roster = parseRoster(f.roster(selected.sectionId), selected.sectionId)
const record = f.attendance(selected, roster[0]._id, 'present')
const entry = { studentId: roster[1]._id, status: 'late' }
const throws = (fn, code = 'INVALID_RESPONSE') => assert.throws(fn, { code })

test('derives only valid allocation combinations and deduplicates section and subject options', () => {
  const allocations = parseAllocations([...f.allocations, { ...f.allocations[0], _id: f.sessionId, subjectId: f.history }])
  const names = parsePublicClasses([...f.classNames, { _id: f.sessionId, name: 'Unallocated class' }])
  const options = academicOptions(allocations, selected, names)
  assert.deepEqual(options.classes.map(({ value }) => value), [f.classId, f.otherClassId])
  assert.deepEqual(options.sections.map(({ value }) => value), [f.cedar._id, f.maple._id])
  assert.deepEqual(options.subjects.map(({ value }) => value), [f.science._id, f.mathematics._id])
  assert.equal(options.authorized, true)
  assert.equal(academicOptions(allocations, { ...selected, subjectId: f.history._id }).authorized, false)
  assert.equal(academicOptions(allocations, { ...selected, sectionId: f.maple._id, subjectId: f.mathematics._id }).authorized, false)
  assert.equal(academicOptions(allocations, selected).authorized, true)
  assert.equal(academicOptions(parseAllocations([{ ...f.allocations[0], sectionId: null }]), selected).classes.length, 0)
  throws(() => parsePublicClasses([{ _id: 'invalid', name: 'Invalid' }]))
})

test('clears incompatible dependent selections', () => {
  assert.deepEqual(changeAcademicSelection(selected, 'classId', f.otherClassId), { ...selected, classId: f.otherClassId, sectionId: '', subjectId: '' })
  assert.deepEqual(changeAcademicSelection(selected, 'sectionId', f.maple._id), { ...selected, sectionId: f.maple._id, subjectId: '' })
  assert.deepEqual(changeAcademicSelection(selected, 'date', today), { ...selected, date: today })
})

test('parses populated roster by student ID and rejects invalid, duplicate or unrelated enrollment', () => {
  const data = f.roster(selected.sectionId)
  assert.deepEqual(roster.map(({ _id }) => _id), data.map(({ studentId }) => studentId._id))
  assert.equal(roster[0].code, f.students[0].code)
  assert.deepEqual(parseRoster([], selected.sectionId), [])
  const [first, second] = data
  for (const invalid of [null, [null], [{ ...first, studentId: first.studentId._id }], [{ ...first, studentId: { ...first.studentId, name: '' } }],
    [{ ...first, sectionId: f.maple._id }], [first, { ...second, studentId: first.studentId }], [first, first], [{ ...first, archived: true }]]) {
    throws(() => parseRoster(invalid, selected.sectionId))
  }
  const { code: omitted, ...withoutCode } = first.studentId
  assert.equal(omitted, f.students[0].code)
  assert.equal(parseRoster([{ ...first, studentId: withoutCode }], selected.sectionId)[0].code, undefined)
})

test('validates calendar dates, IST midnight and subject periods', () => {
  assert.equal(todayIST(Date.parse('2026-08-10T18:29:59Z')), '2026-08-10')
  assert.equal(todayIST(Date.parse('2026-08-10T18:30:00Z')), '2026-08-11')
  assert.equal(isCalendarDate('2024-02-29'), true)
  for (const date of ['2026-02-29', '2026-02-30', '2026-8-1', '2026-13-01', '', null]) assert.equal(isCalendarDate(date), false)
  assert.equal(validAttendanceScope(selected, today), true)
  for (const patch of [{ period: 0 }, { period: 9 }, { period: 1.5 }, { subjectId: '' }, { classId: 'invalid' }, { date: '2026-08-12' }]) {
    assert.equal(validAttendanceScope({ ...selected, ...patch }, today), false)
  }
})

test('parses daily and subject records and reconciles only the selected visible roster and exact slot', () => {
  const other = f.attendance({ ...selected, date: today }, roster[0]._id, 'absent', 61)
  const outsider = f.attendance(selected, f.students[2]._id, 'present', 62)
  const daily = f.attendance({ ...selected, period: 0, subjectId: undefined }, roster[0]._id, 'late', 63)
  const records = parseAttendance([record, other, outsider, daily])
  assert.deepEqual([...recordedStudents(records, roster, selected).keys()], [roster[0]._id])
  assert.equal(matchesAttendanceScope(other, selected), false)
  assert.equal(matchesAttendanceScope({ ...record, subjectId: f.mathematics._id }, selected), false)
  assert.equal(matchesAttendanceScope({ ...record, sectionId: f.maple._id }, selected), false)
  for (const malformed of [[record, { ...record, _id: other._id }], [{ ...record, period: 0 }], [{ ...record, status: 'unknown' }], [{ ...record, studentId: 'x' }], {}]) {
    throws(() => parseAttendance(malformed))
  }
})

test('builds exact subject payload and rejects duplicates, recorded students and invalid entries', () => {
  const recorded = recordedStudents([record], roster, selected)
  const payload = buildAttendancePayload(selected, roster, recorded, [entry], today)
  assert.deepEqual(payload, { sectionId: selected.sectionId, subjectId: selected.subjectId, date: selected.date, period: 1, entries: [entry] })
  for (const entries of [[], [entry, entry], [{ ...entry, status: 'unknown' }], [{ ...entry, studentId: roster[0]._id }], [{ ...entry, studentId: f.students[2]._id }], [{ ...entry, studentId: 'invalid' }]]) {
    throws(() => buildAttendancePayload(selected, roster, recorded, entries, today), 'INVALID')
  }
  throws(() => buildAttendancePayload({ ...selected, period: 0 }, roster, recorded, [entry], today), 'INVALID')
})

test('daily discovery uses class-teacher sections and submits period zero without a subject', () => {
  const section = { ...f.cedar, classId: f.classNames[0], sessionId: f.sessionId }
  const sections = parseClassTeacherSections([section])
  const scope = { ...selected, subjectId: undefined, period: 0 }
  assert.ok(dailyOptions(sections, scope).authorized)
  assert.equal(dailyOptions(sections, { ...scope, classId: f.otherClassId }).authorized, false)
  assert.deepEqual(parseClassTeacherSections([]), [])
  throws(() => parseClassTeacherSections([section, section]))
  throws(() => parseClassTeacherSections([{ ...section, classId: f.classId }]))
  assert.deepEqual(buildAttendancePayload(scope, roster, new Map(), [entry], today), {
    sectionId: scope.sectionId, date: scope.date, period: 0, entries: [entry],
  })
})

test('correction requires a valid revision and verifies identity, status and advancement', () => {
  const previous = { ...record, revision: 0 }
  const payload = correctionPayload(previous, 'late', ' Arrived later ')
  assert.deepEqual(payload, { expectedRevision: 0, status: 'late', reason: 'Arrived later' })
  throws(() => correctionPayload(record, 'late', 'Review'), 'INVALID')
  throws(() => correctionPayload(previous, 'late', ' '), 'INVALID')
  throws(() => correctionPayload(previous, 'late', 'x'.repeat(181)), 'INVALID')
  throws(() => parseAttendance([{ ...record, revision: -1 }]))
  const updated = { ...previous, revision: 1, status: 'late' }
  assert.equal(validateCorrectedAttendance(updated, previous, payload).revision, 1)
  for (const invalid of [
    { ...updated, revision: 0 }, { ...updated, revision: 2 }, { ...updated, status: 'absent' },
    { ...updated, markedBy: f.otherTeacherId }, { ...updated, studentId: entry.studentId },
    { ...updated, date: today }, { ...updated, _id: f.sessionId },
  ]) throws(() => validateCorrectedAttendance(invalid, previous, payload))
})

test('enforces the batch limit independently of duplicate students', () => {
  const members = Array.from({ length: 101 }, (_, index) => ({ _id: (1000 + index).toString(16).padStart(24, '0') }))
  const entries = members.map(({ _id }) => ({ studentId: _id, status: 'leave' }))
  assert.equal(buildAttendancePayload(selected, members, new Map(), entries.slice(0, 100), today).entries.length, 100)
  throws(() => buildAttendancePayload(selected, members, new Map(), entries, today), 'INVALID')
})

test('validates the created response against all submitted students, statuses and slot', () => {
  const payload = buildAttendancePayload(selected, roster, new Map(), [entry], today)
  const saved = f.attendance(selected, entry.studentId, entry.status, 64)
  assert.equal(validateCreatedAttendance([saved], payload)[0]._id, saved._id)
  for (const rows of [[], [{ ...saved, period: 2 }], [{ ...saved, status: 'present' }], [{ ...saved, studentId: roster[0]._id }]]) {
    throws(() => validateCreatedAttendance(rows, payload))
  }
})

const originalBatch = {
  actorId: f.teacherId,
  scope: selected,
  entries: [{ studentId: roster[0]._id, status: 'present' }, entry],
  confirmed: [],
}

test('empty and partial reconciliation remain inconclusive and only missing entries are retry candidates', () => {
  const empty = reconcileAttendanceBatch(originalBatch, [])
  assert.equal(empty.kind, 'inconclusive')
  assert.deepEqual(empty.retryEntries, originalBatch.entries)
  const partial = reconcileAttendanceBatch(originalBatch, [record])
  assert.equal(partial.kind, 'inconclusive')
  assert.deepEqual(partial.matching, [record])
  assert.deepEqual(partial.missing, [entry])
  assert.deepEqual(partial.retryEntries, [entry])
  assert.deepEqual(reconcileAttendanceBatch({ ...originalBatch, confirmed: [record] }, []).retryEntries, [entry])
})

test('complete matching requires exact status, actor, slot and any previously confirmed record ID', () => {
  const second = f.attendance(selected, entry.studentId, entry.status, 65)
  const matching = reconcileAttendanceBatch(originalBatch, [second, record])
  assert.equal(matching.kind, 'matching')
  assert.equal(matching.matching.length, 2)
  assert.deepEqual(matching.missing, [])
  for (const mismatch of [
    { ...record, markedBy: f.otherTeacherId }, { ...record, status: 'absent' },
    { ...record, sectionId: f.maple._id }, { ...record, subjectId: f.mathematics._id },
  ]) {
    const result = reconcileAttendanceBatch(originalBatch, [mismatch])
    assert.equal(result.kind, 'conflicting')
    assert.deepEqual(result.conflicting, [originalBatch.entries[0]])
    assert.deepEqual(result.retryEntries, [entry])
  }
  const wrongId = reconcileAttendanceBatch({ ...originalBatch, confirmed: [record] }, [{ ...record, _id: f.sessionId }, second])
  assert.equal(wrongId.kind, 'conflicting')
  assert.deepEqual(wrongId.missing, [])
  assert.deepEqual(wrongId.retryEntries, [])
  for (const changed of [{ ...record, date: today }, { ...record, period: 2 }]) {
    assert.equal(reconcileAttendanceBatch(originalBatch, [changed]).kind, 'inconclusive')
  }
})

test('retry identity requires the same complete scope and exact entries', () => {
  assert.equal(sameAttendanceScope(selected, { ...selected }), true)
  for (const patch of [{ classId: f.otherClassId }, { sectionId: f.maple._id }, { subjectId: f.mathematics._id }, { date: today }, { period: 2 }]) {
    assert.equal(sameAttendanceScope(selected, { ...selected, ...patch }), false)
  }
  assert.equal(sameAttendanceEntries(originalBatch.entries, [...originalBatch.entries].reverse()), true)
  assert.equal(sameAttendanceEntries(originalBatch.entries, [entry]), false)
  assert.equal(sameAttendanceEntries(originalBatch.entries, [entry, entry]), false)
  assert.equal(sameAttendanceEntries(originalBatch.entries, [originalBatch.entries[0], { ...entry, status: 'leave' }]), false)
})

test('visible global slot conflicts are excluded from a new payload without exposing unrelated records', () => {
  const differentSubject = f.attendance({ ...selected, subjectId: f.mathematics._id }, entry.studentId, 'present', 66)
  const occupied = occupiedAttendanceSlots([differentSubject, f.attendance(selected, f.students[2]._id, 'present', 67)], roster, selected)
  assert.deepEqual([...occupied.keys()], [entry.studentId])
  assert.equal(recordedStudents([differentSubject], roster, selected).size, 0)
  throws(() => buildAttendancePayload(selected, roster, occupied, [entry], today), 'INVALID')
})
