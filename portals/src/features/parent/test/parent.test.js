import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPortalStore } from '../../../app/store.js'
import { authChanged } from '../../auth/authSlice.js'
import { childSelected, selectParentSession } from '../childSlice.js'
import { parseChildDashboard } from '../hooks/useChildDashboard.js'
import { parseLinkedChildren } from '../hooks/useLinkedChildren.js'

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
