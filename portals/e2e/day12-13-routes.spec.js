import { expect, mockPassword, mockSuccess, test } from './fixtures/mock-api.js'
import { apiBase, dashboardHeading, logIn, portalOrigin, signInButton, signOut } from './helpers/portal.js'

const studentId = '100000000000000000000010'
const parentId = '100000000000000000000001'
const secondParentId = '100000000000000000000002'
const routes = [
  { role: 'teacher', path: 'resources', label: 'Resources', heading: 'Resources', endpoint: '/teacher/resources' },
  { role: 'admin', path: 'announcements', label: 'Announcements', heading: 'Announcements', endpoint: '/admin/announcements' },
  { role: 'admin', path: 'knowledge', label: 'Knowledge Management', heading: 'Knowledge management', endpoint: '/admin/knowledge' },
  { role: 'student', path: 'notifications', label: 'Notifications', heading: 'Notifications', endpoint: '/notifications' },
  { role: 'parent', path: 'notifications', label: 'Notifications', heading: 'Notifications', endpoint: '/notifications' },
]
const headers = { 'Access-Control-Allow-Origin': portalOrigin, 'Access-Control-Allow-Headers': 'Authorization',
  'Access-Control-Allow-Methods': 'GET, OPTIONS' }

async function intercept(page, mock) {
  mock.parent.users['student@school.test'] = { _id: studentId, name: 'Synthetic student', role: 'student' }
  mock.parent.users['teacher@school.test'] = { _id: '100000000000000000000012', name: 'Synthetic teacher', role: 'teacher' }
  const calls = []
  let session
  page.on('response', (res) => {
    if (res.status() === 200 && [apiBase + '/auth/login', apiBase + '/auth/refresh'].includes(res.url())) {
      session = res.json().then(({ data }) => data)
    }
  })
  await page.route((url) => url.origin + url.pathname === apiBase + '/public/classes' ||
    routes.some(({ endpoint }) => url.origin + url.pathname === apiBase + endpoint), async (route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const { user, accessToken } = await session
    expect(await request.headerValue('authorization')).toBe('Bearer ' + accessToken)
    expect(request.method()).toBe('GET')
    const url = new URL(request.url())
    const endpoint = url.pathname.slice('/api/v1'.length)
    calls.push({ endpoint, actorId: user._id })
    const instant = '2026-12-01T00:00:00.000Z'
    const data = endpoint === '/notifications' ? [{
      _id: user._id, userId: user._id, read: false, archived: false, text: 'Inbox for ' + user._id, createdAt: instant,
    }] : []
    const { body } = mockSuccess(data)
    if (endpoint === '/notifications' || endpoint === '/teacher/resources') {
      expect(Object.fromEntries(url.searchParams)).toEqual({ page: '1', limit: '25' })
      body.pagination = { page: 1, limit: 25, total: data.length, totalPages: data.length }
    }
    return route.fulfill({ status: 200, json: body, headers })
  })
  return calls
}

async function signIn(page, role, email = role + '@school.test') {
  await page.goto('/login')
  await signInFromLogin(page, role, email)
}

async function signInFromLogin(page, role, email) {
  await expect(signInButton(page)).toBeEnabled()
  await logIn(page, email, mockPassword)
  await expect(dashboardHeading(page, role)).toBeVisible()
}

async function finishSignOut(page) {
  await Promise.all([
    page.waitForURL(/\/login$/),
    page.waitForResponse((res) => res.url() === apiBase + '/auth/logout' && res.request().method() === 'POST' && res.ok()),
    signOut(page),
  ])
}

for (const { role, path, label, heading, endpoint } of routes) {
  test(`registered /${role}/${path} renders directly, reloads and supports desktop and mobile navigation`, async ({ page, mock }) => {
    const calls = await intercept(page, mock)
    const target = `/${role}/${path}`
    await signIn(page, role)
    await page.goto(target)
    const title = page.getByRole('heading', { name: heading, exact: true })
    await expect(title).toBeVisible()
    await page.reload()
    await expect(title).toBeVisible()
    if (role === 'student' || role === 'parent') {
      const actorId = role === 'student' ? studentId : parentId
      await expect(page.getByText('Inbox for ' + actorId)).toBeVisible()
    }

    for (const width of [1440, 768, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`/${role}/dashboard`)
      await expect(dashboardHeading(page, role)).toBeVisible()
      const mobile = width < 768
      if (mobile) await page.getByRole('button', { name: 'Open navigation' }).click()
      const scope = mobile ? page.getByRole('dialog', { name: 'Navigation' }) : page.locator('#portal-desktop-navigation')
      const link = scope.getByRole('link', { name: label, exact: true })
      await expect(link).toHaveAttribute('href', target)
      await link.press('Enter')
      await expect(title).toBeVisible()
      if (mobile) {
        await expect(scope).not.toBeVisible()
        await page.getByRole('button', { name: 'Open navigation' }).click()
      }
      await expect(link).toHaveAttribute('aria-current', 'page')
      if (mobile) await page.keyboard.press('Escape')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    }
    const scoped = calls.filter((call) => call.endpoint === endpoint)
    if (path === 'announcements') expect(scoped).toHaveLength(0)
    else expect(scoped.length).toBeGreaterThanOrEqual(2)
    if (role === 'student') await expect(page.getByRole('button', { name: 'Open navigation' })).toBeVisible()
  })
}

test('all five registered routes reject signed-out and wrong-role requests before feature reads', async ({ page, mock }) => {
  const calls = await intercept(page, mock)
  for (const { role, path } of routes) {
    await page.goto(`/${role}/${path}`)
    await expect(page).toHaveURL(/\/login$/)
  }
  await signIn(page, 'admin')
  for (const { role, path } of routes.filter(({ role }) => role !== 'admin')) {
    await page.goto(`/${role}/${path}`)
    await expect(page).toHaveURL(/\/forbidden$/)
  }
  await page.goto('/admin/dashboard')
  await expect(dashboardHeading(page, 'admin')).toBeVisible()
  await finishSignOut(page)
  await signInFromLogin(page, 'student', 'student@school.test')
  for (const { path } of routes.filter(({ role }) => role === 'admin')) {
    await page.goto('/admin/' + path)
    await expect(page).toHaveURL(/\/forbidden$/)
  }
  expect(calls).toEqual([])
})

for (const [role, firstId, secondEmail, secondId] of [
  ['parent', parentId, 'other-parent@school.test', secondParentId],
  ['student', studentId, 'other-student@school.test', '100000000000000000000011'],
]) {
  test(`registered ${role} inbox switches recipients after logout and a new session`, async ({ page, mock }) => {
    const calls = await intercept(page, mock)
    if (role === 'student') mock.parent.users[secondEmail] = { _id: secondId, name: 'Second synthetic student', role }
    await signIn(page, role)
    await page.goto(`/${role}/notifications`)
    await expect(page.getByText('Inbox for ' + firstId)).toBeVisible()
    await finishSignOut(page)
    await expect(page.getByText('Inbox for ' + firstId)).toHaveCount(0)
    await signInFromLogin(page, role, secondEmail)
    await page.goto(`/${role}/notifications`)
    await expect(page.getByText('Inbox for ' + secondId)).toBeVisible()
    await expect(page.getByText('Inbox for ' + firstId)).toHaveCount(0)
    expect(calls.map(({ actorId }) => actorId)).toEqual([firstId, secondId])
  })
}
