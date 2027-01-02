import { adminDashboard, expect, mockFailure, mockPassword, mockSuccess, test } from './fixtures/mock-api.js'
import { signOut, apiBase, dashboardHeading, logIn, signInButton } from './helpers/portal.js'

const endpoint = '/admin/dashboard'
const loading = 'Loading administrator dashboard…'

async function signIn(page, role = 'admin') {
  await page.goto('/login')
  await logIn(page, role + '@school.test', mockPassword)
  await expect(dashboardHeading(page, role)).toBeVisible()
}

function stat(page, label) {
  return page.getByRole('article').filter({ has: page.getByRole('heading', { name: label, exact: true }) })
}

function waitForCancellation(page) {
  return page.waitForEvent('requestfailed', {
    predicate: (request) => request.method() === 'GET' && request.url() === apiBase + endpoint,
  })
}

function holdObsoleteDashboard(mock) {
  return mock.nextRead(endpoint, mockSuccess({ ...adminDashboard, students: 898 }), { pause: true })
}

test('shows loading, correct counts and safely rendered activity in server order', async ({ page, mock }) => {
  const recent = adminDashboard.recent.map((entry) => ({
    ...entry, reason: 'Synthetic private reason', before: 'Synthetic private snapshot',
  })).reverse()
  const pending = mock.nextRead(endpoint, mockSuccess({ ...adminDashboard, recent }), { pause: true })
  await signIn(page)
  await pending.started
  await expect(page.getByRole('status').filter({ hasText: loading })).toBeVisible()
  await expect(stat(page, 'Active students')).toHaveCount(0)
  pending.release()

  for (const [label, count] of [['Active students', 12], ['Submitted applications', 2], ['Unpaid invoices', 5]]) {
    await expect(stat(page, label).getByText(String(count), { exact: true })).toBeVisible()
  }
  const items = page.getByRole('region', { name: 'Recent activity' }).getByRole('listitem')
  await expect(items).toHaveCount(2)
  for (const [index, entry] of recent.entries()) {
    const item = items.nth(index)
    await expect(item.getByText(entry.actorLabel, { exact: true })).toBeVisible()
    await expect(item.getByText(entry.action, { exact: true })).toBeVisible()
    if (entry.target === null) await expect(item.getByText(/^Target:/)).toHaveCount(0)
    else await expect(item.getByText('Target: ' + entry.target, { exact: true })).toBeVisible()
    await expect(item.locator('time')).toHaveAttribute('datetime', entry.createdAt)
    await expect(item.locator('time')).not.toHaveText(entry.createdAt)
  }
  await expect(page.getByText(/Synthetic private/)).toHaveCount(0)
  expect(mock.count(endpoint)).toBe(1)
})

test('displays zero counts and an empty activity state', async ({ page, mock }) => {
  mock.nextRead(endpoint, mockSuccess({ students: 0, pending: 0, unpaid: 0, recent: [] }))
  await signIn(page)
  for (const label of ['Active students', 'Submitted applications', 'Unpaid invoices']) {
    await expect(stat(page, label).getByText('0', { exact: true })).toBeVisible()
  }
  await expect(page.getByRole('heading', { name: 'No recent activity' })).toBeVisible()
})

for (const [name, response, message] of [
  ['server failure', mockFailure(500, 'INTERNAL'), 'The service could not complete the request.'],
  ['malformed successful dashboard', mockSuccess({ ...adminDashboard, pending: '2' }), 'The service returned an unexpected response.'],
  ['malformed success envelope', { status: 200, body: { success: true } }, 'The service returned an unexpected response.'],
]) {
  test('recovers from ' + name + ' on manual retry', async ({ page, mock }) => {
    mock.nextRead(endpoint, response)
    await signIn(page)
    await expect(page.getByRole('alert')).toContainText(message)
    await expect(stat(page, 'Submitted applications')).toHaveCount(0)
    expect(mock.count(endpoint)).toBe(1)
    const retry = mock.nextRead(endpoint, mockSuccess(adminDashboard), { pause: true })
    await page.getByRole('button', { name: 'Try again' }).click()
    await retry.started
    await expect(page.getByRole('status').filter({ hasText: loading })).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
    retry.release()
    await expect(stat(page, 'Submitted applications').getByText('2', { exact: true })).toBeVisible()
    expect(mock.count(endpoint)).toBe(2)
  })
}

test('denies a non-admin without requesting dashboard data', async ({ page, mock }) => {
  await signIn(page, 'teacher')
  await page.goto(endpoint)
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  expect(mock.count(endpoint)).toBe(0)
})

test('cancels a pending read on logout and shows fresh data after a new session', async ({ page, mock }) => {
  const obsolete = holdObsoleteDashboard(mock)
  await signIn(page)
  await obsolete.started
  const cancelled = waitForCancellation(page)
  await signOut(page)
  await cancelled
  await expect(signInButton(page)).toBeEnabled()
  await expect(dashboardHeading(page, 'admin')).toHaveCount(0)
  await logIn(page, 'admin@school.test', mockPassword)
  await expect(stat(page, 'Active students').getByText('12', { exact: true })).toBeVisible()
  obsolete.release()
  await obsolete.settled
  await expect(page.getByText('898', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(mock.count(endpoint)).toBe(2)
})

test('discards the first tab pending read after session takeover', async ({ context, page, mock }) => {
  const obsolete = holdObsoleteDashboard(mock)
  await signIn(page)
  await obsolete.started
  const second = await context.newPage()
  await second.goto('/login')
  const cancelled = waitForCancellation(page)
  await second.getByRole('button', { name: 'Use this tab' }).click()
  await cancelled
  await expect(page.getByRole('button', { name: 'Use this tab' })).toBeVisible()
  await expect(dashboardHeading(page, 'admin')).toHaveCount(0)
  await expect(stat(second, 'Active students').getByText('12', { exact: true })).toBeVisible()
  obsolete.release()
  await obsolete.settled
  await expect(second.getByText('898', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(mock.count(endpoint)).toBe(2)
})

test('cancels a read on unmount and ignores it after returning', async ({ page, mock }) => {
  const obsolete = holdObsoleteDashboard(mock)
  await page.route((url) => url.pathname === '/api/v1/admin/enrollments', (route) =>
    route.fulfill({ json: { success: true, data: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 0 } } }))
  await signIn(page)
  await obsolete.started
  const cancelled = waitForCancellation(page)
  await page.getByRole('link', { name: 'Enrollments' }).click()
  await cancelled
  await expect(page.getByRole('table', { name: 'Enrollments' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Pagination' })).toContainText('0 items')
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
  await expect(stat(page, 'Active students').getByText('12', { exact: true })).toBeVisible()
  obsolete.release()
  await obsolete.settled
  await expect(page.getByText('898', { exact: true })).toHaveCount(0)
  expect(mock.count(endpoint)).toBe(2)
})

test('fits long audit text and the existing navigation on a phone', async ({ page, mock }) => {
  await page.setViewportSize({ width: 375, height: 850 })
  const action = 'audit-action'.repeat(24)
  mock.nextRead(endpoint, mockSuccess({ ...adminDashboard, recent: [{ ...adminDashboard.recent[0], action }] }))
  await signIn(page)
  await expect(page.getByText(action, { exact: true })).toBeVisible()
  const cards = await page.getByRole('article').all()
  expect(cards).toHaveLength(3)
  const positions = await Promise.all(cards.map((card) => card.boundingBox()))
  expect(new Set(positions.map(({ x }) => x)).size).toBe(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await page.getByRole('button', { name: 'Open navigation' }).click()
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByRole('link')).toHaveCount(18)
  await expect(drawer.getByRole('link', { name: 'Admissions', exact: true })).toHaveAttribute('href', '/admin/workflows/applications')
  await expect(drawer.getByRole('link', { name: 'Finance', exact: true })).toHaveAttribute('href', '/admin/workflows/invoices')
  await expect(drawer.getByRole('link', { name: 'Announcements', exact: true })).toHaveAttribute('href', '/admin/announcements')
  await expect(drawer.getByRole('link', { name: 'Knowledge Management', exact: true })).toHaveAttribute('href', '/admin/knowledge')
  await expect(drawer.getByRole('link', { name: 'Content management', exact: true })).toHaveAttribute('href', '/admin/cms/pages')
  await expect(drawer.getByRole('link', { name: 'Audit logs', exact: true })).toHaveAttribute('href', '/admin/audit-logs')
  await expect(drawer.getByRole('link', { name: 'Enquiries', exact: true })).toHaveAttribute('href', '/admin/enquiries')
  await expect(drawer.getByRole('link', { name: 'Accounts', exact: true })).toHaveAttribute('href', '/admin/users')
  await expect(drawer.getByRole('link', { name: 'Parent links', exact: true })).toHaveAttribute('href', '/admin/parent-links')
  await expect(drawer.getByRole('link', { name: 'Dashboard', exact: true })).toHaveAttribute('aria-current', 'page')
})

test('Admin tools and sidebar link to Enquiries and preserve access to existing workflows', async ({ page, mock }) => {
  await page.route((url) => [
    '/api/v1/admin/enquiries', '/api/v1/admin/cms/pages', '/api/v1/admin/cms/settings',
    '/api/v1/admin/audit-logs', '/api/v1/admin/fee-structures',
  ].includes(url.pathname), (route) => route.fulfill({ json: {
    success: true, data: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 0 },
  } }))
  await signIn(page)
  const tools = page.getByRole('navigation', { name: 'Administration tools' })
  expect(mock.count('/auth/me')).toBe(1)
  const sidebar = page.getByRole('navigation', { name: 'Administrator navigation', exact: true })
  for (const [label, href] of [
    ['Accounts', '/admin/users'], ['Parent links', '/admin/parent-links'], ['Sessions', '/admin/academics/sessions'],
  ]) {
    await expect(sidebar.getByRole('link', { name: label, exact: true })).toHaveAttribute('href', href)
  }
  await tools.getByRole('link', { name: 'Enquiries' }).click()
  const enquiryLink = sidebar.getByRole('link', { name: 'Enquiries' })
  await expect(page.getByRole('heading', { name: 'Enquiries', exact: true })).toBeVisible()
  await expect(enquiryLink).toHaveAttribute('aria-current', 'page')
  await page.goBack()
  await expect(dashboardHeading(page, 'admin')).toBeVisible()
  await expect(enquiryLink).not.toHaveAttribute('aria-current', 'page')
  await enquiryLink.click()
  await expect(page).toHaveURL(/\/admin\/enquiries$/)
  await expect(enquiryLink).toHaveAttribute('aria-current', 'page')
  await page.goBack()

  for (const [label, heading, href] of [
    ['Audit logs', 'Audit logs', '/admin/audit-logs'], ['Content management', 'Pages', '/admin/cms/pages'],
  ]) {
    const link = sidebar.getByRole('link', { name: label, exact: true })
    await expect(link).toHaveAttribute('href', href)
    await link.click()
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
    await expect(link).toHaveAttribute('aria-current', 'page')
    await page.goBack()
    await expect(link).not.toHaveAttribute('aria-current', 'page')
  }

  for (const [label, heading] of [
    ['Audit logs', 'Audit logs'], ['Fees and admissions', 'Fee structures'], ['Content management', 'Pages'],
  ]) {
    await tools.getByRole('link', { name: label }).click()
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
    if (label !== 'Content management') await page.goBack()
  }
  await page.getByRole('navigation', { name: 'CMS collections' }).getByRole('link', { name: 'Settings' }).click()
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('link', { name: 'Settings', exact: true })).toHaveCount(0)
})
