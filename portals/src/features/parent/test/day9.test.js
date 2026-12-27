import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getChildAssignments, getChildLeaves, getChildProgress, submitChildLeave } from '../api.js'
import { parseChildAssignments, parseLeaveHistory, parseProgress, validateLeaveFields } from '../childLearningData.js'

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
