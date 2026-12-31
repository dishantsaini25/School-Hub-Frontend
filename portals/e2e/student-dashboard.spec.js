import { publishedResult, studentDashboard } from './fixtures/dashboard-data.js'
import { expect, mockFailure, mockPassword, mockSuccess, test } from './fixtures/mock-api.js'
import { signOut, apiBase, dashboardHeading, logIn, portalOrigin, signInButton } from './helpers/portal.js'

const endpoint = '/student/dashboard'
const mountResponse = { untilCleared: true }

async function academicRead(page, path, reply) {
  await page.route((url) => url.href === apiBase + path, (route) => {
    const headers = { 'Access-Control-Allow-Origin': portalOrigin, 'Access-Control-Allow-Headers': 'Authorization' }
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    expect(request.method()).toBe('GET')
    expect(request.headers().authorization).toMatch(/^Bearer /)
    return route.fulfill({ status: reply.status, json: reply.body, headers })
  })
}

function mockCurrentSession(page) {
  const currentSessionId = 'a'.repeat(24)
  return academicRead(page, '/student/academic-sessions?page=1&limit=25', mockSuccess({
    currentSessionId,
    sessions: [{ _id: currentSessionId, name: '2026–2027', startDate: '2026-04-01', endDate: '2027-03-31', isCurrent: true }],
    pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
  }))
}

function assertSingleMount(mock) {
  const reads = mock.count(endpoint)
  expect(reads).toBeGreaterThanOrEqual(1)
  // The StrictMode development mount can send one additional, cancelled read.
  expect(reads).toBeLessThanOrEqual(2)
  return reads
}

async function signIn(page) {
  await page.goto('/login')
  await logIn(page, 'student@school.test', mockPassword)
  await expect(dashboardHeading(page, 'student')).toBeVisible()
}

function card(page, title) {
  return page.getByRole('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
}

test('loads the student dashboard and retries a server failure once', async ({ page, mock }) => {
  const first = mock.nextRead(endpoint, mockFailure(500, 'INTERNAL'), { pause: true, ...mountResponse })
  await signIn(page)
  await first.started
  await expect(page.getByText('Loading your student dashboard\u2026')).toBeVisible()
  first.release()
  await expect(page.getByRole('alert')).toContainText('The service could not complete the request.')
  const reads = assertSingleMount(mock)
  first.clear()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('Welcome, Mock Student.')).toBeVisible()
  await expect(card(page, 'Section')).toContainText('Grade 8 \u00b7 A')
  await expect(card(page, 'Roll number')).toContainText('S-008')
  await expect(card(page, 'Attendance')).toContainText('92.5%')
  await expect(card(page, 'Assignments').getByText('3', { exact: true })).toBeVisible()
  expect(mock.count(endpoint)).toBe(reads + 1)
})

test('shows unavailable attendance and no published result', async ({ page, mock }) => {
  mock.nextRead(endpoint, mockSuccess({ ...studentDashboard, attendancePercent: null }), mountResponse)
  await signIn(page)
  await expect(card(page, 'Attendance')).toContainText('No data')
  await expect(page.getByRole('heading', { name: 'No published results yet' })).toBeVisible()
})

test('renders zero attendance, assignments and marks in a backend-shaped result', async ({ page, mock }) => {
  mock.nextRead(endpoint, mockSuccess({
    ...studentDashboard,
    attendancePercent: 0,
    assignments: 0,
    latestResult: { ...publishedResult, marksObtained: 0, percentage: 0, grade: 'F' },
  }), mountResponse)
  await signIn(page)
  await expect(card(page, 'Attendance').getByText('0%', { exact: true })).toBeVisible()
  await expect(card(page, 'Assignments').getByText('0', { exact: true })).toBeVisible()
  await expect(page.getByText('Published midterm')).toBeVisible()
  await expect(page.getByText('Science \u00b7 0/50 \u00b7 0% \u00b7 Grade F')).toBeVisible()
})

test('renders a backend-valid published result when subject is omitted', async ({ page, mock }) => {
  const latestResult = { ...publishedResult }
  delete latestResult.subject
  mock.nextRead(endpoint, mockSuccess({ ...studentDashboard, latestResult }), mountResponse)
  await signIn(page)
  await expect(page.getByText('Published midterm')).toBeVisible()
  await expect(page.locator('main')).toContainText('Grade A+')
})

test('explicitly identifies an absent published result', async ({ page, mock }) => {
  const latestResult = { ...publishedResult, isAbsent: true, marksObtained: 0, percentage: 0, grade: 'F' }
  mock.nextRead(endpoint, mockSuccess({ ...studentDashboard, latestResult }), mountResponse)
  await signIn(page)
  await expect(page.getByRole('heading', { name: 'Latest published result' })).toBeVisible()
  await expect(page.getByText('Absent', { exact: true })).toBeVisible()
})

test('rejects a malformed success and recovers on retry', async ({ page, mock }) => {
  const malformed = mock.nextRead(endpoint, mockSuccess({ ...studentDashboard, assignments: '3' }), mountResponse)
  await signIn(page)
  await expect(page.getByRole('alert')).toContainText('The service returned an unexpected response.')
  await expect(page.getByText('Welcome, Mock Student.')).toHaveCount(0)
  const reads = assertSingleMount(mock)
  malformed.clear()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('Welcome, Mock Student.')).toBeVisible()
  expect(mock.count(endpoint)).toBe(reads + 1)
})

test('rejects inconsistent published marks and renders the corrected dashboard result on retry', async ({ page, mock }) => {
  const latestResult = { ...publishedResult, marksObtained: 10, maxMarks: 20 }
  const malformed = mock.nextRead(endpoint, mockSuccess({
    ...studentDashboard, latestResult: { ...latestResult, percentage: 100, grade: 'A+' },
  }), mountResponse)
  await signIn(page)
  await expect(page.getByRole('alert')).toContainText('unexpected response')
  await expect(page.getByText(latestResult.name)).toHaveCount(0)

  malformed.clear()
  mock.nextRead(endpoint, mockSuccess({
    ...studentDashboard, latestResult: { ...latestResult, percentage: 50, grade: 'C' },
  }))
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('Science · 10/20 · 50% · Grade C')).toBeVisible()
})

test('cancels an obsolete dashboard read when navigating away and back', async ({ page, mock }) => {
  await mockCurrentSession(page)
  await academicRead(page, '/student/attendance', mockFailure(404, 'NOT_FOUND'))
  const first = mock.nextRead(endpoint, mockSuccess({ ...studentDashboard, name: 'Obsolete student' }), { pause: true, ...mountResponse })
  await signIn(page)
  await first.started
  await expect(page.getByText('Loading your student dashboard\u2026')).toBeVisible()
  const reads = assertSingleMount(mock)
  const cancelled = page.waitForEvent('requestfailed', {
    predicate: (req) => req.method() === 'GET' && req.url() === apiBase + endpoint,
  })
  const attendance = page.getByRole('link', { name: 'Attendance' })
  await attendance.focus()
  await expect(attendance).toBeFocused()
  await page.keyboard.press('Enter')
  await cancelled
  await expect(page.getByRole('heading', { name: 'Attendance' })).toBeVisible()
  await expect(attendance).toHaveAttribute('aria-current', 'page')
  await expect(page.getByText('Your current academic enrollment is unavailable.')).toBeVisible()
  expect(mock.count(endpoint)).toBe(reads)
  first.clear()
  await page.getByRole('link', { name: 'Dashboard' }).click()
  await expect(page.getByText('Welcome, Mock Student.')).toBeVisible()
  first.release()
  await first.settled
  await expect(page.getByText('Obsolete student')).toHaveCount(0)
  const nextReads = mock.count(endpoint) - reads
  expect(nextReads).toBeGreaterThanOrEqual(1)
  expect(nextReads).toBeLessThanOrEqual(2)

  await page.goto('/teacher/classes')
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  expect(mock.count('/teacher/classes')).toBe(0)
})

test('clears a loaded student dashboard across sign-out and a new session', async ({ page, mock }) => {
  await signIn(page)
  await expect(page.getByText('Welcome, Mock Student.')).toBeVisible()
  const next = mock.nextRead(endpoint, mockSuccess({
    ...studentDashboard, name: 'Current student session',
  }), { pause: true, ...mountResponse })
  await signOut(page)
  await expect(signInButton(page)).toBeEnabled()
  await expect(dashboardHeading(page, 'student')).toHaveCount(0)
  await logIn(page, 'student@school.test', mockPassword)
  await next.started
  await expect(page.getByText('Loading your student dashboard\u2026')).toBeVisible()
  await expect(page.getByText('Welcome, Mock Student.')).toHaveCount(0)
  next.release()
  await expect(page.getByText('Welcome, Current student session.')).toBeVisible()
  expect(mock.count('/auth/logout')).toBe(1)
})

for (const [width, columns] of [[375, 1], [820, 2], [1440, 4]]) {
  test('lays out the student dashboard at ' + width + 'px', async ({ page, mock }) => {
    if (width === 375) {
      await mockCurrentSession(page)
      await academicRead(page, '/student/exams', mockSuccess([]))
    }
    await page.setViewportSize({ width, height: 900 })
    await signIn(page)
    await expect(card(page, 'Section')).toBeVisible()
    const cards = await Promise.all(['Section', 'Roll number', 'Attendance', 'Assignments'].map((title) => card(page, title).boundingBox()))
    expect(new Set(cards.map(({ x }) => x)).size).toBe(columns)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    const reads = assertSingleMount(mock)
    if (width === 375) {
      await page.getByRole('button', { name: 'Open navigation' }).click()
      const menu = page.getByRole('dialog')
      await expect(menu.getByRole('link', { name: 'My Teachers' })).toBeVisible()
      await menu.getByRole('link', { name: 'Examinations' }).click()
      await expect(menu).toBeHidden()
      await expect(page.getByRole('heading', { name: 'Examinations', exact: true })).toBeVisible()
      await expect(page.getByRole('combobox', { name: 'Academic session' })).toBeEnabled()
      expect(mock.count(endpoint)).toBe(reads)
    }
  })
}
