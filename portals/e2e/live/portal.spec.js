import process from 'node:process'
import { expect, test } from '@playwright/test'
import { apiBase, dashboardHeading, logIn, portalOrigin, roles, signInButton } from '../helpers/portal.js'

const api = new URL(apiBase)
const app = new URL(portalOrigin)
const specificResponse = (page, path, method) => page.waitForResponse((response) =>
  response.url() === apiBase + path && response.request().method() === method, { timeout: 8000 })

test.beforeEach(async ({ context }) => {
  if (process.env.SCHOOLHUB_PLAYWRIGHT_LIVE !== '1') throw new Error('Use npm run test:live with database confirmation.')
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === app.origin || (url.origin === api.origin && url.pathname.startsWith(api.pathname + '/'))) {
      return route.continue()
    }
    return route.abort('blockedbyclient')
  })
})

async function signIn(page, role) {
  const password = process.env[`SCHOOLHUB_LIVE_${role.toUpperCase()}_PASSWORD`]
  if (!password) throw new Error('Enter the required synthetic account password in the masked prompt.')
  await page.goto('/login')
  await expect(signInButton(page)).toBeEnabled()
  await expect(page.getByRole('region', { name: 'Sign in' }).getByRole('alert')).toHaveCount(0)
  const [login, identity] = await Promise.all([
    specificResponse(page, '/auth/login', 'POST'),
    specificResponse(page, '/auth/me', 'GET'),
    logIn(page, `${role}@school.test`, password),
  ])
  expect(login.status()).toBe(200)
  expect(identity.status()).toBe(200)
  await expect(dashboardHeading(page, role)).toBeVisible()
  return { login, password }
}

async function signOut(page) {
  const [response] = await Promise.all([
    specificResponse(page, '/auth/logout', 'POST'),
    page.getByRole('button', { name: 'Sign out' }).click(),
  ])
  expect(response.status()).toBe(200)
  await expect(signInButton(page)).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
}

function monitorRefresh(page) {
  let requests = 0
  page.on('request', (request) => {
    if (request.url() === apiBase + '/auth/refresh' && request.method() === 'POST') requests += 1
  })
  return () => requests
}

for (const role of roles) {
  test(`${role} authenticates, verifies identity, restores and signs out`, async ({ context, page }) => {
    const { login, password } = await signIn(page, role)
    const cookieHeader = (await login.headerValues('set-cookie')).find((header) => header.startsWith('school='))
    const flags = cookieHeader?.split(';').slice(1).map((flag) => flag.trim().toLowerCase()) ?? []
    expect(flags.includes('httponly')).toBe(true)
    expect(flags.includes('samesite=strict')).toBe(true)
    expect(flags.includes('path=/api/v1/auth')).toBe(true)
    expect(flags.includes('max-age=604800')).toBe(true)
    expect(flags.includes('secure')).toBe(false)
    expect(flags.some((flag) => flag.startsWith('domain='))).toBe(false)
    const cookies = await context.cookies(apiBase + '/auth/refresh')
    expect(cookies.some(({ name, domain, httpOnly, sameSite, path, secure }) =>
      name === 'school' && domain === 'localhost' && path === '/api/v1/auth' &&
      httpOnly && sameSite === 'Strict' && !secure)).toBe(true)

    const leaked = await page.evaluate((secret) => {
      const knownKeys = ['schoolhub.portal.ownership', 'schoolhub.portal.sidebar-collapsed',
        'schoolhub.portal.unresolved', 'schoolhub.portal.restore-suppressed']
      return [...Object.entries(localStorage), ...Object.entries(sessionStorage)].some(([key, value]) =>
        !knownKeys.includes(key) || value.includes(secret) || /eyJ[\w-]+\.[\w-]+\.[\w-]+/.test(value)) ||
        document.cookie.split('; ').some((entry) => entry.startsWith('school='))
    }, password)
    expect(leaked).toBe(false)

    const [refresh, identity] = await Promise.all([
      specificResponse(page, '/auth/refresh', 'POST'),
      specificResponse(page, '/auth/me', 'GET'),
      page.reload(),
    ])
    expect(refresh.status()).toBe(200)
    expect(identity.status()).toBe(200)
    await expect(dashboardHeading(page, role)).toBeVisible()

    const countRefresh = monitorRefresh(page)
    await signOut(page)
    expect((await context.cookies(apiBase + '/auth/refresh')).some(({ name }) => name === 'school')).toBe(false)
    await page.reload()
    await expect(signInButton(page)).toBeEnabled()
    expect(countRefresh()).toBe(0)
  })
}

test('admin navigates the original regression sequence', async ({ page }) => {
  await signIn(page, 'admin')
  await page.goto('/login')
  await expect(dashboardHeading(page, 'admin')).toBeVisible()
  await page.goto('/teacher/dashboard')
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  const countRefresh = monitorRefresh(page)
  const notFound = page.getByRole('heading', { name: 'Page not found' })
  await page.goto('/teacher/not-a-page')
  await expect(notFound).toBeVisible()
  await page.goto('/not-a-page')
  await expect(notFound).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/teacher\/not-a-page$/)
  await expect(notFound).toBeVisible()
  await page.goForward()
  await expect(page).toHaveURL(/\/not-a-page$/)
  await expect(notFound).toBeVisible()
  expect(countRefresh()).toBe(0)
  await page.getByRole('link', { name: 'Go to the portal' }).click()
  await expect(dashboardHeading(page, 'admin')).toBeVisible()
  expect(countRefresh()).toBe(1)
  await expect(page.getByText('Session recovery required')).toHaveCount(0)
  await signOut(page)
})

test('same-context tabs transfer an actual backend session', async ({ context, page }) => {
  await signIn(page, 'admin')
  const second = await context.newPage()
  const countRefresh = monitorRefresh(second)
  await second.goto('/login')
  await expect(second.getByRole('button', { name: 'Use this tab' })).toBeVisible()
  expect(countRefresh()).toBe(0)
  const [refresh] = await Promise.all([
    specificResponse(second, '/auth/refresh', 'POST'),
    second.getByRole('button', { name: 'Use this tab' }).click(),
  ])
  expect(refresh.status()).toBe(200)
  await expect(dashboardHeading(second, 'admin')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use this tab' })).toBeVisible()
  expect(countRefresh()).toBe(1)
  await signOut(second)
})
