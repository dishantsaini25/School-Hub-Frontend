import { expect, test } from '@playwright/test'
import { apiBase, logIn, portalOrigin, signOut } from '../../../e2e/helpers/portal.js'

const id = (number) => number.toString(16).padStart(24, '0')
const student = { _id: id(1), role: 'student', name: 'Academic student' }
const fail = (status, code) => ({ status, body: { success: false, code, message: 'Synthetic error' } })
const ok = (data) => ({ status: 200, body: { success: true, data } })
const record = (number, date, status, period = 0) => ({ _id: id(number), studentId: student._id, date, status, period })
const attendance = { days: 2, percentage: 50, records: [
  record(2, '2028-01-25', 'late'), record(3, '2028-02-01', 'absent'), record(4, '2028-03-01', 'present', 1),
] }
const subjectId = { _id: id(7), name: 'Science' }
const exam = { _id: id(8), name: 'Midterm', date: '2028-02-29', maxMarks: 20, subjectId, published: true }
const result = { name: 'Midterm', subject: 'Science', date: '2028-02-29',
  marksObtained: 0, maxMarks: 20, percentage: 0, grade: 'F', isAbsent: false }
const sessionRow = (number, name, isCurrent = false) => ({
  _id: id(number), name, isCurrent, startDate: '2027-04-01', endDate: '2028-03-31',
})
const current = sessionRow(40, '2027–28', true)
const history = sessionRow(41, '2026–27')
const sessionsPage = (sessions = [current, history], { currentId = current._id, page = 1, total = sessions.length } = {}) =>
  ok({ currentSessionId: currentId, sessions, pagination: { page, limit: 25, total, totalPages: Math.ceil(total / 25) } })

async function mockApi(page, endpoints, user = student) {
  const calls = []
  let signedIn = false
  await page.route(`${apiBase}/**`, async (route) => {
    const request = route.request()
    const path = request.url().slice(apiBase.length)
    const headers = {
      'Access-Control-Allow-Origin': portalOrigin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type,X-Portal',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    calls.push(path)
    if (path === '/auth/login') signedIn = true
    if (path === '/auth/logout') {
      signedIn = false
      headers['Set-Cookie'] = 'school=; Max-Age=0; Path=/api/v1/auth; HttpOnly; SameSite=Strict'
    }
    const identity = typeof user === 'function' ? user() : user
    const standard = {
      '/auth/login': ok({ user: identity, accessToken: 'synthetic-academic-session' }),
      '/auth/logout': ok(null),
      '/auth/me': ok(identity),
      '/auth/refresh': signedIn ? ok({ user: identity, accessToken: 'synthetic-academic-session' }) : fail(401, 'UNAUTHORIZED'),
      '/student/academic-sessions?page=1&limit=25': sessionsPage(),
      '/student/dashboard': ok({ name: student.name, section: 'A', rollNo: '01',
        attendancePercent: 50, assignments: 0, latestResult: null }),
      '/teacher/dashboard': ok({ allocations: 0, assignments: 0, pendingLeaves: 0 }),
    }
    const handler = endpoints[path] ?? endpoints[path.split('?')[0]]
    const response = typeof handler === 'function' ? await handler(path) : handler ?? standard[path]
    if (response) {
      if (signedIn && (path === '/auth/login' || path === '/auth/refresh')) {
        headers['Set-Cookie'] = 'school=synthetic-session; Path=/api/v1/auth; HttpOnly; SameSite=Strict'
      }
      return route.fulfill({ status: response.status, headers, json: response.body })
    }
    return route.abort()
  })
  return calls
}

async function signIn(page) {
  await page.goto('/login')
  await logIn(page, 'academic-test@school.test', 'synthetic-only-password')
}

test('profile hides another student’s data and shows only the signed-in student after retry', async ({ page }) => {
  const profile = (owner) => ({
    student: { ...owner, email: `${owner._id}@school.test` },
    enrollment: { _id: id(15), studentId: owner._id, sessionId: id(16), sectionId: id(17), rollNo: 'S-001' },
    section: { _id: id(17), sessionId: id(16), name: 'A', capacity: 30 },
  })
  const wrongStudent = { ...student, _id: id(18), name: 'Another student' }
  let response = ok(profile(wrongStudent))
  await mockApi(page, { '/student/profile': () => response })
  await signIn(page)
  await page.getByRole('link', { name: 'Profile' }).click()
  await expect(page.getByRole('alert')).toContainText('unexpected response')
  await expect(page.getByText(wrongStudent.name, { exact: true })).toHaveCount(0)

  response = ok(profile(student))
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'Student profile' })).toBeVisible()
  await expect(page.getByText(`${student._id}@school.test`)).toBeVisible()
  await expect(page.getByText('S-001', { exact: true })).toBeVisible()
  await page.setViewportSize({ width: 375, height: 850 })
  expect(await page.locator('html').evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(375)
})

test('attendance month changes update both records and daily summary without network requests', async ({ page }) => {
  const calls = await mockApi(page, { '/student/attendance': ok(attendance) })
  await signIn(page)
  await page.getByRole('link', { name: 'Attendance' }).click()
  await expect(page.getByLabel('Month')).toBeVisible()
  await expect(page.getByText('50%', { exact: true })).toBeVisible()
  const breakdown = page.locator('dl[aria-label="Daily attendance breakdown"]')
  await expect(breakdown.locator('dd')).toHaveText(['0', '1', '1', '0'])
  const reads = calls.filter((path) => path.startsWith('/student/attendance'))
  expect(reads.length).toBeGreaterThan(0)
  await page.getByLabel('Month').selectOption('2028-02')
  await expect(page.getByText('0%', { exact: true })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Absent' })).toBeVisible()
  await expect(page.getByText('2028-01-25')).toHaveCount(0)
  await page.getByLabel('Month').selectOption('2028-03')
  await expect(page.getByText('No daily records')).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Period 1' })).toBeVisible()
  expect(reads.every((path) => path === '/student/attendance')).toBe(true)
  expect(calls.filter((path) => path.startsWith('/student/attendance'))).toEqual(reads)
})

test('a session on a later page is selectable and current reads omit the session ID', async ({ page }) => {
  const last = sessionRow(99, 'Earlier placement')
  const firstPage = [current, ...Array.from({ length: 24 }, (_, index) => sessionRow(50 + index, `Placement ${index + 1}`))]
  const calls = await mockApi(page, {
    '/student/academic-sessions?page=1&limit=25': sessionsPage(firstPage, { total: 26 }),
    '/student/academic-sessions?page=2&limit=25': sessionsPage([last], { page: 2, total: 26 }),
    '/student/attendance': (path) => ok(path.includes('?') ? { days: 0, percentage: null, records: [] } : attendance),
  })
  await signIn(page)
  await page.getByRole('link', { name: 'Attendance' }).click()
  const selector = page.getByRole('combobox', { name: 'Academic session' })
  await expect(selector).toHaveValue(current._id)
  await expect(page.getByText('50%', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Next page' }).click()
  await selector.selectOption(last._id)
  await expect(page.getByText('No attendance records')).toBeVisible()
  expect(calls).toContain(`/student/attendance?sessionId=${last._id}`)
  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(selector).toHaveValue(last._id)
  const currentReadsBefore = calls.filter((path) => path === '/student/attendance').length
  await selector.selectOption(current._id)
  await expect(page.getByText('50%', { exact: true })).toBeVisible()
  expect(calls.filter((path) => path === '/student/attendance').length).toBeGreaterThan(currentReadsBefore)
})

test('session discovery retries a failure and allows history without a current enrollment', async ({ page }) => {
  const pending = Promise.withResolvers()
  let response = pending.promise
  const calls = await mockApi(page, {
    '/student/academic-sessions': () => response, '/student/results': ok([result]),
  })
  await signIn(page)
  await page.getByRole('link', { name: 'Results' }).click()
  await expect(page.getByText('Loading academic sessions…')).toBeVisible()
  pending.resolve(fail(500, 'INTERNAL'))
  await expect(page.getByRole('heading', { name: 'Unable to load academic sessions' })).toBeVisible()
  response = sessionsPage([], { currentId: null })
  await page.getByRole('button', { name: 'Retry sessions' }).click()
  await expect(page.getByRole('heading', { name: 'No academic sessions' })).toBeVisible()
  expect(calls.some((path) => path.startsWith('/student/results'))).toBe(false)
  response = sessionsPage([history], { currentId: null })
  await page.getByRole('link', { name: 'Dashboard' }).click()
  await page.getByRole('link', { name: 'Results' }).click()
  await expect(page.getByText('No current enrollment.', { exact: false })).toBeVisible()
  await page.getByRole('combobox', { name: 'Academic session' }).selectOption(history._id)
  await expect(page.getByText('Marks: 0/20', { exact: false })).toBeVisible()
  expect(new Set(calls.filter((path) => path.startsWith('/student/results')))).toEqual(
    new Set([`/student/results?sessionId=${history._id}`]),
  )
})

test('session discovery ignores a previous student’s response after account switching', async ({ page }) => {
  const pending = Promise.withResolvers()
  let identity = student
  const newHistory = sessionRow(42, 'New student history')
  const calls = await mockApi(page, {
    '/student/academic-sessions': () => identity === student ? pending.promise : sessionsPage([newHistory], { currentId: null }),
    '/student/results': ok([]),
  }, () => identity)
  await signIn(page)
  await page.getByRole('link', { name: 'Results' }).click()
  await expect.poll(() => calls.some((path) => path.startsWith('/student/academic-sessions'))).toBe(true)
  try {
    await Promise.all([
      page.waitForResponse((response) => response.url() === apiBase + '/auth/logout' && response.ok()),
      signOut(page),
    ])
    await expect(page.getByLabel('Email address')).toBeEnabled()
    identity = { ...student, _id: id(43), name: 'Second student' }
    await logIn(page, 'second-student@school.test', 'synthetic-only-password')
    await page.getByRole('link', { name: 'Results' }).click()
    await expect(page.getByRole('option', { name: /New student history/ })).toBeAttached()
  } finally {
    pending.resolve(sessionsPage())
  }
  await expect(page.getByRole('option', { name: /2027–28/ })).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'Academic session' })).toHaveValue('')
  expect(calls.some((path) => path.startsWith('/student/results'))).toBe(false)
})

test('historical timetable, exams and teacher directory read the selected session', async ({ page }) => {
  const workflows = [['Timetable', 'timetable'], ['Examinations', 'exams'], ['My Teachers', 'teachers']]
  const calls = await mockApi(page, Object.fromEntries(workflows.map(([, path]) => ['/student/' + path, ok([])])))
  await signIn(page)
  for (const [label, path] of workflows) {
    await page.getByRole('link', { name: label, exact: true }).click()
    await expect.poll(() => calls.includes('/student/' + path)).toBe(true)
    await page.getByRole('combobox', { name: 'Academic session' }).selectOption(history._id)
    await expect.poll(() => calls.includes(`/student/${path}?sessionId=${history._id}`)).toBe(true)
  }
})

test('timetable orders periods at mobile width and handles empty schedules', async ({ page }) => {
  const slot = (number, period) => ({ _id: id(number), day: 2, period, room: 'R1', subjectId,
    teacherId: { _id: id(12), name: 'Science teacher' } })
  let response = ok([slot(9, 6), slot(10, 1)])
  await mockApi(page, { '/student/timetable': () => response })
  await signIn(page)
  await page.getByRole('link', { name: 'Timetable' }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('heading', { name: 'Period 1 · Science' })).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: 'Science teacher' })).toHaveText([
    /Period 1/, /Period 6/,
  ])
  expect(await page.locator('html').evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(390)
  response = ok([])
  await page.setViewportSize({ width: 1200, height: 800 })
  await page.getByRole('link', { name: 'Dashboard' }).click()
  await page.getByRole('link', { name: 'Timetable' }).click()
  await expect(page.getByRole('heading', { name: 'No timetable entries' })).toBeVisible()
})

test('exams display permitted metadata and results distinguish absent from earned zero', async ({ page }) => {
  await mockApi(page, {
    '/student/exams': ok([exam, { ...exam, _id: id(13), name: 'Final', published: false, marksObtained: 17 }]),
    '/student/results': ok([result, { ...result, name: 'Quiz', isAbsent: true }]),
  })
  await signIn(page)
  await page.getByRole('link', { name: 'Examinations' }).click()
  await expect(page.getByText('Results pending')).toBeVisible()
  await expect(page.getByText('Results published')).toBeVisible()
  await expect(page.getByRole('article').filter({ hasText: 'Final' })).not.toContainText('17')
  await page.getByRole('link', { name: 'Results' }).click()
  await expect(page.getByText('Marks: 0/20', { exact: false })).toBeVisible()
  await page.getByLabel('Examination', { exact: true }).selectOption('Quiz')
  await expect(page.getByText('Absent · Maximum marks: 20')).toBeVisible()
  await expect(page.getByText('Marks: 0/20', { exact: false })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Final' })).toHaveCount(0)
})

test('rejects a grade based on the unrounded score and renders the corrected result on retry', async ({ page }) => {
  const rounded = { ...result, marksObtained: 89_996, maxMarks: 100_000, percentage: 90, grade: 'A+' }
  let response = ok([{ ...rounded, grade: 'A' }])
  await mockApi(page, { '/student/results': () => response })
  await signIn(page)
  await page.getByRole('link', { name: 'Results' }).click()
  await expect(page.getByRole('alert')).toContainText('unexpected response')
  await expect(page.getByRole('heading', { name: result.name })).toHaveCount(0)

  response = ok([rounded])
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('Marks: 89996/100000 · 90% · Grade A+')).toBeVisible()
})

test('report card prints only the selected student’s published results', async ({ page }) => {
  const absent = { ...result, name: 'Absent paper', isAbsent: true }
  const calls = await mockApi(page, {
    '/student/results': (path) => ok(path.endsWith(history._id)
      ? [{ ...result, name: 'Historical paper' }, absent] : [result]),
  })
  await page.addInitScript(() => {
    globalThis.print = () => { globalThis.document.body.dataset.printRequested = 'true' }
  })
  await signIn(page)
  await page.getByRole('link', { name: 'Results', exact: true }).click()
  await page.getByRole('link', { name: 'View report card' }).click()
  await expect(page.getByRole('heading', { name: student.name })).toBeVisible()
  await expect(page.getByRole('main').getByText(current.name, { exact: true })).toBeVisible()
  expect(calls).toContain(`/student/results?sessionId=${current._id}`)

  await page.getByRole('combobox', { name: 'Academic session' }).selectOption(history._id)
  await expect(page.getByRole('rowheader', { name: 'Historical paper' })).toBeVisible()
  await expect(page.getByRole('rowheader', { name: result.name })).toHaveCount(0)
  await expect(page.getByRole('cell', { name: '0/20' })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Absent (max 20)' })).toBeVisible()
  await page.getByRole('button', { name: 'Print or save as PDF' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-print-requested', 'true')
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByRole('heading', { name: 'SchoolHub student report card' })).toBeVisible()
  await expect(page.getByRole('rowheader', { name: 'Historical paper' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Back to results' })).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'Academic session' })).toHaveCount(0)
  const pdf = await page.pdf()
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
  expect(calls).toContain(`/student/results?sessionId=${history._id}`)
})

test('report card handles denied reads, retry and empty published results', async ({ page }) => {
  const pending = Promise.withResolvers()
  let response = pending.promise
  await mockApi(page, { '/student/results': () => response })
  await signIn(page)
  await page.getByRole('link', { name: 'Results', exact: true }).click()
  await page.getByRole('link', { name: 'View report card' }).click()
  await expect(page.getByText('Loading report card…')).toBeVisible()
  pending.resolve(fail(403, 'FORBIDDEN'))
  await expect(page.getByRole('alert')).toContainText('This request was denied')
  await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toHaveCount(0)
  await expect(page.locator('#student-report-print')).toHaveCount(0)
  response = ok([])
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'No published results for this report card' })).toBeVisible()
})

test('stale attendance cannot replace a newer screen and denied reads clear protected content', async ({ page }) => {
  const old = Promise.withResolvers()
  let response = old.promise
  const calls = await mockApi(page, {
    '/student/attendance': () => response,
    '/student/results': ok([]),
  })
  await signIn(page)
  await page.getByRole('link', { name: 'Attendance' }).click()
  await expect(page.getByText('Loading attendance…')).toBeVisible()
  await expect.poll(() => calls.includes('/student/attendance')).toBe(true)
  await page.getByRole('link', { name: 'Results' }).click()
  await expect(page.getByText('No published results')).toBeVisible()
  response = fail(403, 'FORBIDDEN')
  await page.getByRole('link', { name: 'Attendance' }).click()
  await expect(page.getByRole('alert')).toContainText('This request was denied')
  old.resolve(ok(attendance))
  await expect(page.getByText('50%', { exact: true })).toHaveCount(0)
  response = ok({ ...attendance, percentage: 100 })
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('alert')).toContainText('unexpected response')
  await expect(page.getByRole('table')).toHaveCount(0)
})

test('non-student roles are denied before any student academic read', async ({ page }) => {
  const calls = await mockApi(page, {}, { ...student, role: 'teacher' })
  await signIn(page)
  await expect(page).toHaveURL(/\/teacher\/dashboard/)
  for (const route of ['/student/results', '/student/resources', '/student/report-card', '/student/leave-history']) {
    await page.goto(route)
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  }
  expect(calls.filter((path) => path.startsWith('/student/'))).toEqual([])
})

test('signed-out visitors are redirected before any student academic read', async ({ page }) => {
  const calls = await mockApi(page, {})
  for (const pageName of ['attendance', 'timetable', 'examinations', 'results', 'teachers', 'resources', 'report-card', 'leave-history']) {
    await page.goto(`/student/${pageName}`)
    await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible()
  }
  expect(calls.filter((path) => path.startsWith('/student/'))).toEqual([])
})

const leaveRow = (number, reason, status = 'approved') => ({
  _id: id(number), fromDate: '2027-05-04', toDate: '2027-05-05', reason, status,
})
function leavePage(rows, { page = 1, total = rows.length } = {}) {
  const result = ok(rows)
  return { ...result, body: { ...result.body, pagination: { page, limit: 25, total, totalPages: Math.ceil(total / 25) } } }
}

test('leave history paginates own records and a session change supersedes an obsolete page', async ({ page }) => {
  const old = Promise.withResolvers()
  const started = Promise.withResolvers()
  let delayPage = false
  const calls = await mockApi(page, {
    '/student/attendance': ok(attendance),
    '/student/leaves': (path) => {
      if (path.includes(history._id)) return leavePage([leaveRow(100, 'Historical leave', 'rejected')])
      if (path.includes('page=2')) {
        if (delayPage) {
          started.resolve()
          return old.promise
        }
        return leavePage([leaveRow(101, 'Current page two', 'pending')], { page: 2, total: 26 })
      }
      return leavePage(Array.from({ length: 25 }, (_, i) => ({
        ...leaveRow(110 + i, `Current leave ${i + 1}`), note: 'Internal teacher note', parentId: id(200),
      })), { total: 26 })
    },
  })
  await signIn(page)
  await page.getByRole('link', { name: 'Attendance', exact: true }).click()
  await page.getByRole('link', { name: 'View leave history' }).click()
  await expect(page.getByRole('heading', { name: 'Leave history' })).toBeVisible()
  await expect(page.getByText('2027-05-04').first()).toBeVisible()
  await expect(page.getByText('Internal teacher note')).toHaveCount(0)
  const pagination = page.getByRole('navigation', { name: 'Leave history pages' })
  await pagination.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByText('Current page two')).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Pending', exact: true })).toBeVisible()
  await pagination.getByRole('button', { name: 'Previous page' }).click()
  await expect(page.getByText('Current leave 1', { exact: true })).toBeVisible()
  delayPage = true
  try {
    await pagination.getByRole('button', { name: 'Next page' }).click()
    await started.promise
    await expect(page.getByText('Loading leave history…')).toBeVisible()
    await page.getByRole('combobox', { name: 'Academic session' }).selectOption(history._id)
    await expect(page.getByText('Historical leave')).toBeVisible()
    await expect(page.getByRole('cell', { name: 'Rejected', exact: true })).toBeVisible()
  } finally {
    old.resolve(leavePage([leaveRow(102, 'Obsolete current leave')], { page: 2, total: 26 }))
  }
  await expect(page.getByText('Obsolete current leave')).toHaveCount(0)
  expect(calls).toContain('/student/leaves?page=1&limit=25')
  expect(calls).toContain(`/student/leaves?page=1&limit=25&sessionId=${history._id}`)
  await expect(page.getByRole('button', { name: /approve|reject|create leave/i })).toHaveCount(0)
})

test('leave history shows denied and failed reads, retries, and renders an empty response', async ({ page }) => {
  let response = fail(403, 'FORBIDDEN')
  await mockApi(page, { '/student/attendance': ok(attendance), '/student/leaves': () => response })
  await signIn(page)
  await page.getByRole('link', { name: 'Attendance', exact: true }).click()
  await page.getByRole('link', { name: 'View leave history' }).click()
  const retry = page.getByRole('button', { name: 'Try again' })
  await expect(page.getByRole('alert')).toContainText('This request was denied')
  await expect(page.getByRole('table')).toHaveCount(0)
  response = fail(500, 'INTERNAL')
  await retry.click()
  await expect(page.getByRole('alert')).toContainText('The service could not complete the request')
  response = leavePage([])
  await retry.click()
  await expect(page.getByRole('heading', { name: 'No leave records' })).toBeVisible()
})

test('resources show only safe links and discard late historical responses', async ({ page }) => {
  const sectionId = id(31)
  const teacherId = id(32)
  const subjectId = id(33)
  const sessionId = history._id
  const row = { _id: id(35), title: 'Science worksheet', description: 'Practice questions', sectionId, teacherId, subjectId }
  const delayed = Promise.withResolvers()
  const started = Promise.withResolvers()
  const calls = await mockApi(page, {
    '/student/resources': (path) => {
      if (path.endsWith(sessionId)) { started.resolve(); return delayed.promise }
      return ok([{ ...row, url: 'https://example.test/worksheet' },
        { ...row, _id: id(36), title: 'Unsafe resource', url: 'javascript:alert(1)' }])
    },
    '/student/teachers': ok([{ _id: id(37), sectionId,
      teacherId: { _id: teacherId, name: 'Teacher' }, subjectId: { _id: subjectId, name: 'Science' } }]),
  })
  await signIn(page)
  await page.getByRole('link', { name: 'Resources', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Open Science worksheet (new tab)' })).toHaveAttribute('href', 'https://example.test/worksheet')
  await expect(page.getByRole('link', { name: /Open Unsafe resource/ })).toHaveCount(0)
  await expect(page.getByText('Science', { exact: true }).first()).toBeVisible()
  for (const width of [320, 375, 768, 1440]) {
    await page.setViewportSize({ width, height: 850 })
    expect(await page.locator('html').evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(width)
  }
  const selector = page.getByRole('combobox', { name: 'Academic session' })
  try {
    await selector.selectOption(sessionId)
    await started.promise
    await expect(page.getByRole('heading', { name: row.title })).toHaveCount(0)
    await selector.selectOption(current._id)
    await expect(page.getByRole('heading', { name: row.title })).toBeVisible()
  } finally {
    delayed.resolve(ok([{ ...row, title: 'Historical worksheet' }]))
  }
  await expect(page.getByRole('heading', { name: 'Historical worksheet' })).toHaveCount(0)
  expect(calls).toContain(`/student/resources?sessionId=${sessionId}`)
  await selector.selectOption(sessionId)
  await expect(page.getByRole('heading', { name: 'Historical worksheet' })).toBeVisible()
  await expect(page.getByRole('heading', { name: row.title })).toHaveCount(0)
  expect(calls).toContain(`/student/teachers?sessionId=${sessionId}`)
})

test('student directory handles loading, missing enrollment, empty and populated results', async ({ page }) => {
  const first = Promise.withResolvers()
  const allocation = { _id: id(24), sectionId: id(25), teacherId: { _id: id(26), name: 'Science Teacher' }, subjectId }
  let response = first.promise
  const calls = await mockApi(page, { '/student/teachers': () => response })
  await signIn(page)
  await page.getByRole('link', { name: 'My Teachers' }).click()
  await expect(page.getByText('Loading my teachers…')).toBeVisible()
  first.resolve(fail(404, 'NOT_FOUND'))
  await expect(page.getByRole('alert')).toContainText('current academic enrollment is unavailable')
  const retry = page.getByRole('button', { name: 'Try again' })
  response = ok([{ ...allocation, teacherId: {} }])
  await retry.click()
  await expect(page.getByRole('alert')).toContainText('unexpected response')
  response = ok([])
  await retry.click()
  await expect(page.getByRole('heading', { name: 'No teachers listed' })).toBeVisible()
  response = ok([allocation])
  await page.getByRole('link', { name: 'Dashboard' }).click()
  await page.getByRole('link', { name: 'My Teachers' }).click()
  await expect(page.getByRole('heading', { name: 'Science Teacher' })).toBeVisible()
  await expect(page.getByText('Science', { exact: true })).toBeVisible()
  expect(calls.filter((path) => path.startsWith('/student/teachers')).every((path) => path === '/student/teachers')).toBe(true)
})
