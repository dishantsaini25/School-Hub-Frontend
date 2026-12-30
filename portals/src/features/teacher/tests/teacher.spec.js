import { expect, mockPassword, test as authTest } from '../../../../e2e/fixtures/mock-api.js'
import { apiBase, dashboardHeading, logIn, portalOrigin } from '../../../../e2e/helpers/portal.js'
import { classesResponses, dashboardResponses, workflowSuccess } from './response-fixtures.js'

const headers = {
  'Access-Control-Allow-Origin': portalOrigin,
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
}

const test = authTest.extend({
  teacher: async ({ page, mock }, use) => {
    const replies = { dashboard: dashboardResponses.nonzero, classes: classesResponses.assigned,
      exams: workflowSuccess([]), marks: workflowSuccess([]) }
    const calls = { dashboard: 0, classes: 0, exams: 0, marks: 0 }
    const authResponses = [apiBase + '/auth/login', apiBase + '/auth/refresh']

    // Page routes handle these two reads. The existing context fixture owns auth and all other traffic.
    async function attach(tab) {
      let issuedToken
      tab.on('response', (response) => {
        if (response.status() === 200 && response.request().method() === 'POST' && authResponses.includes(response.url())) {
          issuedToken = response.json().then(({ data }) => data?.accessToken, () => undefined)
        }
      })

      for (const resource of Object.keys(replies)) {
        await tab.route(apiBase + '/teacher/' + resource, async (route) => {
          const request = route.request()
          if (request.method() === 'OPTIONS') {
            await route.fulfill({ status: 204, headers })
            return
          }

          expect(request.method()).toBe('GET')
          const token = await issuedToken
          const bearer = await request.headerValue('authorization')
          expect(Boolean(token) && bearer === `Bearer ${token}`, 'Teacher read uses the bearer issued to this tab').toBe(true)
          calls[resource] += 1
          const selected = replies[resource]
          const response = typeof selected === 'function' ? await selected(calls[resource]) : selected
          if (request.failure()) return

          if (response === 'network-failure') {
            await route.abort('failed')
          } else {
            await route.fulfill({ status: response.status, json: response.body, headers })
          }
        })
      }
    }

    await attach(page)
    await use({ replies, calls, attach, auth: mock })
  },
})

async function signIn(page, role = 'teacher') {
  await page.goto('/login')
  await logIn(page, role + '@school.test', mockPassword)
  await expect(page).toHaveURL(new RegExp('/' + role + '/dashboard$'))
}

function card(page, title) {
  return page.getByRole('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
}

function holdDashboardRead(teacher) {
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  teacher.replies.dashboard = async (attempt) => {
    if (attempt !== 1) return dashboardResponses.nonzero
    started.resolve()
    await release.promise
    return dashboardResponses.zero
  }
  return { started: started.promise, release: release.resolve }
}

function dashboardCancellation(page) {
  return page.waitForEvent('requestfailed', {
    predicate: (request) => request.method() === 'GET' && request.url() === apiBase + '/teacher/dashboard',
  })
}

test('renders the server counts, repeated allocations, classes and verified profile', async ({ page, teacher }) => {
  await signIn(page)
  await expect(page.getByRole('heading', { name: 'Welcome, Mock teacher.' })).toBeVisible()
  for (const [title, value] of [['Subject allocations', '3'], ['Pending leave requests', '2'], ['Active assignments', '7']]) {
    await expect(card(page, title).getByText(value, { exact: true })).toBeVisible()
  }
  const rows = page.getByRole('table', { name: 'Assigned sections and subjects' })
  await expect(rows.getByRole('rowheader', { name: 'Section Cedar' })).toHaveCount(2)
  await expect(rows.getByRole('cell', { name: 'Science', exact: true })).toHaveCount(2)

  await page.getByRole('link', { name: 'Open My Classes' }).click()
  await expect(page.getByRole('heading', { name: 'My Classes', exact: true })).toBeVisible()
  await expect(page.getByRole('rowheader', { name: 'Section Maple' })).toBeVisible()
  expect(teacher.calls.dashboard).toBe(1)
  expect(teacher.calls.classes).toBe(2)

  await page.goto('/teacher/profile')
  await expect(page.getByRole('heading', { name: 'Profile', exact: true })).toBeVisible()
  await expect(page.locator('main dd').first()).toHaveText('Mock teacher')
  await expect(page.locator('main dd').last()).toHaveText('teacher')
  await expect(page.locator('main')).not.toContainText('mock-teacher')
  expect(teacher.calls.classes).toBe(2)
})

test('renders successful zero counts and an empty allocation list', async ({ page, teacher }) => {
  teacher.replies.dashboard = dashboardResponses.zero
  teacher.replies.classes = classesResponses.empty
  await signIn(page)
  for (const title of ['Subject allocations', 'Pending leave requests', 'Active assignments']) {
    await expect(card(page, title).getByText('0', { exact: true })).toBeVisible()
  }
  await expect(page.getByText('No subject allocations', { exact: true })).toBeVisible()
})

test('retries a failed dashboard read without reloading successful allocations', async ({ page, teacher }) => {
  teacher.replies.dashboard = dashboardResponses.serverFailure
  await signIn(page)
  await expect(page.getByRole('heading', { name: 'Unable to load dashboard statistics' })).toBeVisible()
  await expect(page.getByRole('rowheader', { name: 'Section Maple' })).toBeVisible()
  await expect(card(page, 'Active assignments')).toHaveCount(0)

  teacher.replies.dashboard = dashboardResponses.nonzero
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(card(page, 'Active assignments').getByText('7', { exact: true })).toBeVisible()
  expect(teacher.calls.classes).toBe(1)
})

test('retries a classes network failure without changing the dashboard counts', async ({ page, teacher }) => {
  teacher.replies.classes = 'network-failure'
  await signIn(page)
  await expect(page.getByText('Check your connection and try again.')).toBeVisible()
  await expect(card(page, 'Active assignments').getByText('7', { exact: true })).toBeVisible()

  teacher.replies.classes = classesResponses.defensiveReferences
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('rowheader', { name: 'Section unavailable' })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Subject unavailable' })).toBeVisible()
  await expect(page.getByRole('rowheader', { name: 'Section Maple' })).toBeVisible()
  expect(teacher.calls.dashboard).toBe(1)
})

test('shows permission denial and a neutral retryable message for a 404', async ({ page, teacher }) => {
  teacher.replies.dashboard = dashboardResponses.forbidden
  teacher.replies.classes = classesResponses.noCurrentSession
  await signIn(page)
  await expect(page.getByRole('heading', { name: 'Access denied', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Teacher data unavailable' })).toBeVisible()
  await expect(page.getByText('Please check whether a current academic session is configured and try again.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(1)
  await expect(card(page, 'Active assignments')).toHaveCount(0)

  teacher.replies.classes = classesResponses.assigned
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('rowheader', { name: 'Section Maple' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Access denied', exact: true })).toBeVisible()
  expect(teacher.calls).toEqual({ dashboard: 1, classes: 2, exams: 0, marks: 0 })
})

test('handles malformed responses as errors without rendering false empty data', async ({ page, teacher }) => {
  teacher.replies.dashboard = dashboardResponses.missingCount
  teacher.replies.classes = classesResponses.malformedPayload
  await signIn(page)
  await expect(page.getByText('The service returned unexpected data. Try again.')).toHaveCount(2)
  await expect(card(page, 'Subject allocations')).toHaveCount(0)
  await expect(page.getByText('No subject allocations', { exact: true })).toHaveCount(0)
})

test('protects teacher pages when signed out or signed in with the wrong role', async ({ page, teacher }) => {
  await page.goto('/teacher/attendance')
  await expect(page).toHaveURL(/\/login$/)
  await signIn(page, 'student')
  await page.goto('/teacher/dashboard')
  await expect(page).toHaveURL(/\/forbidden$/)
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  expect(teacher.calls).toEqual({ dashboard: 0, classes: 0, exams: 0, marks: 0 })
})

test('renders each guarded communication page and preserves the unknown-route page', async ({ page, teacher }) => {
  await signIn(page)
  await expect(card(page, 'Subject allocations').getByText('3', { exact: true })).toBeVisible()
  await expect(card(page, 'Pending leave requests').getByText('2', { exact: true })).toBeVisible()
  await expect(card(page, 'Active assignments').getByText('7', { exact: true })).toBeVisible()
  await expect(page.getByRole('rowheader', { name: 'Section Cedar' })).toHaveCount(2)
  await expect(page.getByRole('rowheader', { name: 'Section Maple' })).toBeVisible()
  const pages = [
    ['leaves', 'Leave Requests', 'No pending leave requests'],
    ['communication', 'Communication', 'No conversations'],
    ['notifications', 'Notifications', 'No notifications on this page'],
  ]
  await page.route((url) => [
    apiBase + '/teacher/leaves', apiBase + '/chat/conversations', apiBase + '/notifications',
  ].some((endpoint) => url.origin + url.pathname === endpoint), async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    await route.fulfill({ status: 200, headers, json: { ...workflowSuccess([]).body,
      pagination: { page: 1, limit: 25, total: 0, totalPages: 0 } } })
  })
  for (const [path, title, emptyTitle] of pages) {
    await page.goto('/teacher/' + path)
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: emptyTitle, exact: true })).toBeVisible()
    await expect(page.locator('main form')).toHaveCount(0)
  }
  await page.goto('/teacher/exams')
  await expect(page.getByRole('heading', { name: 'Examinations and Marks', exact: true })).toBeVisible()
  await expect(page.getByText('No authorized exams', { exact: true })).toBeVisible()
  await page.goto('/teacher/unknown')
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  expect(teacher.calls).toEqual({ dashboard: 1, classes: 2, exams: 1, marks: 1 })
})

test('leaves a delayed dashboard read behind when navigating to My Classes', async ({ page, teacher }) => {
  const pending = holdDashboardRead(teacher)
  try {
    await signIn(page)
    await pending.started
    await expect(card(page, 'Active assignments').getByRole('status')).toBeVisible()
    await Promise.all([dashboardCancellation(page), page.getByRole('link', { name: 'Open My Classes' }).click()])
    await expect(page.getByRole('heading', { name: 'My Classes', exact: true })).toBeVisible()
    await page.goBack()
    await expect(card(page, 'Active assignments').getByText('7', { exact: true })).toBeVisible()
  } finally {
    pending.release()
  }
})

test('keeps the newer result after a superseded reader ignores abort and settles', async ({ page, mock }) => {
  await page.goto('/forbidden')
  const probe = await page.evaluateHandle(async (path) => {
    const { mountDeferredTeacherRead } = await import(path)
    const container = globalThis.document.createElement('div')
    globalThis.document.body.append(container)
    return mountDeferredTeacherRead(container)
  }, '/src/features/teacher/tests/read-lifecycle.js')
  const result = page.getByRole('status', { name: 'Teacher read result' })

  try {
    expect(await probe.evaluate((read) => read.signals())).toEqual([false, null])
    await expect(result).toHaveText('loading')
    await probe.evaluate((read) => read.retry())
    expect(await probe.evaluate((read) => read.signals())).toEqual([true, false])
    await probe.evaluate((read) => read.settle(1, 'newer data'))
    await expect(result).toHaveText('newer data')
    await probe.evaluate((read) => read.settle(0, 'older data'))
    await expect(result).toHaveText('newer data')
    expect(mock.calls).toEqual([])
  } finally {
    await probe.evaluate((read) => read.unmount())
    await probe.dispose()
  }
})

test('cancels a pending teacher read when another tab takes over', async ({ context, page, teacher }) => {
  const pending = holdDashboardRead(teacher)
  const second = await context.newPage()
  try {
    await teacher.attach(second)
    await signIn(page)
    await expect(card(page, 'Active assignments').getByRole('status')).toBeVisible()
    await pending.started
    const refreshes = teacher.auth.count('/auth/refresh')
    await second.goto('/login')
    const takeover = second.getByRole('button', { name: 'Use this tab' })
    await expect(takeover).toBeVisible()
    await Promise.all([dashboardCancellation(page), takeover.click()])
    await expect(dashboardHeading(second, 'teacher')).toBeVisible()
    await expect(card(second, 'Active assignments').getByText('7', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Use this tab' })).toBeVisible()
    await expect(dashboardHeading(page, 'teacher')).toHaveCount(0)
    expect(teacher.auth.count('/auth/refresh')).toBe(refreshes + 1)
    expect(teacher.calls.dashboard).toBe(2)
  } finally {
    pending.release()
    await second.close()
  }
})

for (const [label, width, columns] of [['phone', 320, 1], ['tablet', 768, 2], ['desktop', 1440, 3]]) {
  test('lays out dashboard cards and the focusable table at ' + label + ' width', async ({ page, teacher }) => {
    await page.setViewportSize({ width, height: 900 })
    await signIn(page)
    await expect(card(page, 'Active assignments').getByText('7', { exact: true })).toBeVisible()
    await expect(page.getByRole('rowheader', { name: 'Section Maple' })).toBeVisible()
    expect(teacher.calls.dashboard).toBe(1)

    const titles = ['Subject allocations', 'Pending leave requests', 'Active assignments']
    const positions = await Promise.all(titles.map((title) => card(page, title).boundingBox()))
    expect(new Set(positions.map(({ x }) => x)).size).toBe(columns)

    const tableRegion = page.getByRole('region', { name: 'Assigned sections and subjects', exact: true })
      .and(page.locator('[tabindex="0"]'))
    await page.getByRole('link', { name: 'Open My Classes' }).focus()
    await page.keyboard.press('Tab')
    await expect(tableRegion).toBeFocused()

    if (label === 'phone') {
      // Force overflow with controlled content width so the scroll check cannot pass vacuously.
      await tableRegion.getByRole('table').evaluate((table) => { table.style.minWidth = '40rem' })
      expect(await tableRegion.evaluate((region) => region.scrollWidth > region.clientWidth)).toBe(true)
      await page.keyboard.press('ArrowRight')
      await expect.poll(() => tableRegion.evaluate((region) => region.scrollLeft)).toBeGreaterThan(0)
    }

    const fits = await page.evaluate(() => {
      const root = globalThis.document.documentElement
      return root.scrollWidth <= root.clientWidth
    })
    expect(fits).toBe(true)

    await page.getByRole('link', { name: 'Open My Classes' }).click()
    const classWorkflows = page.getByRole('navigation', { name: 'Class workflows' })
    await expect(classWorkflows.getByRole('link', { name: 'My Classes' })).toHaveAttribute('aria-current', 'page')
    await classWorkflows.getByRole('link', { name: 'Mark attendance' }).focus()
    await page.keyboard.press('Tab')
    await expect(classWorkflows.getByRole('link', { name: 'View timetable' })).toBeFocused()
    await page.goto('/teacher/profile')
    await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible()
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
  })
}
