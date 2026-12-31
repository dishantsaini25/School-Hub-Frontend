import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseAllocations, parseDashboardCounts, upcomingExams } from './dashboard-data.js'
import { classesResponses, dashboardResponses } from './tests/response-fixtures.js'

test('reads exactly the three server counts and preserves zero', () => {
  assert.deepEqual(parseDashboardCounts(dashboardResponses.nonzero.body.data), {
    allocations: 3, pendingLeaves: 2, assignments: 7,
  })
  assert.deepEqual(parseDashboardCounts(dashboardResponses.zero.body.data), {
    allocations: 0, pendingLeaves: 0, assignments: 0,
  })
})

test('rejects missing and invalid counts without inventing zero', () => {
  const valid = dashboardResponses.nonzero.body.data
  for (const payload of [
    null, [],
    dashboardResponses.missingCount.body.data,
    dashboardResponses.invalidCount.body.data,
    { ...valid, pendingLeaves: 0.5 },
    { ...valid, allocations: Number.MAX_SAFE_INTEGER + 1 },
    { ...valid, assignments: '7' },
  ]) {
    assert.throws(() => parseDashboardCounts(payload), { code: 'INVALID_RESPONSE' })
  }
})

test('preserves each allocation ID and both repeated dimensions', () => {
  const source = classesResponses.assigned.body.data
  const rows = parseAllocations(source)
  assert.deepEqual(rows.map(({ _id }) => _id), source.map(({ _id }) => _id))
  assert.deepEqual(rows[0].sectionId, source[0].sectionId)
  assert.deepEqual(rows[0].subjectId, source[0].subjectId)
  assert.equal(rows[0].sectionId._id, rows[1].sectionId._id)
  assert.notEqual(rows[0].subjectId._id, rows[1].subjectId._id)
  assert.equal(rows[0].subjectId._id, rows[2].subjectId._id)
  assert.notEqual(rows[0].sectionId._id, rows[2].sectionId._id)
})

test('keeps rows with missing or nullable references without inventing labels', () => {
  const rows = parseAllocations(classesResponses.defensiveReferences.body.data)
  assert.equal(rows.length, 3)
  assert.equal(rows[0].sectionId, null)
  assert.equal(rows[1].subjectId, null)
  assert.equal(rows[2].sectionId.name, 'Section Maple')
  assert.equal(rows[2].subjectId.name, 'Science')
})

test('accepts an empty allocation list and rejects malformed payloads and row identities', () => {
  assert.deepEqual(parseAllocations(classesResponses.empty.body.data), [])
  const [row] = classesResponses.assigned.body.data
  for (const payload of [
    classesResponses.malformedPayload.body.data,
    [null],
    [{ ...row, _id: 'invalid' }],
    [row, row],
  ]) {
    assert.throws(() => parseAllocations(payload), { code: 'INVALID_RESPONSE' })
  }
})
test('dashboard exam preview includes today, sorts by date and ID, and limits the result without rewriting the source', () => {
  const exams = [
    { _id: 'd', date: '2026-12-22' },
    { _id: 'p', date: '2026-12-18' },
    { _id: 'b', date: '2026-12-19' },
    { _id: 'a', date: '2026-12-19' },
    { _id: 'c', date: '2026-12-21' },
  ]
  assert.deepEqual(upcomingExams(exams, '2026-12-19').map(({ _id }) => _id), ['a', 'b', 'c'])
  assert.deepEqual(exams.map(({ _id }) => _id), ['d', 'p', 'b', 'a', 'c'])
  assert.deepEqual(upcomingExams(exams, '2026-12-23'), [])
})
