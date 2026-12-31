import { child, childNames, parentEmails, publishedResult } from './fixtures/dashboard-data.js'
import { expect, mockFailure, mockPassword, mockSuccess, test } from './fixtures/mock-api.js'
import { signOut, apiBase, dashboardHeading, logIn, signInButton } from './helpers/portal.js'

const children = '/parent/children'
const path = (id) => children + '/' + id + '/dashboard'
const selector = (page) => page.getByRole('combobox', { name: 'Select child' })
const childHeading = (page, id) => page.getByRole('heading', { name: childNames[id] })

async function signIn(page, email = parentEmails.primary, fromLogin = false) {
  if (!fromLogin) await page.goto('/login')
  await logIn(page, email, mockPassword)
  await expect(dashboardHeading(page, 'parent')).toBeVisible()
}

function assertLinkMount(mock, previousReads = 0) {
  const reads = mock.count(children)
  // The StrictMode development mount can send one additional, cancelled read.
  expect(reads - previousReads).toBeGreaterThanOrEqual(1)
  expect(reads - previousReads).toBeLessThanOrEqual(2)
  return reads
}

function cancelOn(page, endpoint) {
  return page.waitForEvent('requestfailed', {
    predicate: (req) => req.method() === 'GET' && req.url() === apiBase + endpoint,
  })
}

test('lists two authorized children and rejects an unrelated child even with a valid bearer', async ({ page, mock }) => {
  const login = page.waitForResponse((response) => response.url() === apiBase + '/auth/login' && response.ok())
  await signIn(page)
  await expect(childHeading(page, child.a)).toBeVisible()
  await expect(selector(page).getByRole('option')).toHaveCount(3)
  await expect(selector(page)).toHaveValue(child.a)
  await selector(page).selectOption(child.b)
  await expect(childHeading(page, child.b)).toBeVisible()
  await expect(childHeading(page, child.a)).toHaveCount(0)
  expect(mock.count(path(child.a))).toBe(1)
  expect(mock.count(path(child.b))).toBe(1)

  const { data: { accessToken } } = await (await login).json()
  const statuses = await page.evaluate(async ({ url, token }) => {
    const withoutBearer = await globalThis.fetch(url)
    const withBearer = await globalThis.fetch(url, { headers: { Authorization: 'Bearer ' + token } })
    return { anonymous: withoutBearer.status, authorizedParent: withBearer.status, body: await withBearer.json() }
  }, { url: apiBase + path(child.unrelated), token: accessToken })
  expect(statuses).toMatchObject({
    anonymous: 401, authorizedParent: 403, body: { success: false, code: 'FORBIDDEN' },
  })
  expect(statuses.body).not.toHaveProperty('data')
  assertLinkMount(mock)
})

test('automatically selects the only linked child and handles missing enrollment', async ({ page, mock }) => {
  await signIn(page, parentEmails.other)
  await expect(selector(page).getByRole('option')).toHaveCount(2)
  await expect(selector(page)).toHaveValue(child.unrelated)
  await expect(page.getByRole('heading', { name: 'Academic enrollment unavailable' })).toBeVisible()
  await expect(childHeading(page, child.unrelated)).toHaveCount(0)
  expect(mock.count(path(child.unrelated))).toBe(1)
  mock.parent.missingEnrollment.delete(child.unrelated)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(childHeading(page, child.unrelated)).toBeVisible()
  expect(mock.count(path(child.unrelated))).toBe(2)
  assertLinkMount(mock)
})

test('shows the empty linked-child state without a dashboard read', async ({ page, mock }) => {
  await signIn(page, parentEmails.empty)
  await expect(page.getByRole('heading', { name: 'No linked children' })).toBeVisible()
  await expect(selector(page)).toHaveCount(0)
  assertLinkMount(mock)
  expect(mock.calls.filter((call) => call.startsWith(children + '/'))).toEqual([])
})

test('A to B to A ignores a delayed success and failure from obsolete selections', async ({ page, mock }) => {
  const oldA = mock.nextRead(path(child.a), mockSuccess({
    ...mock.parent.dashboard(child.a), name: 'Obsolete first A',
  }), { pause: true })
  const oldB = mock.nextRead(path(child.b), mockFailure(500, 'INTERNAL'), { pause: true })
  const newA = mock.nextRead(path(child.a), mockSuccess({
    ...mock.parent.dashboard(child.a), name: 'Current second A',
  }), { pause: true })

  await signIn(page)
  await oldA.started
  await expect(page.getByText('Loading child dashboard\u2026')).toBeVisible()
  const cancelledA = cancelOn(page, path(child.a))
  await selector(page).selectOption(child.b)
  await Promise.all([cancelledA, oldB.started])
  const cancelledB = cancelOn(page, path(child.b))
  await selector(page).selectOption(child.a)
  await Promise.all([cancelledB, newA.started])
  await expect(page.getByText('Loading child dashboard\u2026')).toBeVisible()
  newA.release()
  await expect(page.getByRole('heading', { name: 'Current second A' })).toBeVisible()

  oldB.release()
  oldA.release()
  await Promise.all([oldA.settled, oldB.settled])
  await expect(page.getByRole('heading', { name: 'Current second A' })).toBeVisible()
  await expect(page.getByText('Obsolete first A')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(mock.count(path(child.a))).toBe(2)
  expect(mock.count(path(child.b))).toBe(1)
  assertLinkMount(mock)
})

test('removes a revoked selected child after 403 and refreshes to the remaining child', async ({ page, mock }) => {
  await signIn(page)
  await expect(childHeading(page, child.a)).toBeVisible()
  const linkReads = assertLinkMount(mock)
  mock.parent.revoke(parentEmails.primary, child.b)
  await selector(page).selectOption(child.b)
  await expect(page.getByRole('heading', { name: 'Child access denied' })).toBeVisible()
  await expect(childHeading(page, child.a)).toHaveCount(0)
  await page.getByRole('button', { name: 'Refresh linked children' }).click()
  await expect(childHeading(page, child.a)).toBeVisible()
  await expect(selector(page)).toHaveValue(child.a)
  await expect(selector(page).getByRole('option', { name: /Synthetic Child B/ })).toHaveCount(0)
  expect(mock.count(children)).toBe(linkReads + 1)
  expect(mock.count(path(child.b))).toBe(1)
  expect(mock.count(path(child.a))).toBe(2)
})

test('shows both loading states and retries each failed read independently', async ({ page, mock }) => {
  const linkRead = mock.nextRead(children, mockFailure(500, 'INTERNAL'), { pause: true, untilCleared: true })
  const dashboardRead = mock.nextRead(path(child.a), mockFailure(500, 'INTERNAL'), { pause: true })
  await signIn(page)
  await linkRead.started
  await expect(page.getByText('Loading linked children\u2026')).toBeVisible()
  expect(mock.count(path(child.a))).toBe(0)
  linkRead.release()
  await expect(page.getByRole('heading', { name: 'Unable to load linked children' })).toBeVisible()
  const linkReads = assertLinkMount(mock)
  linkRead.clear()
  await page.getByRole('button', { name: 'Try again' }).click()
  await dashboardRead.started
  await expect(page.getByText('Loading child dashboard\u2026')).toBeVisible()
  dashboardRead.release()
  await expect(page.getByRole('heading', { name: 'Unable to load child dashboard' })).toBeVisible()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(childHeading(page, child.a)).toBeVisible()
  expect(mock.count(children)).toBe(linkReads + 1)
  expect(mock.count(path(child.a))).toBe(2)
})

test('rejects malformed linked children and dashboard successes without exposing data', async ({ page, mock }) => {
  const invalidLinks = mock.nextRead(children, mockSuccess([
    { studentId: { _id: child.a, name: 'Unverified' } },
  ]), { untilCleared: true })
  mock.nextRead(path(child.a), mockSuccess({ ...mock.parent.dashboard(child.a), latestResult: {} }))
  await signIn(page)
  await expect(page.getByRole('alert')).toContainText('The service returned an unexpected response.')
  await expect(selector(page)).toHaveCount(0)
  expect(mock.count(path(child.a))).toBe(0)
  const linkReads = assertLinkMount(mock)
  invalidLinks.clear()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'Unable to load child dashboard' })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('The service returned an unexpected response.')
  await expect(childHeading(page, child.a)).toHaveCount(0)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(childHeading(page, child.a)).toBeVisible()
  expect(mock.count(children)).toBe(linkReads + 1)
  expect(mock.count(path(child.a))).toBe(2)
})

test('renders null data, then zero values and a subject-less absent result', async ({ page, mock }) => {
  mock.nextRead(path(child.a), mockSuccess({ ...mock.parent.dashboard(child.a), attendancePercent: null }))
  const absent = { ...publishedResult, marksObtained: 0, percentage: 0, isAbsent: true, grade: 'F' }
  delete absent.subject
  mock.nextRead(path(child.b), mockSuccess({
    ...mock.parent.dashboard(child.b), attendancePercent: 0, assignments: 0, latestResult: absent,
  }))
  await signIn(page)
  await expect(page.getByText('Unavailable', { exact: true })).toBeVisible()
  await expect(page.getByText('No published results are available.')).toBeVisible()
  await selector(page).selectOption(child.b)
  await expect(page.getByText('0%', { exact: true })).toBeVisible()
  await expect(page.getByText('0', { exact: true })).toBeVisible()
  await expect(page.getByText('\u20b90.00', { exact: true })).toBeVisible()
  await expect(page.getByText('Absent', { exact: true })).toBeVisible()
  await expect(page.getByText('Grade: F', { exact: true })).toBeVisible()
})

for (const [scenario, email] of [['account change', parentEmails.other], ['same-account reset', parentEmails.primary]]) {
  test('sign-out and ' + scenario + ' clear a pending selection', async ({ page, mock }) => {
    const oldB = mock.nextRead(path(child.b), mockSuccess({
      ...mock.parent.dashboard(child.b), name: 'Prior session child',
    }), { pause: true })
    await signIn(page)
    await expect(childHeading(page, child.a)).toBeVisible()
    const linkReads = assertLinkMount(mock)
    await selector(page).selectOption(child.b)
    await oldB.started
    const cancelled = cancelOn(page, path(child.b))
    await signOut(page)
    await cancelled
    await expect(signInButton(page)).toBeEnabled()
    await expect(selector(page)).toHaveCount(0)
    await signIn(page, email, true)
    const current = email === parentEmails.primary ? child.a : child.unrelated
    await expect(selector(page)).toHaveValue(current)
    oldB.release()
    await oldB.settled
    await expect(page.getByText('Prior session child')).toHaveCount(0)
    assertLinkMount(mock, linkReads)
    expect(mock.count(path(child.b))).toBe(1)
  })
}

test('tab takeover aborts the displaced parent read and resets selection in the new owner', async ({ context, page, mock }) => {
  const oldB = mock.nextRead(path(child.b), mockSuccess({
    ...mock.parent.dashboard(child.b), name: 'Displaced child response',
  }), { pause: true })
  await signIn(page)
  await expect(childHeading(page, child.a)).toBeVisible()
  const linkReads = assertLinkMount(mock)
  await selector(page).selectOption(child.b)
  await oldB.started
  const second = await context.newPage()
  await second.goto('/login')
  const takeover = second.getByRole('button', { name: 'Use this tab' })
  await expect(takeover).toBeVisible()
  const refreshes = mock.count('/auth/refresh')
  const cancelled = cancelOn(page, path(child.b))
  await takeover.click()
  await cancelled
  await expect(childHeading(second, child.a)).toBeVisible()
  await expect(selector(second)).toHaveValue(child.a)
  await expect(page.getByRole('button', { name: 'Use this tab' })).toBeVisible()
  oldB.release()
  await oldB.settled
  await expect(selector(page)).toHaveCount(0)
  await expect(second.getByText('Displaced child response')).toHaveCount(0)
  expect(mock.count('/auth/refresh')).toBe(refreshes + 1)
  assertLinkMount(mock, linkReads)
  expect(mock.count(path(child.b))).toBe(1)
})

test('normal refresh replays the eligible child read without losing selection or reloading links', async ({ page, mock }) => {
  mock.nextRead(path(child.b), mockFailure(401, 'UNAUTHORIZED'))
  await signIn(page)
  await expect(childHeading(page, child.a)).toBeVisible()
  const refreshes = mock.count('/auth/refresh')
  const linkReads = assertLinkMount(mock)
  const release = mock.pauseRefresh()
  await selector(page).selectOption(child.b)
  await expect.poll(() => mock.count('/auth/refresh')).toBe(refreshes + 1)
  await expect(selector(page)).toHaveValue(child.b)
  await expect(page.getByText('Loading child dashboard\u2026')).toBeVisible()
  release()
  await expect(childHeading(page, child.b)).toBeVisible()
  await expect(selector(page)).toHaveValue(child.b)
  expect(mock.count('/auth/refresh')).toBe(refreshes + 1)
  expect(mock.count(children)).toBe(linkReads)
  expect(mock.count(path(child.a))).toBe(1)
  expect(mock.count(path(child.b))).toBe(2)
})

for (const width of [375, 820, 1440]) {
  test('parent dashboard and navigation fit ' + width + 'px without page overflow', async ({ page, mock }) => {
    await page.setViewportSize({ width, height: 900 })
    await signIn(page)
    await expect(childHeading(page, child.a)).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    if (width === 375) await page.getByRole('button', { name: 'Open navigation' }).click()
    const linkReads = assertLinkMount(mock)
    const contextReads = []
    const completed = new Set()
    page.on('request', (request) => {
      if (request.method() === 'GET' && request.url() === apiBase + path(child.a)) contextReads.push(request)
    })
    page.on('requestfinished', (request) => completed.add(request))
    const nav = page.getByRole('navigation', { name: width === 375 ? 'Parent mobile navigation' : 'Parent navigation' })
    await expect(nav.getByRole('link')).toHaveCount(14)
    await expect(nav.getByRole('link', { name: 'Notifications', exact: true })).toHaveAttribute('href', '/parent/notifications')
    await nav.getByRole('link', { name: 'My Children' }).click()
    await expect(page.getByRole('heading', { name: 'My Children' })).toBeVisible()
    await expect(childHeading(page, child.a)).toBeVisible()
    await expect(childHeading(page, child.b)).toBeVisible()
    await expect(selector(page)).toHaveValue(child.a)
    const views = page.getByRole('navigation', { name: 'Child academic views' })
    await expect(views).toBeVisible()
    for (const [label, destination] of [['Attendance', 'attendance'], ['Timetable', 'timetable'], ['Results', 'results']]) {
      await expect(views.getByRole('link', { name: label, exact: true })).toHaveAttribute('href', '/parent/' + destination)
    }
    if (width === 375) await expect(page.getByRole('dialog')).toBeHidden()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    assertLinkMount(mock, linkReads)
    await expect(page.getByRole('region', { name: 'Selected child context' })).toContainText('CH-1')
    // One read must complete. StrictMode may issue a second read only if cleanup cancels it.
    expect([1, 2]).toContain(contextReads.length)
    await expect.poll(() => contextReads.every((request) => completed.has(request) || request.failure())).toBe(true)
    const successful = contextReads.filter((request) => completed.has(request))
    expect(successful).toHaveLength(1)
    expect((await successful[0].response())?.status()).toBe(200)
    for (const request of contextReads.filter((request) => !completed.has(request))) {
      expect(request.failure()?.errorText).toBe('net::ERR_ABORTED')
    }
    expect(mock.count(path(child.b))).toBe(0)
  })
}
