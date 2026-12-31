import { child, parentEmails } from '../../../e2e/fixtures/dashboard-data.js'
import { expect, mockFailure, mockPassword, mockSuccess, test } from '../../../e2e/fixtures/mock-api.js'
import { apiBase, dashboardHeading, logIn, portalOrigin, signInButton } from '../../../e2e/helpers/portal.js'

const mountPath = '/src/features/notifications/test-mount.js'
const id = (n) => n.toString(16).padStart(24, '0')
const student = id(90)
const otherStudent = id(91)
const primaryParent = '100000000000000000000001'
const studentEmail = 'student@school.test'
const otherEmail = 'student2@school.test'
const headers = { 'Access-Control-Allow-Origin': portalOrigin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, PATCH, OPTIONS' }
const forbidden = mockFailure(403, 'FORBIDDEN')
const timestamp = '2026-12-18T09:15:00.000Z'
const sample = (n, fields = {}) => ({ _id: id(n), userId: student, text: `School notification ${n}`, read: false,
  archived: false, createdAt: timestamp, updatedAt: timestamp, ...fields })

function pageOf(rows, page = 1, total = rows.length) {
  const { body } = mockSuccess(rows)
  return { status: 200, body: { ...body, pagination: { page, limit: 25, total, totalPages: Math.ceil(total / 25) } } }
}

async function intercept(page, mock, records = []) {
  mock.parent.users[studentEmail] = { _id: student, name: 'Synthetic student', role: 'student' }
  mock.parent.users[otherEmail] = { _id: otherStudent, name: 'Other synthetic student', role: 'student' }
  const state = { records, calls: [] }
  let issued
  page.on('response', (response) => {
    if (response.status() === 200 && [apiBase + '/auth/login', apiBase + '/auth/refresh'].includes(response.url())) {
      issued = response.json().then((body) => body.data)
    }
  })
  await page.route((url) => url.href.startsWith(apiBase + '/notifications') &&
    /^\/api\/v1\/notifications(?:\/[a-f0-9]{24}\/read)?$/.test(url.pathname), async (route) => {
    const request = route.request()
    const method = request.method()
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const session = await issued
    expect(await request.headerValue('authorization')).toBe(`Bearer ${session.accessToken}`)
    const url = new URL(request.url())
    const notification = url.pathname.match(/\/([a-f0-9]{24})\/read$/)?.[1]
    const query = Object.fromEntries(url.searchParams)
    const call = { method, actorId: session.user._id, notification, query, body: method === 'PATCH' ? request.postDataJSON() : undefined }
    state.calls.push(call)
    const done = Promise.withResolvers()
    call.settled = done.promise
    try {
      const available = state.records.filter(({ userId, archived }) => userId === call.actorId && !archived)
      function respond() {
        if (method === 'GET') {
          expect(notification).toBeUndefined()
          expect(Object.keys(query).sort()).toEqual(['limit', 'page'])
          expect(query.limit).toBe('25')
          const number = Number(query.page)
          return pageOf(available.slice((number - 1) * 25, number * 25), number, available.length)
        }
        expect(method).toBe('PATCH')
        expect(query).toEqual({})
        expect(call.body).toEqual({})
        const target = available.find(({ _id }) => _id === notification)
        if (!target) return mockFailure(404, 'NOT_FOUND')
        target.read = true
        return mockSuccess(target)
      }
      const reply = await (state.override ? state.override(call, respond) : respond())
      if (request.failure()) return
      if (reply === 'network-failure') await route.abort('failed')
      else await route.fulfill({ status: reply.status, json: reply.body, headers })
    } finally {
      done.resolve()
    }
  })
  return state
}

const writes = (state) => state.calls.filter(({ method }) => method === 'PATCH')
const listing = (page) => page.getByRole('list', { name: 'School notifications' })

async function open(page, role = 'student') {
  await page.goto('/login')
  await expect(signInButton(page)).toBeEnabled()
  await logIn(page, role === 'parent' ? parentEmails.primary : studentEmail, mockPassword)
  await expect(dashboardHeading(page, role)).toBeVisible()
  await page.evaluate(async ({ path, role }) => (await import(path)).mountNotifications(role), { path: mountPath, role })
  await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible()
}

test('student notifications use server pagination and show text, timestamps and read labels', async ({ page, mock }) => {
  const state = await intercept(page, mock, [sample(1), ...Array.from({ length: 25 }, (_, i) => sample(i + 2, { read: true }))])
  await open(page)
  await expect(listing(page).getByText('School notification 1', { exact: true })).toBeVisible()
  await expect(listing(page).getByText('Unread', { exact: true })).toHaveCount(1)
  await expect(listing(page).getByText('Read', { exact: true })).toHaveCount(24)
  await expect(listing(page).locator('time').first()).toHaveAttribute('datetime', timestamp)
  const nav = page.getByRole('navigation', { name: 'Notification pages' })
  await expect(nav).toContainText('26 items')
  await nav.getByRole('button', { name: 'Next page' }).click()
  await expect(listing(page).getByText('School notification 26', { exact: true })).toBeVisible()
  await expect(listing(page).getByText('School notification 1', { exact: true })).toHaveCount(0)
  expect(state.calls.map(({ query }) => query)).toEqual([{ page: '1', limit: '25' }, { page: '2', limit: '25' }])
})

test('parent notifications remain recipient-scoped after switching children', async ({ page, mock }) => {
  const state = await intercept(page, mock, [sample(1, { userId: primaryParent, text: 'Parent inbox notice' }),
    sample(2, { userId: child.a, text: 'Child inbox notice' })])
  await open(page, 'parent')
  await expect(listing(page).getByText('Parent inbox notice')).toBeVisible()
  for (const selected of [child.a, child.b]) {
    expect(await page.evaluate(async ({ path, selected }) => (await import(path)).selectNotificationTestChild(selected),
      { path: mountPath, selected })).toBe(selected)
    await expect(listing(page).getByText('Parent inbox notice')).toBeVisible()
    await expect(listing(page).getByText('Child inbox notice')).toHaveCount(0)
  }
  expect(state.calls).toHaveLength(1)
  await page.getByRole('button', { name: 'Mark as read' }).click()
  await expect(listing(page).getByText('Read', { exact: true })).toBeVisible()
  expect(writes(state).map(({ actorId, notification, body }) => ({ actorId, notification, body })))
    .toEqual([{ actorId: primaryParent, notification: id(1), body: {} }])
})

test('the inbox distinguishes a pending read, failed read and confirmed empty page', async ({ page, mock }) => {
  const state = await intercept(page, mock)
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  state.override = async ({ method }, respond) => {
    if (method !== 'GET') return respond()
    started.resolve()
    await release.promise
    return mockFailure(500, 'INTERNAL')
  }
  try {
    await open(page)
    await started.promise
    await expect(page.getByText('Loading notifications…', { exact: true })).toBeVisible()
    await expect(listing(page)).toHaveCount(0)
    release.resolve()
    await expect(page.getByRole('heading', { name: 'Unable to load notifications' })).toBeVisible()
    state.override = undefined
    await page.getByRole('button', { name: 'Refresh notifications' }).click()
    await expect(page.getByRole('heading', { name: 'No notifications on this page' })).toBeVisible()
    expect(state.calls.map(({ method }) => method)).toEqual(['GET', 'GET'])
  } finally {
    release.resolve()
  }
})

test('duplicate clicks dispatch one acknowledgement and only a confirmed response changes read state', async ({ page, mock }) => {
  const state = await intercept(page, mock, [sample(1)])
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  state.override = async (call, respond) => {
    if (call.method === 'PATCH') { started.resolve(); await release.promise }
    return respond()
  }
  await open(page)
  try {
    await page.getByRole('button', { name: 'Mark as read' }).dblclick()
    await started.promise
    await expect(page.getByRole('button', { name: 'Mark as read' })).toBeDisabled()
    await expect(listing(page).getByText('Unread', { exact: true })).toBeVisible()
    expect(writes(state)).toHaveLength(1)
  } finally {
    release.resolve()
  }
  await expect(page.getByText('Notification marked as read.')).toBeVisible()
  await expect(listing(page).getByText('Read', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Mark as read' })).toHaveCount(0)
  expect(writes(state)).toHaveLength(1)
})

test('an uncertain acknowledgement exposes retry only after fresh authorization', async ({ page, mock }) => {
  const state = await intercept(page, mock, [sample(1)])
  const reading = Promise.withResolvers()
  const release = Promise.withResolvers()
  let rejected = false
  state.override = async (call, respond) => {
    if (call.method === 'PATCH' && !rejected) { rejected = true; return 'network-failure' }
    if (call.method === 'GET' && rejected) { reading.resolve(); await release.promise }
    return respond()
  }
  await open(page)
  try {
    await page.getByRole('button', { name: 'Mark as read' }).click()
    await reading.promise
    await expect(page.getByText(/earlier request outcome is unknown/)).toBeVisible()
    await expect(listing(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Retry marking as read' })).toHaveCount(0)
    expect(writes(state)).toHaveLength(1)
  } finally {
    release.resolve()
  }
  await expect(listing(page).getByText('Unread', { exact: true })).toBeVisible()
  expect(writes(state)).toHaveLength(1)
  await page.getByRole('button', { name: 'Retry marking as read' }).click()
  await expect(page.getByText('Notification marked as read.')).toBeVisible()
  expect(writes(state)).toHaveLength(2)
})

test('a mismatched acknowledgement never confirms success even if the authorized list now says read', async ({ page, mock }) => {
  const state = await intercept(page, mock, [sample(1)])
  state.override = (call, respond) => {
    if (call.method === 'GET') return respond()
    respond()
    return mockSuccess(sample(1, { userId: otherStudent, read: true, text: 'Wrong recipient response' }))
  }
  await open(page)
  await page.getByRole('button', { name: 'Mark as read' }).click()
  await expect(page.getByText(/server now reports this notification as read/)).toBeVisible()
  await expect(page.getByText('Notification marked as read.')).toHaveCount(0)
  await expect(page.getByText('Wrong recipient response')).toHaveCount(0)
  await expect(listing(page).getByText('Read', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /marking as read/ })).toHaveCount(0)
  expect(writes(state)).toHaveLength(1)
})

test('revoked access hides cached data and rejects a wrong-recipient list before restoring authorized controls', async ({ page, mock }) => {
  const state = await intercept(page, mock, [sample(1)])
  let access = 'allowed'
  state.override = (call, respond) => {
    if (call.method === 'PATCH') { access = 'revoked'; return forbidden }
    if (access === 'revoked') return forbidden
    if (access === 'wrong recipient') return pageOf([sample(7, { userId: otherStudent, text: 'Other private inbox entry' })])
    return respond()
  }
  await open(page)
  await page.getByRole('button', { name: 'Mark as read' }).click()
  await expect(page.getByRole('heading', { name: 'Notification access denied' })).toBeVisible()
  await expect(listing(page)).toHaveCount(0)
  access = 'wrong recipient'
  await page.getByRole('button', { name: 'Refresh notifications' }).click()
  await expect(page.getByRole('heading', { name: 'Unable to load notifications' })).toBeVisible()
  await expect(page.getByText('Other private inbox entry')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Retry marking as read' })).toHaveCount(0)
  access = 'allowed'
  await page.getByRole('button', { name: 'Refresh notifications' }).click()
  await expect(page.getByRole('button', { name: 'Retry marking as read' })).toBeEnabled()
  expect(writes(state)).toHaveLength(1)
})

test('wrong-recipient mutation denial removes a record absent from the fresh inbox', async ({ page, mock }) => {
  const state = await intercept(page, mock, [sample(1)])
  state.override = (call, respond) => {
    if (call.method === 'PATCH') state.records[0].userId = otherStudent
    return call.method === 'PATCH' ? mockFailure(404, 'NOT_FOUND') : respond()
  }
  await open(page)
  await page.getByRole('button', { name: 'Mark as read' }).click()
  await expect(page.getByRole('heading', { name: 'No notifications on this page' })).toBeVisible()
  await expect(page.getByText('School notification 1', { exact: true })).toHaveCount(0)
  expect(writes(state)).toHaveLength(1)
})

test('a delayed read cannot restore an old inbox after account switching', async ({ page, mock }) => {
  const state = await intercept(page, mock, [sample(1), sample(2, { userId: otherStudent })])
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  let hold = false
  state.override = async (call, respond) => {
    if (hold && call.actorId === student) {
      const reply = respond()
      started.resolve(call)
      await release.promise
      return reply
    }
    return respond()
  }
  await open(page)
  await expect(listing(page).getByText('School notification 1')).toBeVisible()
  hold = true
  let oldRead
  try {
    await page.getByRole('button', { name: 'Refresh notifications' }).click()
    oldRead = await started.promise
    await page.evaluate(async ({ path, credentials }) => (await import(path)).switchNotificationTestActor(credentials),
      { path: mountPath, credentials: { email: otherEmail, password: mockPassword } })
    await expect(listing(page).getByText('School notification 2')).toBeVisible()
  } finally {
    release.resolve()
  }
  await oldRead.settled
  await expect(listing(page).getByText('School notification 2')).toBeVisible()
  await expect(page.getByText('School notification 1')).toHaveCount(0)
  expect(writes(state)).toHaveLength(0)
})

test('notification text stays plain and wraps at 320, 768 and 1440 pixels', async ({ page, mock }, testInfo) => {
  const state = await intercept(page, mock, [sample(1, { text: `<b>${'x'.repeat(2000)}</b>` })])
  await open(page)
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(listing(page).getByText(/^<b>x+<\/b>$/)).toBeVisible()
    await expect(listing(page).locator('b')).toHaveCount(0)
    expect(await page.evaluate(() => {
      const root = globalThis.document.documentElement
      return root.scrollWidth <= root.clientWidth
    })).toBe(true)
    const read = page.getByRole('button', { name: 'Mark as read' })
    await read.focus()
    await expect(read).toBeFocused()
    await page.screenshot({ path: testInfo.outputPath(`inbox-${width}.png`), fullPage: true })
  }
  expect(writes(state)).toHaveLength(0)
})
