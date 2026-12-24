import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPortalStore } from '../../../app/store.js'
import { authChanged } from '../../auth/authSlice.js'
import { childSelected, selectParentSession } from '../childSlice.js'
import { parseChildDashboard } from '../hooks/useChildDashboard.js'
import { parseLinkedChildren } from '../hooks/useLinkedChildren.js'
import { parseAttendance, parseResults, parseTimetable } from '../academicData.js'
import { getChildAttendance, getChildResults, getChildTimetable } from '../api.js'
import { attendancePage } from '../attendanceView.js'
import { findLinkedChild } from '../hooks/useLinkedChildRead.js'
import { matchesParentRead } from '../hooks/useParentRead.js'

const childA = '200000000000000000000001'
const childB = '200000000000000000000002'
const parent = { id: '100000000000000000000001', name: 'Synthetic Parent', role: 'parent' }
const otherParent = { ...parent, id: '100000000000000000000002' }

const link = {
  _id: '300000000000000000000001',
  studentId: { _id: childA, name: 'Synthetic Child' },
  relation: 'guardian',
}

const result = {
  name: 'Synthetic Exam',
  subject: 'Science',
  date: '2028-02-29',
  marksObtained: 40,
  maxMarks: 50,
  isAbsent: false,
  percentage: 80,
  grade: 'A',
}

const dashboard = {
  name: 'Synthetic Child',
  section: 'A',
  rollNo: '001',
  attendancePercent: 75,
  latestResult: result,
  assignments: 2,
  duePaise: 500000,
}

const invalidResponse = { name: 'Error', code: 'INVALID_RESPONSE' }

function publishAuth(store, user, reset) {
  store.dispatch(authChanged({
    status: user ? 'authenticated' : 'unauthenticated',
    user,
    error: null,
    reset,
  }))
}

function authenticatedStore() {
  const store = createPortalStore()
  publishAuth(store, parent, true)
  return store
}

test('linked children use the populated student ID and project permitted fields', () => {
  assert.deepEqual(parseLinkedChildren([{
    ...link,
    studentId: { ...link.studentId, extra: 'synthetic ignored field' },
  }]), [{ id: childA, name: 'Synthetic Child', relation: 'guardian' }])
})

test('an empty linked-child list is valid', () => {
  assert.deepEqual(parseLinkedChildren([]), [])
})

test('linked-child parser rejects invalid IDs and missing populated students', () => {
  for (const studentId of [
    null,
    { name: 'Missing ID' },
    { _id: 'invalid', name: 'Invalid ID' },
    { _id: childA, name: ' ' },
  ]) {
    assert.throws(() => parseLinkedChildren([{ ...link, studentId }]), invalidResponse)
  }
})

test('linked-child parser rejects duplicate student IDs', () => {
  assert.throws(() => parseLinkedChildren([link, { ...link, _id: childB }]), invalidResponse)
})

test('linked-child parser rejects missing relationships', () => {
  const { relation, ...missingRelation } = link
  assert.equal(relation, 'guardian')
  assert.throws(() => parseLinkedChildren([missingRelation]), invalidResponse)
})

test('linked-child parser rejects empty, whitespace-only and non-string relationships', () => {
  for (const relation of ['', ' \t ', null, 123]) {
    assert.throws(() => parseLinkedChildren([{ ...link, relation }]), invalidResponse)
  }
})

test('a valid dashboard preserves the backend response values', () => {
  assert.deepEqual(parseChildDashboard(dashboard), dashboard)
})

test('null attendance and latest result are valid', () => {
  const data = { ...dashboard, attendancePercent: null, latestResult: null }
  assert.deepEqual(parseChildDashboard(data), data)
})

test('zero attendance, assignments and fees are preserved', () => {
  const data = { ...dashboard, attendancePercent: 0, assignments: 0, duePaise: 0 }
  assert.deepEqual(parseChildDashboard(data), data)
})

test('a valid absent-student result preserves zero marks and percentage', () => {
  const data = {
    ...dashboard,
    latestResult: { ...result, marksObtained: 0, isAbsent: true, percentage: 0, grade: 'F' },
  }
  assert.deepEqual(parseChildDashboard(data), data)
})

test('an empty latest result object is rejected', () => {
  assert.throws(() => parseChildDashboard({ ...dashboard, latestResult: {} }), invalidResponse)
})

test('every required result field must be present', () => {
  const required = ['name', 'date', 'marksObtained', 'maxMarks', 'isAbsent', 'percentage', 'grade']
  for (const field of required) {
    const incomplete = { ...result }
    delete incomplete[field]
    assert.throws(() => parseChildDashboard({ ...dashboard, latestResult: incomplete }),
      invalidResponse, `missing ${field}`)
  }
})

test('invalid result percentages are rejected', () => {
  for (const percentage of [-1, 101, NaN, Infinity, null, '80']) {
    assert.throws(() => parseChildDashboard({ ...dashboard, latestResult: { ...result, percentage } }),
      invalidResponse)
  }
})

test('invalid maximum marks are rejected', () => {
  for (const maxMarks of [0, -1, 1.5, NaN, Infinity, null, '50', 100000001]) {
    assert.throws(() => parseChildDashboard({ ...dashboard, latestResult: { ...result, maxMarks } }),
      invalidResponse)
  }
})

test('subject may be omitted but must be non-empty text when present', () => {
  const { subject, ...withoutSubject } = result
  assert.equal(subject, 'Science')
  assert.deepEqual(parseChildDashboard({ ...dashboard, latestResult: withoutSubject }).latestResult,
    withoutSubject)
  for (const value of ['', ' ', null, 123]) {
    assert.throws(() => parseChildDashboard({
      ...dashboard, latestResult: { ...result, subject: value },
    }), invalidResponse)
  }
})

test('invalid exam dates are rejected and valid leap-day dates are accepted', () => {
  for (const date of ['2027-02-29', '2028-02-30', '2028-04-31', '2028-13-01',
    '2028-2-29', '2028-02-29T00:00:00Z', ' ', null]) {
    assert.throws(() => parseChildDashboard({ ...dashboard, latestResult: { ...result, date } }),
      invalidResponse)
  }
  assert.equal(parseChildDashboard(dashboard).latestResult.date, '2028-02-29')
})

test('only backend grades A+, A, B, C and F are valid', () => {
  const grades = [[100, 'A+'], [80, 'A'], [65, 'B'], [45, 'C'], [20, 'F']]
  for (const [percentage, grade] of grades) {
    const latestResult = { ...result, percentage, grade, maxMarks: 100, marksObtained: percentage }
    assert.equal(parseChildDashboard({ ...dashboard, latestResult }).latestResult.grade, grade)
  }
  for (const grade of ['', 'D', 'A-', 'a', null]) {
    assert.throws(() => parseChildDashboard({ ...dashboard, latestResult: { ...result, grade } }),
      invalidResponse)
  }
})

test('invalid result names, marks and absence flags are rejected', () => {
  for (const fields of [{ name: ' ' }, { marksObtained: -1 }, { marksObtained: NaN },
    { marksObtained: Infinity }, { marksObtained: null }, { marksObtained: '40' },
    { isAbsent: null }, { isAbsent: 'false' }]) {
    assert.throws(() => parseChildDashboard({ ...dashboard, latestResult: { ...result, ...fields } }),
      invalidResponse)
  }
})

test('A to B to A selection uses distinct revisions', () => {
  const store = authenticatedStore()
  store.dispatch(childSelected(childA))
  const first = store.getState().child.selectionRevision
  store.dispatch(childSelected(childB))
  assert.equal(store.getState().child.selectionRevision, first + 1)
  store.dispatch(childSelected(childA))
  assert.equal(store.getState().child.selectedId, childA)
  assert.equal(store.getState().child.selectionRevision, first + 2)
})

test('a verified normal refresh auth action preserves session and selection', () => {
  const store = authenticatedStore()
  store.dispatch(childSelected(childA))
  const previous = store.getState().child
  publishAuth(store, { ...parent }, false)
  assert.equal(selectParentSession(store.getState()), previous.session)
  assert.equal(store.getState().child.selectedId, childA)
  assert.equal(store.getState().child.selectionRevision, previous.selectionRevision)
})

test('a same-account reset replaces session identity and clears selection', () => {
  const store = authenticatedStore()
  store.dispatch(childSelected(childA))
  const session = selectParentSession(store.getState())
  publishAuth(store, parent, true)
  assert.notEqual(selectParentSession(store.getState()), session)
  assert.equal(store.getState().child.selectedId, null)
  assert.equal(store.getState().child.selectionRevision, 0)
})

test('an account switch clears child selection and replaces session identity', () => {
  const store = authenticatedStore()
  store.dispatch(childSelected(childA))
  const session = selectParentSession(store.getState())
  publishAuth(store, otherParent, false)
  assert.notEqual(selectParentSession(store.getState()), session)
  assert.equal(selectParentSession(store.getState()).userId, otherParent.id)
  assert.equal(store.getState().child.selectedId, null)
})

test('logout invalidates the session and clears selection', () => {
  const store = authenticatedStore()
  store.dispatch(childSelected(childA))
  publishAuth(store, null, true)
  assert.equal(selectParentSession(store.getState()), null)
  assert.equal(store.getState().child.selectedId, null)
})

test('a non-parent session cannot retain parent selection or session identity', () => {
  const store = authenticatedStore()
  store.dispatch(childSelected(childA))
  publishAuth(store, { ...parent, role: 'teacher' }, false)
  assert.equal(selectParentSession(store.getState()), null)
  assert.equal(store.getState().child.selectedId, null)
})

const dayAttendance = {
  _id: '400000000000000000000001',
  studentId: childA,
  date: '2028-02-29',
  period: 0,
  status: 'late',
}
const slot = {
  _id: '500000000000000000000001',
  day: 2,
  period: 4,
  room: 'Room A',
  subjectId: { _id: '600000000000000000000001', name: 'Science' },
  teacherId: { _id: '700000000000000000000001', name: 'Synthetic Teacher' },
}

test('multiple linked children preserve the authorized populated IDs and relations', () => {
  const second = { ...link, studentId: { _id: childB, name: 'Second Child' }, relation: 'parent' }
  assert.deepEqual(parseLinkedChildren([link, second]), [
    { id: childA, name: 'Synthetic Child', relation: 'guardian' },
    { id: childB, name: 'Second Child', relation: 'parent' },
  ])
})

test('attendance preserves the supplied overall summary and validates available records', () => {
  const data = { days: 1, percentage: 100, records: [dayAttendance] }
  assert.deepEqual(parseAttendance(data, childA), {
    days: 1, percentage: 100,
    records: [{ _id: dayAttendance._id, date: dayAttendance.date, period: 0, status: 'late' }],
  })
})

test('attendance accepts empty and period-only records with a null daily percentage', () => {
  const empty = { days: 0, percentage: null, records: [] }
  assert.deepEqual(parseAttendance(empty, childA), empty)
  const periodRecord = { ...dayAttendance, period: 2 }
  const parsed = parseAttendance({ ...empty, records: [periodRecord] }, childA)
  assert.equal(parsed.percentage, null)
  assert.equal(parsed.records[0].period, 2)
})

test('attendance rejects malformed summaries, records and another child’s records', () => {
  const data = { days: 1, percentage: 0, records: [dayAttendance] }
  for (const payload of [
    { ...data, days: -1 }, { ...data, percentage: 101 }, { ...data, records: null },
    { ...data, records: [{ ...dayAttendance, date: '2028-02-30' }] },
    { ...data, records: [{ ...dayAttendance, period: 9 }] },
    { ...data, records: [{ ...dayAttendance, status: 'unknown' }] },
    { ...data, records: [{ ...dayAttendance, studentId: childB }] },
  ]) {
    assert.throws(() => parseAttendance(payload, childA), invalidResponse)
  }
})

test('attendance filters by inclusive dates and status before slicing the requested page', () => {
  const records = Array.from({ length: 14 }, (_, index) => ({
    date: `2028-02-${String(index + 1).padStart(2, '0')}`,
    status: index === 1 ? 'leave' : 'present',
  }))
  const data = attendancePage(records, { from: '2028-02-02', to: '2028-02-14', status: 'present', page: 2 })
  assert.deepEqual(data.pagination, { page: 2, limit: 10, total: 12, totalPages: 2 })
  assert.deepEqual(data.rows, records.slice(12))
  assert.equal(attendancePage(records, { from: '', to: '', status: 'leave', page: 1 }).rows[0], records[1])
})

test('attendance pagination clamps an obsolete page and handles an empty filter result', () => {
  const records = [{ date: '2028-02-01', status: 'present' }]
  assert.equal(attendancePage(records, { status: 'present', page: 9 }).pagination.page, 1)
  const empty = attendancePage(records, { from: '2028-02-03', to: '2028-02-01', page: 9 })
  assert.deepEqual(empty.rows, [])
  assert.equal(empty.pagination.totalPages, 0)
})

test('timetable accepts populated and null references and an empty schedule', () => {
  assert.deepEqual(parseTimetable([slot]), [{
    _id: slot._id, day: 2, period: 4, room: 'Room A', subject: 'Science', teacher: 'Synthetic Teacher',
  }])
  assert.deepEqual(parseTimetable([{ ...slot, subjectId: null, teacherId: null }]), [{
    _id: slot._id, day: 2, period: 4, room: 'Room A', subject: null, teacher: null,
  }])
  assert.deepEqual(parseTimetable([]), [])
})

test('timetable rejects invalid days, periods and populated reference shapes', () => {
  for (const fields of [{ day: 0 }, { day: 7 }, { period: 0 }, { period: 9 },
    { room: ' ' }, { teacherId: {} }, { subjectId: slot.subjectId._id }]) {
    assert.throws(() => parseTimetable([{ ...slot, ...fields }]), invalidResponse)
  }
  assert.throws(() => parseTimetable({}), invalidResponse)
})

test('published results distinguish absent and earned zero and accept omitted subjects', () => {
  const zero = { ...result, marksObtained: 0, percentage: 0, grade: 'F' }
  delete zero.subject
  const absent = { ...zero, isAbsent: true }
  assert.deepEqual(parseResults([absent, zero]), [absent, zero])
  assert.deepEqual(parseResults([]), [])
})

test('published result lists reject null elements and malformed result data', () => {
  for (const payload of [null, [null], [{}], [{ ...result, grade: 'D' }], [{ ...result, subject: null }]]) {
    assert.throws(() => parseResults(payload), invalidResponse)
  }
})

test('academic API helpers reject malformed and uppercase child IDs before reading', async () => {
  for (const load of [getChildAttendance, getChildTimetable, getChildResults]) {
    await assert.rejects(() => load('invalid'), { code: 'INVALID' })
    await assert.rejects(() => load('A'.repeat(24)), { code: 'INVALID' })
  }
})

test('the academic selection gate rejects unrelated children, inactive lists and previous sessions', () => {
  const session = { userId: parent.id }
  const authorized = { id: childA, name: 'Synthetic Child' }
  const linked = { session, status: 'success', children: [authorized] }
  assert.equal(findLinkedChild(linked, session, childA), authorized)
  assert.equal(findLinkedChild(linked, session, childB), null)
  assert.equal(findLinkedChild(linked, { ...session }, childA), null)
  assert.equal(findLinkedChild(linked, null, childA), null)
  assert.equal(findLinkedChild({ ...linked, status: 'loading' }, session, childA), null)
})

test('academic settled responses cannot match an obsolete child, revision, list, retry or loader', () => {
  const store = authenticatedStore()
  const authorization = [childA, childB]
  store.dispatch(childSelected(childA))
  const original = {
    session: selectParentSession(store.getState()),
    studentId: childA,
    authorization,
    revision: store.getState().child.selectionRevision,
    attempt: 0,
    load: getChildAttendance,
  }
  assert.equal(matchesParentRead(original, { ...original }), true)
  store.dispatch(childSelected(childB))
  assert.equal(matchesParentRead(original, { ...original, studentId: childB }), false)
  store.dispatch(childSelected(childA))
  assert.equal(matchesParentRead(original, {
    ...original, revision: store.getState().child.selectionRevision,
  }), false)
  assert.equal(matchesParentRead(original, { ...original, authorization: [...authorization] }), false)
  assert.equal(matchesParentRead(original, { ...original, attempt: 1 }), false)
  assert.equal(matchesParentRead(original, { ...original, load: getChildResults }), false)
})

test('old academic responses cannot match a reset, different account or logout', () => {
  const store = authenticatedStore()
  const original = {
    session: selectParentSession(store.getState()),
    studentId: childA,
    authorization: [childA],
    revision: 0,
    attempt: 0,
    load: getChildAttendance,
  }
  for (const [user, reset] of [[parent, true], [otherParent, false], [null, true]]) {
    publishAuth(store, user, reset)
    assert.equal(matchesParentRead(original, {
      ...original, session: selectParentSession(store.getState()),
    }), false)
  }
})
