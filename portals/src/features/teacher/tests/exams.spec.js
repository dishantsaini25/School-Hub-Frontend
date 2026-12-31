import { mockPassword } from '../../../../e2e/fixtures/mock-api.js'
import { dashboardHeading, logIn } from '../../../../e2e/helpers/portal.js'
import { workflowFailure, workflowFixtures as f } from './response-fixtures.js'
import { test, expect } from './workflow-mock.js'

async function openExams(page) {
  await page.goto('/login')
  await logIn(page, 'teacher@school.test', mockPassword)
  await expect(dashboardHeading(page, 'teacher')).toBeVisible()
  await page.goto('/teacher/exams')
  await expect(page.getByRole('heading', { name: 'Examinations and Marks', exact: true })).toBeVisible()
}

async function selectExam(page) {
  const exam = page.getByRole('combobox', { name: 'Authorized exam' })
  await exam.fill('Synthetic science exam')
  await expect(page.getByRole('option', { name: /Synthetic science exam/ })).toHaveCount(1)
  await exam.press('ArrowDown')
  await exam.press('Enter')
  await expect(page.getByRole('heading', { name: f.students[0].name, exact: true })).toBeVisible()
}

test('loads only authorized exams and the matching active roster', async ({ page, workflow }) => {
  await openExams(page)
  await selectExam(page)
  await expect(page.getByRole('heading', { name: f.students[1].name, exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Synthetic science exam', exact: true })).toBeVisible()
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const marks = page.getByLabel(`Marks for ${f.students[0].name}`)
    await marks.focus()
    await expect(marks).toBeFocused()
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
  }
  expect(workflow.calls.filter(({ key, method }) => key === 'roster' && method === 'GET').map(({ path, query }) => ({ path, query })))
    .toEqual([{ path: `/teacher/classes/${f.classId}/students`, query: { sectionId: f.cedar._id, subjectId: f.science._id } }])
  const exams = workflow.calls.filter(({ key, method }) => key === 'exams' && method === 'GET')
  expect(exams).toHaveLength(1)
  expect(workflow.calls.filter(({ key, method }) => key === 'marks' && method === 'GET')).toHaveLength(1)
})

test('validates and submits a marks batch including absent zero, then confirms it from fresh marks', async ({ page, workflow }) => {
  await openExams(page)
  await selectExam(page)
  await page.getByLabel(`Marks for ${f.students[0].name}`).fill('100')
  await page.getByLabel(`Marks for ${f.students[1].name}`).fill('0')
  await page.getByRole('checkbox', { name: 'Absent (0 marks)' }).nth(1).check()
  await page.getByRole('searchbox', { name: 'Find a student' }).fill(f.students[1].code)
  await expect(page.getByLabel(`Marks for ${f.students[0].name}`)).toBeHidden()
  await page.getByRole('button', { name: 'Save exam marks' }).click()
  await expect(page.getByText('All marks in the earlier batch are confirmed in the refreshed records.')).toBeVisible()
  const calls = workflow.calls.filter(({ key, method }) => key === 'marksBulk' && method === 'POST')
  expect(calls).toHaveLength(1)
  expect(calls[0].body).toEqual({ examId: f.examId, entries: [
    { studentId: f.students[0]._id, marksObtained: 100, isAbsent: false },
    { studentId: f.students[1]._id, marksObtained: 0, isAbsent: true },
  ] })
  expect(workflow.state.marks).toHaveLength(2)
  expect(workflow.state.marks[1]).toMatchObject({ isAbsent: true, marksObtained: 0 })
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText('Absent · 0 marks', { exact: true })).toBeVisible()
})

test('allows successive valid mark batches from a 101-student roster', async ({ page, workflow }) => {
  const largeRoster = Array.from({ length: 101 }, (_, index) => {
    const student = index === 0 ? f.students[0] : {
      _id: (300 + index).toString(16).padStart(24, '0'), name: `Synthetic learner ${index + 1}`, code: `S-${index + 1}`,
    }
    return { _id: (500 + index).toString(16).padStart(24, '0'), studentId: student,
      sectionId: f.cedar._id, sessionId: f.sessionId, rollNo: String(index + 1), archived: false }
  })
  workflow.state.rosters[f.cedar._id] = largeRoster
  await openExams(page)
  await selectExam(page)
  await page.getByLabel(`Marks for ${f.students[0].name}`).fill('80')
  await page.getByRole('button', { name: 'Save exam marks' }).click()
  await expect(page.getByText('All marks in the earlier batch are confirmed in the refreshed records.')).toBeVisible()
  await page.getByRole('button', { name: 'Continue' }).click()

  const lastStudent = largeRoster[100].studentId
  await page.getByLabel(`Marks for ${lastStudent.name}`).fill('90')
  await page.getByRole('button', { name: 'Save exam marks' }).click()
  await expect(page.getByText('All marks in the earlier batch are confirmed in the refreshed records.')).toBeVisible()
  const batches = workflow.calls.filter(({ key, method }) => key === 'marksBulk' && method === 'POST')
  expect(batches).toHaveLength(2)
  expect(batches[0].body.entries).toEqual([{ studentId: f.students[0]._id, marksObtained: 80, isAbsent: false }])
  expect(batches[1].body.entries).toEqual([{ studentId: lastStudent._id, marksObtained: 90, isAbsent: false }])
})

test('shows validation feedback without writing invalid mark values', async ({ page, workflow }) => {
  await openExams(page)
  await selectExam(page)
  await page.getByLabel(`Marks for ${f.students[0].name}`).fill('10.5')
  await page.getByRole('button', { name: 'Save exam marks' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'whole-number marks' })).toBeVisible()
  expect(workflow.calls.filter(({ key, method }) => key === 'marksBulk' && method === 'POST')).toHaveLength(0)
})

test('reconciles an uncertain committed batch without replaying it', async ({ page, workflow }) => {
  workflow.state.failNextMarksBulkAfterWrite = true
  await openExams(page)
  await selectExam(page)
  await page.getByLabel(`Marks for ${f.students[0].name}`).fill('80')
  await page.getByLabel(`Marks for ${f.students[1].name}`).fill('70')
  await page.getByRole('button', { name: 'Save exam marks' }).click()
  await expect(page.getByText('All marks in the earlier batch are confirmed in the refreshed records.')).toBeVisible()
  expect(workflow.calls.filter(({ key, method }) => key === 'marksBulk' && method === 'POST')).toHaveLength(1)
})

test('a 409 batch conflict is reconciled and never automatically replayed', async ({ page, workflow }) => {
  workflow.replies.marksBulk = () => workflowFailure(409, 'CONFLICT')
  await openExams(page)
  await selectExam(page)
  await page.getByLabel(`Marks for ${f.students[0].name}`).fill('80')
  await page.getByRole('button', { name: 'Save exam marks' }).click()
  await expect(page.getByText(/0 confirmed · 1 unconfirmed/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Acknowledge marks retry risk' })).toBeVisible()
  expect(workflow.calls.filter(({ key, method }) => key === 'marksBulk' && method === 'POST')).toHaveLength(1)
})

test('keeps an inconclusive marks batch blocked until explicit retry acknowledgement', async ({ page, workflow }) => {
  workflow.replies.marksBulk = () => 'network-failure'
  await openExams(page)
  await selectExam(page)
  await page.getByLabel(`Marks for ${f.students[0].name}`).fill('80')
  await page.getByLabel(`Marks for ${f.students[1].name}`).fill('70')
  await page.getByRole('button', { name: 'Save exam marks' }).click()
  await expect(page.getByText(/0 confirmed · 2 unconfirmed/)).toBeVisible()
  const retry = page.getByRole('button', { name: 'Retry remaining marks' })
  await expect(retry).toHaveCount(0)
  expect(workflow.calls.filter(({ key, method }) => key === 'marksBulk' && method === 'POST')).toHaveLength(1)
  await page.getByRole('button', { name: 'Acknowledge marks retry risk' }).click()
  await expect(retry).toBeVisible()
  expect(workflow.calls.filter(({ key, method }) => key === 'marksBulk' && method === 'POST')).toHaveLength(1)
})

test('a rejected acknowledged bulk retry preserves the original uncertainty and requires fresh acknowledgement', async ({ page, workflow }) => {
  let attempt = 0
  workflow.replies.marksBulk = () => ++attempt === 1 ? 'network-failure' : workflowFailure(400, 'INVALID')
  await openExams(page)
  await selectExam(page)
  await page.getByLabel(`Marks for ${f.students[0].name}`).fill('80')
  await page.getByRole('button', { name: 'Save exam marks' }).click()
  await page.getByRole('button', { name: 'Acknowledge marks retry risk' }).click()
  await page.getByRole('button', { name: 'Retry remaining marks' }).click()
  await expect(page.getByText(/The retry was rejected\. The earlier batch remains unresolved/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Acknowledge marks retry risk' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Retry remaining marks' })).toHaveCount(0)
  expect(workflow.calls.filter(({ key, method }) => key === 'marksBulk' && method === 'POST')).toHaveLength(2)
})

test('corrects an entered mark with a required reason and reconciles the result', async ({ page, workflow }) => {
  workflow.state.marks = [f.mark()]
  await openExams(page)
  await selectExam(page)
  await expect(page.getByText('75 / 100 marks')).toBeVisible()
  await page.getByRole('spinbutton', { name: `Correct marks for ${f.students[0].name}` }).fill('90')
  await page.getByLabel('Correction reason').fill('Rechecked the answer.')
  await page.getByRole('button', { name: 'Save correction' }).click()
  await expect(page.getByText('Correction saved and confirmed.')).toBeVisible()
  const calls = workflow.calls.filter(({ key, method }) => key === 'mark' && method === 'PATCH')
  expect(calls).toHaveLength(1)
  expect(calls[0].body).toEqual({ marksObtained: 90, isAbsent: false, reason: 'Rechecked the answer.' })
  expect(workflow.state.marks[0].marksObtained).toBe(90)
})

test('requires a correction reason before sending a mark mutation', async ({ page, workflow }) => {
  workflow.state.marks = [f.mark()]
  await openExams(page)
  await selectExam(page)
  await page.getByRole('spinbutton', { name: `Correct marks for ${f.students[0].name}` }).fill('90')
  await page.getByRole('button', { name: 'Save correction' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'correction reason of 1 to 180 characters' })).toBeVisible()
  expect(workflow.calls.filter(({ key, method }) => key === 'mark' && method === 'PATCH')).toHaveLength(0)
})

test('requires a correction score and does not convert an empty field to zero', async ({ page, workflow }) => {
  workflow.state.marks = [f.mark()]
  await openExams(page)
  await selectExam(page)
  await page.getByRole('spinbutton', { name: `Correct marks for ${f.students[0].name}` }).fill('')
  await page.getByLabel('Correction reason').fill('Score was not entered.')
  await page.getByRole('button', { name: 'Save correction' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'valid marks within the exam maximum' })).toBeVisible()
  expect(workflow.calls.filter(({ key, method }) => key === 'mark' && method === 'PATCH')).toHaveLength(0)
})

test('a rejected acknowledged correction retry preserves the original uncertainty', async ({ page, workflow }) => {
  workflow.state.marks = [f.mark()]
  let attempt = 0
  workflow.replies.mark = () => ++attempt === 1 ? 'network-failure' : workflowFailure(400, 'INVALID')
  await openExams(page)
  await selectExam(page)
  await page.getByRole('spinbutton', { name: `Correct marks for ${f.students[0].name}` }).fill('90')
  await page.getByLabel('Correction reason').fill('Recheck arithmetic.')
  await page.getByRole('button', { name: 'Save correction' }).click()
  await page.getByRole('button', { name: 'Acknowledge correction retry risk' }).click()
  await page.getByRole('button', { name: 'Retry correction' }).click()
  await expect(page.getByText(/The retry was rejected\. The earlier correction remains unresolved/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Acknowledge correction retry risk' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Retry correction' })).toBeDisabled()
  expect(workflow.calls.filter(({ key, method }) => key === 'mark' && method === 'PATCH')).toHaveLength(2)
})

test('matching marks after an uncertain correction report current values without claiming request success', async ({ page, workflow }) => {
  workflow.state.marks = [f.mark()]
  workflow.state.failNextMarkCorrectionAfterWrite = true
  await openExams(page)
  await selectExam(page)
  await page.getByRole('spinbutton', { name: `Correct marks for ${f.students[0].name}` }).fill('90')
  await page.getByLabel('Correction reason').fill('Rechecked the score.')
  await page.getByRole('button', { name: 'Save correction' }).click()
  await expect(page.getByText('Current server values match the attempted changes. The outcome of the earlier request remains unknown.')).toBeVisible()
  await expect(page.getByText('Correction saved and confirmed.')).toHaveCount(0)
  expect(workflow.calls.filter(({ key, method }) => key === 'mark' && method === 'PATCH')).toHaveLength(1)
})

test('a correction 403 removes protected marks until a fresh authorized marks read succeeds', async ({ page, workflow }) => {
  workflow.state.marks = [f.mark()]
  await openExams(page)
  await selectExam(page)
  const original = workflow.replies.marks
  const deniedRead = workflow.hold(workflowFailure(403, 'FORBIDDEN'))
  workflow.replies.mark = () => workflowFailure(403, 'FORBIDDEN')
  workflow.replies.marks = deniedRead.reply
  await page.getByRole('spinbutton', { name: `Correct marks for ${f.students[0].name}` }).fill('90')
  await page.getByLabel('Correction reason').fill('Rechecked the score.')
  await page.getByRole('button', { name: 'Save correction' }).click()
  await deniedRead.started
  await expect(page.getByText('75 / 100 marks')).toHaveCount(0)
  await expect(page.getByText(f.students[0].name, { exact: true })).toHaveCount(0)
  deniedRead.release()
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  await expect(page.getByText('75 / 100 marks')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Save correction' })).toHaveCount(0)
  workflow.replies.marks = original
  await page.getByRole('button', { name: 'Recheck marks access' }).click()
  await expect(page.getByText('75 / 100 marks')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save correction' })).toBeEnabled()
  expect(workflow.calls.filter(({ key, method }) => key === 'mark' && method === 'PATCH')).toHaveLength(1)
})

for (const correction of [false, true]) {
  test(`${correction ? 'Marks correction' : 'Bulk marks'} 404 refreshes unavailable exam access without replay`, async ({ page, workflow }) => {
    await page.setViewportSize({ width: correction ? 390 : 768, height: 900 })
    if (correction) workflow.state.marks = [f.mark()]
    const key = correction ? 'mark' : 'marksBulk'
    const originalExams = workflow.replies.exams
    const reads = workflow.hold(workflowFailure(404, 'NOT_FOUND'))
    await openExams(page)
    await selectExam(page)
    await expect.poll(() => page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
    workflow.replies[key] = workflowFailure(404, 'NOT_FOUND')
    workflow.replies.exams = reads.reply

    const student = f.students[0].name
    const action = correction ? 'Save correction' : 'Save exam marks'
    await page.getByRole('spinbutton', { name: `${correction ? 'Correct marks' : 'Marks'} for ${student}` }).fill('90')
    if (correction) await page.getByLabel('Correction reason').fill('Rechecked the score.')
    await page.getByRole('button', { name: action }).click()
    const expectHidden = async () => {
      await expect(page.getByText(student, { exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: action, exact: true })).toHaveCount(0)
      await expect(page.getByText('75 / 100 marks')).toHaveCount(0)
    }
    await expectHidden()
    const pendingRead = await reads.started
    reads.release()
    await pendingRead.settled
    await expect(page.getByRole('heading', { name: 'Teacher data unavailable' })).toBeVisible()
    await expectHidden()
    workflow.replies.exams = originalExams
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByRole('heading', { name: student, exact: true })).toBeVisible()
    expect(workflow.calls.filter((call) => call.key === key && call.method !== 'GET')).toHaveLength(1)
  })
}

test('published exams remain visible but prevent marks entry and correction', async ({ page, workflow }) => {
  workflow.state.exams = [f.exam({ published: true })]
  workflow.state.marks = [f.mark()]
  await openExams(page)
  await selectExam(page)
  await expect(page.getByText(/This exam is published\. New marks and corrections are locked\./)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save exam marks' })).toBeDisabled()
  await expect(page.getByText('Correction locked because the exam is published.')).toBeVisible()
  expect(workflow.calls.filter(({ key, method }) => ['marksBulk', 'mark'].includes(key) && ['POST', 'PATCH'].includes(method))).toHaveLength(0)
})

test('allocation revocation hides cached student marks and correction controls while keeping the uncertain write guarded', async ({ page, workflow }) => {
  workflow.state.marks = [f.mark()]
  await openExams(page)
  await selectExam(page)
  await expect(page.getByText('75 / 100 marks')).toBeVisible()
  workflow.state.allocations = []
  workflow.replies.mark = 'network-failure'
  await page.getByRole('spinbutton', { name: `Correct marks for ${f.students[0].name}` }).fill('90')
  await page.getByLabel('Correction reason').fill('Reviewed score.')
  await page.getByRole('button', { name: 'Save correction' }).click()
  await expect(page.getByText(/A mark correction remains unresolved/)).toBeVisible()
  await expect(page.getByText('75 / 100 marks')).toBeHidden()
  await expect(page.getByRole('heading', { name: f.students[0].name, exact: true })).toBeHidden()
  await expect(page.getByRole('button', { name: 'Retry correction' })).toBeHidden()
  expect(workflow.calls.filter(({ key, method }) => key === 'mark' && method === 'PATCH')).toHaveLength(1)
})
