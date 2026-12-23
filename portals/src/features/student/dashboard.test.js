import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from '../../shared/api/errors.js'
import { validateStudentDashboard } from './dashboardContract.js'
import { readStudentDashboard } from './dashboardRequest.js'

const result = {
  name: 'Mid-unit assessment',
  subject: 'Mathematics',
  marksObtained: 28,
  maxMarks: 50,
  percentage: 56,
  grade: 'C',
  date: '2026-12-01',
  isAbsent: false,
}

const dashboard = {
  name: 'Student One',
  section: 'A',
  rollNo: 'A-01',
  attendancePercent: 90,
  latestResult: result,
  assignments: 1,
}

test('accepts and preserves valid optional result fields from the backend contract', () => {
  const payload = { ...dashboard, latestResult: { ...result } }
  assert.equal(validateStudentDashboard(payload), payload)
  assert.equal(payload.latestResult.date, result.date)
  assert.equal(payload.latestResult.isAbsent, false)
  assert.equal(payload.latestResult.grade, 'C')
})

test('accepts absent attendance and absent published results', () => {
  const payload = { ...dashboard, attendancePercent: null, latestResult: null }
  assert.equal(validateStudentDashboard(payload), payload)
})

test('preserves valid zero attendance, marks and assignment count', () => {
  const payload = {
    ...dashboard,
    attendancePercent: 0,
    assignments: 0,
    latestResult: { ...result, marksObtained: 0, percentage: 0, grade: 'F' },
  }
  assert.equal(validateStudentDashboard(payload).attendancePercent, 0)
  assert.equal(validateStudentDashboard(payload).assignments, 0)
  assert.equal(validateStudentDashboard(payload).latestResult.marksObtained, 0)
})

test('allows optional result fields to be omitted without inventing them', () => {
  const latestResult = {
    name: result.name,
    subject: result.subject,
    marksObtained: 28,
    maxMarks: 50,
    percentage: 56,
  }
  const payload = { ...dashboard, latestResult }
  assert.equal(validateStudentDashboard(payload).latestResult, latestResult)
  assert.equal(Object.hasOwn(latestResult, 'grade'), false)
})

test('rejects malformed successful dashboard payloads with INVALID_RESPONSE', () => {
  const malformed = [
    null,
    [],
    { ...dashboard, name: '' },
    { ...dashboard, section: undefined },
    { ...dashboard, rollNo: null },
    { ...dashboard, attendancePercent: '90' },
    { ...dashboard, attendancePercent: 101 },
    { ...dashboard, assignments: -1 },
    { ...dashboard, assignments: 1.5 },
    { ...dashboard, latestResult: undefined },
    { ...dashboard, latestResult: [] },
  ]
  for (const payload of malformed) {
    assert.throws(() => validateStudentDashboard(payload), (error) => error instanceof ApiError && error.code === 'INVALID_RESPONSE')
  }
})

test('rejects invalid fields in a latest published result', () => {
  for (const latestResult of [
    { ...result, name: undefined },
    { ...result, subject: '' },
    { ...result, marksObtained: -1 },
    { ...result, maxMarks: 0 },
    { ...result, percentage: 101 },
    { ...result, grade: 3 },
    { ...result, date: null },
    { ...result, date: '2026-02-30' },
    { ...result, isAbsent: 'false' },
  ]) {
    assert.throws(
      () => validateStudentDashboard({ ...dashboard, latestResult }),
      (error) => error instanceof ApiError && error.code === 'INVALID_RESPONSE',
    )
  }
})

test('does not dispatch an already aborted dashboard request', async () => {
  const controller = new AbortController()
  controller.abort()
  let dispatched = false
  const outcome = await readStudentDashboard({
    signal: controller.signal,
    isCurrent: () => true,
    request: async () => { dispatched = true },
  })
  assert.deepEqual(outcome, { type: 'ignored' })
  assert.equal(dispatched, false)
})

test('ignores a successful response when a newer request has replaced it', async () => {
  let current = true
  let resolveRequest
  const pending = readStudentDashboard({
    signal: new AbortController().signal,
    isCurrent: () => current,
    request: () => new Promise((resolve) => { resolveRequest = resolve }),
  })
  current = false
  resolveRequest(dashboard)
  assert.deepEqual(await pending, { type: 'ignored' })
})

test('ignores an aborted response after dispatch', async () => {
  const controller = new AbortController()
  let resolveRequest
  const pending = readStudentDashboard({
    signal: controller.signal,
    isCurrent: () => true,
    request: () => new Promise((resolve) => { resolveRequest = resolve }),
  })
  controller.abort()
  resolveRequest(dashboard)
  assert.deepEqual(await pending, { type: 'ignored' })
})

test('ignores a failed response when a newer request has replaced it', async () => {
  let current = true
  let rejectRequest
  const pending = readStudentDashboard({
    signal: new AbortController().signal,
    isCurrent: () => current,
    request: () => new Promise((resolve, reject) => { rejectRequest = reject }),
  })
  current = false
  rejectRequest(new Error('late failure'))
  assert.deepEqual(await pending, { type: 'ignored' })
})

test('ignores CANCELLED and STALE_SESSION errors', async () => {
  for (const code of ['CANCELLED', 'STALE_SESSION']) {
    const outcome = await readStudentDashboard({
      signal: new AbortController().signal,
      isCurrent: () => true,
      request: async () => { throw new ApiError(code) },
    })
    assert.deepEqual(outcome, { type: 'ignored' })
  }
})

test('returns current successful results and ordinary failures for the view', async () => {
  const success = await readStudentDashboard({
    signal: new AbortController().signal,
    isCurrent: () => true,
    request: async () => dashboard,
  })
  assert.deepEqual(success, { type: 'success', dashboard })

  const error = new Error('Request failed safely')
  const failure = await readStudentDashboard({
    signal: new AbortController().signal,
    isCurrent: () => true,
    request: async () => { throw error },
  })
  assert.deepEqual(failure, { type: 'error', error })
})
