import test from 'node:test'
import assert from 'node:assert/strict'
import { isOverdue, parseAssignments, parseCreatedSubmission, submissionPayload } from './assignmentContract.js'
import { createAssignmentWorkflow } from './assignmentWorkflow.js'

const assignmentId = '507f1f77bcf86cd799439011'
const studentId = '507f1f77bcf86cd799439012'
const submissionId = '507f1f77bcf86cd799439013'
const scope = { assignmentId, studentId, maxMarks: 20 }
const item = { _id: assignmentId, title: 'Essay', description: 'Write an essay',
  maxMarks: 20, dueDate: '2028-02-29', status: 'published', submission: null }
const saved = { _id: submissionId, assignmentId, studentId, text: 'answer', isLate: true }
const invalidResponse = { code: 'INVALID_RESPONSE' }
const conflict = { status: 409, definitive: true }
const timeout = { code: 'NETWORK' }

test('the IST due date remains on time until the next school day', () => {
  assert.equal(isOverdue(item.dueDate, Date.parse('2028-02-29T18:29:59.999Z')), false)
  assert.equal(isOverdue(item.dueDate, Date.parse('2028-02-29T18:30:00.000Z')), true)
})

test('validates the trimmed text against the backend bounds', () => {
  assert.deepEqual(submissionPayload(assignmentId, studentId, ' answer '), { text: 'answer' })
  assert.equal(submissionPayload(assignmentId, studentId, 'x'.repeat(2000)).text.length, 2000)
  for (const text of ['  ', 'x'.repeat(2001), []])
    assert.throws(() => submissionPayload(assignmentId, studentId, text), { code: 'INVALID' })
  assert.throws(() => submissionPayload([assignmentId], studentId, 'answer'), { code: 'INVALID' })
})

test('reads unsubmitted, ungraded and graded records, retaining late status and zero marks', () => {
  assert.deepEqual(parseAssignments([], studentId), [])
  assert.equal(parseAssignments([item], studentId)[0].submission, null)
  assert.equal(parseAssignments([{ ...item, submission: saved }], studentId)[0].submission.marks, undefined)
  const [graded] = parseAssignments([{ ...item, submission: { ...saved, marks: 0, feedback: 'Revise' } }], studentId)
  assert.equal(graded.submission.marks, 0)
  assert.equal(graded.submission.feedback, 'Revise')
  assert.equal(graded.submission.isLate, true)
})

test('rejects duplicate records, non-string IDs, impossible dates and invalid submission fields', () => {
  assert.throws(() => parseAssignments([item, item], studentId), invalidResponse)
  for (const change of [{ _id: [assignmentId] }, { _id: 'bad' }, { dueDate: '2027-02-29' },
    { dueDate: '2028-04-31' }, { maxMarks: 0 }, { maxMarks: 100_000_001 }, { status: 'draft' },
    { submission: undefined }]) {
    assert.throws(() => parseAssignments([{ ...item, ...change }], studentId), invalidResponse)
  }
  for (const change of [{ _id: [submissionId] }, { assignmentId: submissionId }, { studentId: [studentId] },
    { studentId: submissionId }, { isLate: undefined }, { isLate: 1 }, { text: ' ' },
    { marks: 21 }, { marks: 2.5 }, { feedback: ' ' }]) {
    assert.throws(() => parseAssignments([{ ...item, submission: { ...saved, ...change } }], studentId), invalidResponse)
  }
})

test('accepts an exact late POST response and rejects mismatched identity, text and grading fields', () => {
  assert.equal(parseCreatedSubmission(saved, scope, { text: 'answer' }).isLate, true)
  for (const change of [{ text: 'other' }, { assignmentId: submissionId }, { studentId: submissionId },
    { isLate: undefined }, { marks: 0 }, { archived: true }]) {
    assert.throws(() => parseCreatedSubmission({ ...saved, ...change }, scope, { text: 'answer' }), invalidResponse)
  }
})

test('a late write can succeed and subsequent clicks are blocked', async () => {
  let writes = 0
  const workflow = createAssignmentWorkflow({
    post: async (_, text) => { writes++; return { ...saved, text } },
    read: () => assert.fail('Successful write must not need a recovery request'),
  })
  assert.equal(isOverdue(item.dueDate, Date.parse('2028-03-01T00:00:00Z')), true)
  await Promise.all([workflow.submit(scope, 'answer'), workflow.submit(scope, 'answer')])
  await workflow.submit(scope, 'another answer')
  assert.equal(writes, 1)
  assert.deepEqual(workflow.get(scope), { status: 'confirmed', submission: saved })
})

test('a timed-out write is reconciled without automatically replaying it', async () => {
  let writes = 0
  const workflow = createAssignmentWorkflow({
    post: async () => { writes++; throw timeout },
    read: async () => [{ ...item, submission: saved }],
  })
  await workflow.submit(scope, 'answer')
  assert.equal(workflow.get(scope).status, 'confirmed')
  assert.equal(workflow.get(scope).differentText, false)
  assert.equal(writes, 1)
})

test('409 read-back shows a different stored submission without confirming the attempted text', async () => {
  const workflow = createAssignmentWorkflow({
    post: async () => { throw conflict },
    read: async () => [{ ...item, submission: saved }],
  })
  await workflow.submit(scope, 'different answer')
  assert.deepEqual(workflow.get(scope), { status: 'confirmed', submission: saved, differentText: true })
})

test('failed and unavailable reads retain the gate; only a fresh unsubmitted record permits a manual retry', async () => {
  let writes = 0
  let reads = 0
  const workflow = createAssignmentWorkflow({
    post: async () => { writes++; throw conflict },
    read: async () => {
      reads++
      if (reads === 1) throw timeout
      if (reads === 2) return []
      return [item]
    },
  })
  await workflow.submit(scope, 'answer')
  assert.equal(workflow.get(scope).status, 'failed')
  await workflow.submit(scope, 'answer')
  await workflow.check(scope)
  assert.equal(workflow.get(scope).status, 'unavailable')
  await workflow.submit(scope, 'answer')
  await workflow.check(scope)
  assert.equal(workflow.get(scope).status, 'unsubmitted')
  assert.equal(writes, 1)
  await workflow.submit(scope, 'answer')
  assert.equal(writes, 2)
})

test('refresh subscribers see pending and recovery states and cannot overlap either operation', async () => {
  const write = Promise.withResolvers()
  const recovery = Promise.withResolvers()
  let reads = 0
  let writes = 0
  const workflow = createAssignmentWorkflow({
    post: () => { writes++; return write.promise },
    read: () => { reads++; return recovery.promise },
  })
  const attempt = workflow.submit(scope, 'answer')
  const stateAfterRefresh = () => workflow.get({ ...scope })
  assert.equal(stateAfterRefresh().status, 'pending')
  await workflow.submit(scope, 'answer')
  write.reject(timeout)
  await Promise.resolve()
  assert.equal(stateAfterRefresh().status, 'checking')
  await Promise.all([workflow.check(scope), workflow.check(scope), workflow.submit(scope, 'answer')])
  assert.equal(workflow.get({ ...scope, studentId: submissionId }).status, 'idle')
  recovery.resolve([{ ...item, submission: saved }])
  await attempt
  assert.equal(stateAfterRefresh().status, 'confirmed')
  assert.equal(reads, 1)
  assert.equal(writes, 1)
})
