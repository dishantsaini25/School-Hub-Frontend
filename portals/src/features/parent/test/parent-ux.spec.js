import { child, childNames, parentEmails, publishedResult } from '../../../../e2e/fixtures/dashboard-data.js'
import { expect, mockPassword, mockSuccess, test } from '../../../../e2e/fixtures/mock-api.js'
import { apiBase, logIn, portalOrigin } from '../../../../e2e/helpers/portal.js'

const path = (id) => '/parent/children/' + id + '/dashboard'
const dashboard = (mock, id) => ({ ...mock.parent.dashboard(id), rollNo: id === child.a ? 'A-011' : 'B-022',
  section: id === child.a ? 'Section A' : 'Section B', attendancePercent: null, assignments: 0 })
const choice = (page) => page.getByRole('combobox', { name: 'Select child' })
const context = (page) => page.getByRole('region', { name: 'Selected child context' })
const invoiceId = '300000000000000000000004'

async function signIn(page) {
  await page.goto('/login')
  await logIn(page, parentEmails.primary, mockPassword)
  await expect(page.getByRole('heading', { name: 'Parent dashboard' })).toBeVisible()
}

async function mockReads(page) {
  const pattern = /^\/(?:parent\/children\/([a-f0-9]{24})\/(attendance|results|progress|timetable|assignments|leaves|invoices)|parent\/payments)$/
  const statusPath = '/api/v1/payments/invoices/' + invoiceId + '/status'
  await page.route((url) => url.origin === new URL(apiBase).origin &&
    (pattern.test(url.pathname.slice('/api/v1'.length)) || url.pathname === statusPath),
    async (route) => {
      const request = route.request()
      const headers = { 'Access-Control-Allow-Origin': portalOrigin, 'Access-Control-Allow-Headers': 'Authorization',
        'Access-Control-Allow-Methods': 'GET, OPTIONS' }
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
      expect(request.method()).toBe('GET')
      expect(request.headers().authorization).toMatch(/^Bearer /)
      const { pathname } = new URL(request.url())
      if (pathname === statusPath) {
        return route.fulfill({ headers, json: { success: true, message: 'OK',
          data: { invoiceId, amountPaise: 40_001, currency: 'INR', state: 'none', paymentId: null } } })
      }
      const [, id, endpoint] = pattern.exec(pathname.slice('/api/v1'.length))
      const exam = { ...publishedResult, name: 'Published mathematics examination' }
      const data = {
        attendance: { percentage: null, days: 0, records: [
          { _id: '300000000000000000000001', studentId: id, date: '2028-02-01', period: 3, status: 'late' },
        ] },
        timetable: [{ _id: '300000000000000000000002', day: 2, period: 1, subjectId: null, teacherId: null, room: 'Room A' }],
        results: [exam],
        progress: { monthly: [{ month: '2028-02', percentage: 0 }], results: [exam] },
        assignments: [{ _id: '300000000000000000000003', title: 'Reading', description: 'Read chapter one.',
          maxMarks: 10, dueDate: '2028-02-01', status: 'published', submission: null }],
        invoices: [{ _id: invoiceId, studentId: id, head: 'Tuition', amountPaise: 40_001,
          archived: false, paid: false, dueDate: '2028-02-01' }],
        leaves: [],
      }[endpoint] ?? []
      await route.fulfill({ headers, json: { success: true, message: 'OK', data } })
    })
}

async function navigate(page, label, width = 1440) {
  if (width < 768) await page.getByRole('button', { name: 'Open navigation' }).click()
  const nav = page.getByRole('navigation', { name: width < 768 ? 'Parent mobile navigation' : 'Parent navigation' })
  await nav.getByRole('link', { name: label, exact: true }).click()
}

async function noOverflow(page) {
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
}

for (const width of [320, 375, 768, 1440]) {
  test('child context and affected workflows fit at ' + width + 'px', async ({ page, mock }) => {
    await page.setViewportSize({ width, height: 900 })
    await mockReads(page)
    mock.nextRead(path(child.a), mockSuccess(dashboard(mock, child.a)), { untilCleared: true })
    mock.nextRead(path(child.b), mockSuccess(dashboard(mock, child.b)), { untilCleared: true })
    await signIn(page)
    await expect(context(page)).toContainText('A-011')
    const quickActions = page.getByRole('navigation', { name: 'Child dashboard quick actions' })
    await expect(quickActions.getByRole('link')).toHaveCount(6)
    await expect(page.getByRole('article').filter({ hasText: 'Published assignments' })).toContainText('0')
    await expect(page.getByText('Unavailable', { exact: true })).toBeVisible()
    await expect(page.getByText('Unpaid active invoices for this child. Archived invoices are excluded.')).toBeVisible()
    await noOverflow(page)

    await navigate(page, 'My Children', width)
    await expect(page.getByRole('list', { name: 'Linked children' })).toBeVisible()
    await choice(page).focus()
    await expect(choice(page)).toBeFocused()
    await choice(page).selectOption(child.b)
    const selected = page.getByRole('list', { name: 'Linked children' }).getByRole('listitem')
      .filter({ has: page.getByText('Selected', { exact: true }) })
    await expect(selected).toContainText(childNames[child.b])
    await expect(context(page)).toContainText('B-022')
    await noOverflow(page)

    for (const [label, visibleText] of [
      ['Attendance', 'Recorded days'], ['Timetable', 'Period 1 · Subject unavailable'],
      ['Results', 'Published mathematics examination'], ['Academic Progress', '2028-02'],
      ['Assignments', 'Reading'], ['Fees and Payments', 'Active outstanding'], ['Leave Requests', 'Apply for leave'],
    ]) {
      await navigate(page, label, width)
      await expect(choice(page)).toHaveValue(child.b)
      await expect(context(page)).toContainText('B-022')
      await expect(context(page)).not.toContainText('A-011')
      await expect(page.getByRole('main').getByText(visibleText, { exact: true }).first()).toBeVisible()
      await noOverflow(page)
      if (label === 'Attendance') {
        await expect(page.getByText('Unavailable', { exact: true })).toBeVisible()
        const table = page.getByRole('table', { name: 'Attendance records' })
        await expect(table.getByRole('row', { name: /2028-02-01/ })).toContainText('Late')
        await page.getByLabel('Status', { exact: true }).selectOption('absent')
        await expect(table.getByRole('heading', { name: 'No matching records' })).toBeVisible()
        await page.getByRole('button', { name: 'Clear filters' }).click()
        await expect(table.getByRole('row', { name: /2028-02-01/ })).toBeVisible()
      }
      if (label === 'Results') {
        const table = page.getByRole('region', { name: 'Published examination results' })
        await table.focus()
        await expect(table).toBeFocused()
        if (width < 768) {
          expect(await table.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
          await page.keyboard.press('ArrowRight')
          await expect.poll(() => table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
        }
      }
      if (label === 'Fees and Payments') {
        await page.getByRole('button', { name: 'View invoice for Tuition' }).click()
        const dialog = page.getByRole('dialog', { name: 'Invoice details' })
        await expect(dialog.getByText('₹400.01', { exact: true })).toBeVisible()
        await expect(dialog.getByText('Checkout is currently unavailable.')).toBeVisible()
        await noOverflow(page)
        await dialog.getByRole('button', { name: 'Close dialog' }).click()
      }
    }
    await navigate(page, 'Receipts', width)
    await expect(choice(page)).toHaveCount(0)
    await expect(context(page)).toHaveCount(0)
    await expect(page.getByText(/payments made by your account/)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'No receipt candidates' })).toBeVisible()
    await noOverflow(page)
  })
}

test('obsolete academic context is removed on child switch and its late response is ignored', async ({ page, mock }) => {
  await mockReads(page)
  await signIn(page)
  await expect(context(page)).toContainText(childNames[child.a])
  const obsolete = mock.nextRead(path(child.a), mockSuccess({ ...dashboard(mock, child.a), rollNo: 'Old context' }), { pause: true })
  try {
    await navigate(page, 'Attendance')
    await obsolete.started
    await expect(context(page)).toContainText('Loading academic details')
    await choice(page).selectOption(child.b)
    await expect(context(page)).toContainText(childNames[child.b])
    await expect(context(page)).not.toContainText(childNames[child.a])
    obsolete.release()
    await obsolete.settled
    await expect(context(page)).toContainText(childNames[child.b])
    await expect(context(page)).not.toContainText('Old context')
  } finally { obsolete.release() }
})
