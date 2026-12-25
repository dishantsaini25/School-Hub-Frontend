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
