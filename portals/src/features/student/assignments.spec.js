import { expect, test } from '@playwright/test'
import { apiBase, logIn, portalOrigin } from '../../../e2e/helpers/portal.js'

test('late submission stays available and list refresh preserves pending and recovery guards', async ({ page }) => {
  const student = { _id: '507f1f77bcf86cd799439012', name: 'Assignment student', role: 'student' }
  const item = { _id: '507f1f77bcf86cd799439011', title: 'Essay', description: 'Write an essay',
    dueDate: '2000-02-29', maxMarks: 20, status: 'published', submission: null }
  const saved = { _id: '507f1f77bcf86cd799439013', assignmentId: item._id,
    studentId: student._id, text: 'Previous answer', isLate: true, marks: 0, feedback: 'Revise' }
  const postStarted = Promise.withResolvers()
  const releasePost = Promise.withResolvers()
  let writes = 0
  let committed = false
  let recoveryFailed = false
  const currentId = '507f1f77bcf86cd799439014'
  const historicalId = '507f1f77bcf86cd799439015'

  await page.route(`${apiBase}/**`, async (route) => {
    const request = route.request()
    const path = request.url().slice(apiBase.length)
    const headers = {
      'Access-Control-Allow-Origin': portalOrigin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type,X-Portal',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    }
    const send = (status, json) => route.fulfill({ status, headers, json })
    const ok = (data) => send(200, { success: true, data })
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    if (path === '/auth/refresh') return send(401, { success: false, code: 'UNAUTHORIZED', message: 'Signed out' })
    if (path === '/auth/login') return ok({ accessToken: 'synthetic-assignment-session', user: student })
    if (path === '/auth/me') return ok(student)
    if (path === '/student/dashboard') return ok({ name: student.name, section: 'A', rollNo: '1',
      attendancePercent: null, assignments: 1, latestResult: null })
    if (path === '/student/academic-sessions?page=1&limit=25') return ok({
      currentSessionId: currentId,
      sessions: [
        { _id: currentId, name: 'Current year', startDate: '2027-04-01', endDate: '2028-03-31', isCurrent: true },
        { _id: historicalId, name: 'Past year', startDate: '2026-04-01', endDate: '2027-03-31', isCurrent: false },
      ],
      pagination: { page: 1, limit: 25, total: 2, totalPages: 1 },
    })
    if (path === `/student/assignments?sessionId=${historicalId}`) return ok([{ ...item, title: 'Historical essay' }])
    if (path === '/student/assignments') {
      if (committed && !recoveryFailed) {
        recoveryFailed = true
        return send(500, { success: false, code: 'INTERNAL', message: 'Temporary failure' })
      }
      return ok([committed ? { ...item, submission: saved } : item])
    }
    if (path === `/student/assignments/${item._id}/submissions` && request.method() === 'POST') {
      writes++
      expect(request.postDataJSON()).toEqual({ text: 'New answer' })
      postStarted.resolve()
      await releasePost.promise
      committed = true
      return send(409, { success: false, code: 'CONFLICT', message: 'Already submitted' })
    }
    return route.abort()
  })

  await page.goto('/login')
  await logIn(page, 'assignment-student@school.test', 'synthetic-password')
  await page.getByRole('link', { name: 'Assignments' }).click()
  await expect(page.getByText('Overdue', { exact: true })).toBeVisible()
  const submit = page.getByRole('button', { name: 'Submit assignment' })
  const selector = page.getByRole('combobox', { name: 'Academic session' })
  await selector.selectOption(historicalId)
  await expect(page.getByRole('heading', { name: 'Historical essay' })).toBeVisible()
  await expect(submit).toHaveCount(0)
  await expect(page.getByLabel('Your response')).toHaveCount(0)
  expect(writes).toBe(0)
  await selector.selectOption(currentId)
  await page.getByLabel('Your response').fill('New answer')
  try {
    await submit.click()
    await postStarted.promise
    await page.getByRole('button', { name: 'Refresh assignments' }).click()
    await expect(submit).toBeDisabled()
    await expect(page.getByLabel('Your response')).toBeDisabled()
  } finally {
    releasePost.resolve()
  }
  await expect(page.getByRole('alert')).toContainText('Submission status could not be checked')
  await expect(submit).toBeDisabled()
  await page.getByRole('button', { name: 'Check submission status' }).click()
  await expect(page.getByText('A different response is already on file.', { exact: false })).toBeVisible()
  await expect(page.getByText('Submitted late')).toBeVisible()
  await expect(page.getByText('Marks: 0/20')).toBeVisible()
  expect(writes).toBe(1)
})
