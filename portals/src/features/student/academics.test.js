import test from 'node:test'
import assert from 'node:assert/strict'
import { attendanceSummary, parseAcademicSessions, parseAttendance, parseExams, parseLeaveHistory, parseResources, parseResults, parseTeachers, parseTimetable } from './academicContract.js'
import { validateStudentDashboard } from './dashboardContract.js'

const id = (number) => number.toString(16).padStart(24, '0')
const invalid = { code: 'INVALID_RESPONSE' }

test('leave history validates dates, status, identity and pagination and projects only public fields', () => {
  const leave = { _id: id(4), fromDate: '2028-02-29', toDate: '2028-03-01', reason: 'Reason', status: 'pending' }
  const pagination = { page: 1, limit: 25, total: 1, totalPages: 1 }
  const response = { data: [{ ...leave, note: 'Private note', parentId: id(5) }], pagination }
  assert.deepEqual(parseLeaveHistory(response, 1, 25), { rows: [leave], pagination })
  for (const changes of [{ fromDate: '2027-02-29' }, { toDate: '2028-02-28' }, { reason: ' ' },
    { status: 'internal' }, { _id: 4 }, { archived: true }]) {
    assert.throws(() => parseLeaveHistory({ ...response, data: [{ ...leave, ...changes }] }, 1, 25), invalid)
  }
  assert.throws(() => parseLeaveHistory({ ...response, data: [leave, leave] }, 1, 25), invalid)
  assert.throws(() => parseLeaveHistory(response, 2, 25), invalid)
  assert.throws(() => parseLeaveHistory({ ...response, pagination: { ...pagination, totalPages: 2 } }, 1, 25), invalid)
})

test('session discovery validates session metadata, current identity and page counts', () => {
  const session = { _id: id(1), name: '2027–28', startDate: '2027-04-01', endDate: '2028-03-31', isCurrent: false }
  const pagination = { page: 2, limit: 1, total: 2, totalPages: 2 }
  const data = { currentSessionId: id(2), sessions: [session], pagination }
  assert.deepEqual(parseAcademicSessions(data, 2, 1), data)
  assert.deepEqual(parseAcademicSessions({ ...data, currentSessionId: null }, 2, 1).sessions, [session])
  for (const changes of [{ name: ' ' }, { startDate: '2027-02-29' }, { endDate: session.startDate },
    { isCurrent: true }, { isCurrent: undefined }, { _id: 123 }, { archived: true }]) {
    assert.throws(() => parseAcademicSessions({ ...data, sessions: [{ ...session, ...changes }] }, 2, 1), invalid)
  }
  assert.throws(() => parseAcademicSessions({ ...data, currentSessionId: 'bad' }, 2, 1), invalid)
  assert.throws(() => parseAcademicSessions({ ...data, pagination: { ...pagination, totalPages: 3 } }, 2, 1), invalid)
  assert.throws(() => parseAcademicSessions({ ...data, sessions: [] }, 2, 1), invalid)
  assert.throws(() => parseAcademicSessions({ ...data, sessions: [session, session] }, 2, 1), invalid)
  const empty = { currentSessionId: null, sessions: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 0 } }
  assert.deepEqual(parseAcademicSessions(empty, 1, 25), empty)
  assert.throws(() => parseAcademicSessions({ ...empty, currentSessionId: id(1) }, 1, 25), invalid)
})

test('resources reject malformed metadata and expose only credential-free HTTPS links', () => {
  const row = { _id: id(1), sectionId: id(2), teacherId: id(3), subjectId: id(4), title: 'Notes', description: 'Read chapter 1' }
  assert.equal(parseResources([{ ...row, url: 'https://example.test/notes' }])[0].link, 'https://example.test/notes')
  for (const url of ['javascript:alert(1)', 'http://example.test', 'https://name:secret@example.test', undefined]) {
    assert.equal(parseResources([{ ...row, url }])[0].link, null)
  }
  assert.deepEqual(parseResources([]), [])
  assert.throws(() => parseResources([{ ...row, subjectId: 'bad' }]), invalid)
  assert.throws(() => parseResources([row, row]), invalid)
})

test('teacher directory groups authorized subject allocations and rejects malformed or mixed-section records', () => {
  const teacherId = { _id: id(4), name: 'Teacher One' }
  const row = { _id: id(1), sectionId: id(6), teacherId, subjectId: { _id: id(7), name: 'Science' } }
  assert.deepEqual(parseTeachers([row, { ...row, _id: id(2), subjectId: { _id: id(8), name: 'Maths' } },
    { ...row, _id: id(3), teacherId: null },
  ]), [{ id: teacherId._id, name: teacherId.name, subjects: ['Maths', 'Science'] }])
  assert.deepEqual(parseTeachers([]), [])
  assert.throws(() => parseTeachers([row, { ...row, _id: id(2), sectionId: id(9) }]), invalid)
  assert.throws(() => parseTeachers([{ ...row, teacherId: { _id: id(4) } }]), invalid)
})
const attendance = (number, status, period = 0) => ({
  _id: id(number), studentId: id(20), date: `2028-02-${10 + number}`, status, period,
})
const timetable = (number, day, period) => ({
  _id: id(number), day, period, room: 'R1', subjectId: { _id: id(4), name: 'Science' }, teacherId: null,
})
const exam = { _id: id(5), name: 'Midterm', date: '2028-02-29', maxMarks: 20, subjectId: null, published: false }
const zero = { name: 'Midterm', subject: 'Science', date: '2028-02-29',
  maxMarks: 20, marksObtained: 0, percentage: 0, grade: 'F', isAbsent: false }
const dashboard = (latestResult) => ({
  name: 'Student', section: 'A', rollNo: '01', attendancePercent: null, assignments: 0, latestResult,
})

test('attendance uses only daily records, counts late as attended and rounds like the API', () => {
  const records = [attendance(1, 'present'), attendance(2, 'late'), attendance(3, 'leave'), attendance(4, 'absent', 1)]
  const actual = parseAttendance({ days: 3, percentage: 66.67, records }, id(20))
  assert.deepEqual(actual.summary, { days: 3, attended: 2, percentage: 66.67 })
  assert.deepEqual(attendanceSummary(actual.records.slice(0, 1)), { days: 0, attended: 0, percentage: null })
  assert.deepEqual(parseAttendance({ days: 0, percentage: null, records: [] }, id(20)).records, [])
  assert.equal(attendanceSummary([attendance(1, 'absent')]).percentage, 0)
})

test('attendance rejects a different student, duplicate records and inconsistent totals', () => {
  const row = attendance(1, 'present')
  for (const response of [
    { days: 1, percentage: 100, records: [{ ...row, studentId: id(21) }] },
    { days: 2, percentage: 100, records: [row, row] },
    { days: 1, percentage: 0, records: [row] },
    { days: 1, percentage: 100, records: [{ ...row, date: '2027-02-29' }] },
  ]) assert.throws(() => parseAttendance(response, id(20)), invalid)
})

test('timetable sorts day and period and handles empty and unresolved references', () => {
  const rows = [timetable(1, 2, 1), timetable(2, 1, 5), timetable(3, 1, 2)]
  const actual = parseTimetable(rows)
  assert.deepEqual(actual.map(({ day, period }) => [day, period]), [[1, 2], [1, 5], [2, 1]])
  assert.equal(actual[0].subject, 'Science')
  assert.equal(actual[0].teacher, null)
  assert.deepEqual(parseTimetable([]), [])
  assert.throws(() => parseTimetable([timetable(1, 7, 1)]), invalid)
})

test('exam metadata preserves publication state and never projects marks or publication internals', () => {
  const [draft, published] = parseExams([
    { ...exam, marksObtained: 15, publishedBy: id(9) },
    { ...exam, _id: id(6), published: true },
  ])
  assert.equal(draft.published, false)
  assert.equal(published.published, true)
  assert.equal(Object.hasOwn(draft, 'marksObtained'), false)
  assert.equal(Object.hasOwn(draft, 'publishedBy'), false)
  assert.throws(() => parseExams([{ ...exam, published: 'false' }]), invalid)
})

test('published results distinguish absent from earned zero and reject missing or unpublished data', () => {
  const results = parseResults([zero, { ...zero, isAbsent: true }])
  assert.equal(results[0].marksObtained, 0)
  assert.equal(results[0].isAbsent, false)
  assert.equal(results[1].isAbsent, true)
  assert.equal(validateStudentDashboard(dashboard(zero)).latestResult.isAbsent, false)
  assert.equal(validateStudentDashboard(dashboard({ ...zero, isAbsent: true })).latestResult.isAbsent, true)
  for (const change of [{ marksObtained: undefined }, { isAbsent: true, marksObtained: 1 },
    { marksObtained: 21 }, { published: false }])
    assert.throws(() => parseResults([{ ...zero, ...change }]), invalid)
})

test('Results and Dashboard reject marks, percentages and grades that disagree', () => {
  for (const latestResult of [
    { ...zero, marksObtained: 10, percentage: 100, grade: 'A+' },
    { ...zero, marksObtained: 10, percentage: 50, grade: 'A+' },
    { ...zero, isAbsent: true, percentage: 1 },
    { ...zero, isAbsent: true, grade: 'C' },
    { ...zero, grade: 'C' },
  ]) {
    assert.throws(() => parseResults([latestResult]), invalid)
    assert.throws(() => validateStudentDashboard(dashboard(latestResult)), invalid)
  }
})

test('both views validate grades on either side of every rounded grade cutoff', () => {
  for (const [cutoff, lowerGrade, upperGrade] of [[40, 'F', 'C'], [60, 'C', 'B'], [80, 'B', 'A'], [90, 'A', 'A+']]) {
    const below = { ...zero, maxMarks: 100_000, marksObtained: cutoff * 1000 - 6,
      percentage: cutoff - 0.01, grade: lowerGrade }
    const roundedUp = { ...below, marksObtained: cutoff * 1000 - 4, percentage: cutoff, grade: upperGrade }
    for (const latestResult of [below, roundedUp]) {
      assert.deepEqual(parseResults([latestResult]), [latestResult])
      assert.equal(validateStudentDashboard(dashboard(latestResult)).latestResult, latestResult)
    }
    const unroundedGrade = { ...roundedUp, grade: lowerGrade }
    assert.throws(() => parseResults([unroundedGrade]), invalid)
    assert.throws(() => validateStudentDashboard(dashboard(unroundedGrade)), invalid)
  }
})
