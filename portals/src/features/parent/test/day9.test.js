import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseResults } from '../academicData.js'
import { getChildAssignments, getChildLeaves, getChildProgress, submitChildLeave } from '../api.js'
import { findRecordedLeave, parseChildAssignments, parseLeaveHistory, parseProgress, validateLeaveFields } from '../childLearningData.js'

const child = '200000000000000000000001'
const parent = '100000000000000000000001'
const leave = {
  _id: '300000000000000000000001', studentId: child, parentId: parent,
  fromDate: '2028-02-29', toDate: '2028-02-29', reason: 'Appointment', status: 'approved', note: 'Approved as requested',
}
const assignment = {
  _id: '400000000000000000000001', title: 'Science reading', description: 'Read chapter one.',
  dueDate: '2028-03-01', maxMarks: 20, status: 'published', submission: null,
}
const invalid = { code: 'INVALID_RESPONSE' }

test('leave validation matches the backend dates and trimmed reason limits', () => {
  const { fieldErrors, body } = validateLeaveFields({ ...leave, reason: '  Appointment  ' })
  assert.deepEqual(fieldErrors, {})
  assert.deepEqual(body, { fromDate: '2028-02-29', toDate: '2028-02-29', reason: 'Appointment' })
  assert.ok(validateLeaveFields({ ...leave, fromDate: '2027-02-29', reason: ' ' }).fieldErrors.fromDate)
  const errors = validateLeaveFields({ ...leave, toDate: '2028-02-28', reason: 'x'.repeat(181) }).fieldErrors
  assert.deepEqual(Object.keys(errors).sort(), ['reason', 'toDate'])
})

test('leave history preserves teacher remarks and rejects unrelated records', () => {
  assert.equal(parseLeaveHistory([leave], child, parent)[0].note, leave.note)
  assert.equal(parseLeaveHistory([{ ...leave, status: 'pending', note: undefined }], child, parent)[0].note, null)
  assert.throws(() => parseLeaveHistory([{ ...leave, parentId: child }], child, parent), invalid)
  assert.throws(() => parseLeaveHistory([{ ...leave, studentId: parent }], child, parent), invalid)
  assert.throws(() => parseLeaveHistory([{ ...leave, status: 'unknown' }], child, parent), invalid)
})

test('progress preserves published marks and zero monthly attendance without inventing totals', () => {
  const results = [{ name: 'Midterm', subject: 'Science', date: '2028-02-29',
    marksObtained: 0, maxMarks: 10, percentage: 0, grade: 'F', isAbsent: true }]
  const monthly = [{ month: '2028-02', percentage: 0 }]
  assert.deepEqual(parseProgress({ results, monthly }), { results, monthly })
  assert.throws(() => parseProgress({ results, monthly: [{ month: '2028-13', percentage: 50 }] }), invalid)
  assert.throws(() => parseProgress({ results, monthly: [...monthly, ...monthly] }), invalid)
})

test('assignments distinguish absent submissions, late submissions and zero marks', () => {
  assert.equal(parseChildAssignments([assignment], child)[0].submission, null)
  const submission = { studentId: child, assignmentId: assignment._id, isLate: true, marks: 0, feedback: 'Review the chapter.' }
  assert.deepEqual(parseChildAssignments([{ ...assignment, submission }], child)[0].submission,
    { isLate: true, marks: 0, feedback: 'Review the chapter.' })
  for (const bad of [{ ...submission, studentId: parent }, { ...submission, marks: 21 },
    { ...submission, assignmentId: parent }]) {
    assert.throws(() => parseChildAssignments([{ ...assignment, submission: bad }], child), invalid)
  }
  assert.throws(() => parseChildAssignments([{ ...assignment, status: 'draft' }], child), invalid)
})

test('invalid child IDs and leave input are rejected before network dispatch', async () => {
  for (const load of [getChildAssignments, getChildLeaves, getChildProgress]) {
    await assert.rejects(load('bad'), { code: 'INVALID' })
  }
  await assert.rejects(submitChildLeave(child, parent, { ...leave, reason: '' }), { code: 'INVALID' })
})

const examRow = {
  name: 'Midterm', date: '2028-02-29', marksObtained: 9, maxMarks: 10,
  isAbsent: false, percentage: 90, grade: 'A+',
}

function assertAcceptedResult(row) {
  assert.deepEqual(parseResults([row]), [row])
  assert.deepEqual(parseProgress({ results: [row], monthly: [] }), { results: [row], monthly: [] })
}

function assertRejectedResult(row) {
  assert.throws(() => parseResults([row]), invalid)
  assert.throws(() => parseProgress({ results: [row], monthly: [] }), invalid)
}

test('Results and Progress reject unexpected unpublished rows and retain the published response contract', () => {
  assertRejectedResult({ ...examRow, published: false })
  assertRejectedResult({ ...examRow, published: 'true' })
  assert.deepEqual(parseResults([{ ...examRow, published: true }]), [examRow])
  assertAcceptedResult(examRow)
})

test('Results and Progress grade the backend-rounded percentage across each cutoff', () => {
  assertAcceptedResult(examRow)
  for (const [marksObtained, percentage, grade] of [
    [89995, 90, 'A+'], [89994, 89.99, 'A'],
    [79995, 80, 'A'], [79994, 79.99, 'B'],
    [59995, 60, 'B'], [59994, 59.99, 'C'],
    [39995, 40, 'C'], [39994, 39.99, 'F'],
  ]) assertAcceptedResult({ ...examRow, maxMarks: 100_000, marksObtained, percentage, grade })
  assertAcceptedResult({ ...examRow, marksObtained: 1, maxMarks: 3, percentage: 33.33, grade: 'F' })
})

test('Results and Progress distinguish valid absence and earned zero and reject inconsistent scores', () => {
  const zero = { ...examRow, marksObtained: 0, percentage: 0, grade: 'F' }
  assertAcceptedResult(zero)
  assertAcceptedResult({ ...zero, isAbsent: true })
  for (const inconsistent of [
    { ...examRow, marksObtained: 11, percentage: 100 },
    { ...examRow, percentage: 89.99 },
    { ...examRow, grade: 'A' },
    { ...zero, isAbsent: true, marksObtained: 1 },
    { ...zero, isAbsent: true, percentage: 1 },
    { ...zero, isAbsent: true, grade: 'C' },
    { ...examRow, marksObtained: 89995, maxMarks: 100_000, grade: 'A' },
  ]) assertRejectedResult(inconsistent)
})

test('leave reconciliation requires a new, timed, same-owner record and an unambiguous exact match', () => {
  const startedAt = Date.parse('2028-02-01T00:00:00.000Z')
  const attempt = {
    studentId: child, parentId: parent, body: validateLeaveFields(leave).body,
    knownIds: new Set([leave._id]), startedAt,
  }
  const old = { ...leave, id: leave._id, createdAt: startedAt + 1 }
  const fresh = { ...old, id: '300000000000000000000002' }
  assert.equal(findRecordedLeave([old, fresh], attempt), fresh)
  for (const row of [old, { ...fresh, createdAt: startedAt - 1 }, { ...fresh, createdAt: null },
    { ...fresh, reason: 'Different reason' }, { ...fresh, parentId: child }, { ...fresh, studentId: parent }]) {
    assert.equal(findRecordedLeave([row], attempt), null)
  }
  assert.equal(findRecordedLeave([], attempt), null)
  assert.equal(findRecordedLeave([fresh, { ...fresh, id: '300000000000000000000003' }], attempt), null)
})
