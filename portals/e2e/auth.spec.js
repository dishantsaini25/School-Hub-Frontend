import { expect, mockPassword, test } from './fixtures/mock-api.js'
import { dashboardHeading, fillLogin, logIn, signInButton } from './helpers/portal.js'

test.beforeEach(async ({ page, mock }) => {
  await page.goto('/login')
  await expect(signInButton(page)).toBeEnabled()
  expect(mock.count('/auth/refresh')).toBe(1)
})

test('initial restoration rejection and successful logout both leave a clean form', async ({ page, mock }) => {
  await expect(page.getByRole('alert')).toHaveCount(0)
  await logIn(page, 'admin@school.test', mockPassword)
  await expect(dashboardHeading(page, 'admin')).toBeVisible()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(signInButton(page)).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect.poll(() => mock.count('/auth/logout')).toBe(1)
  await page.reload()
  await expect(signInButton(page)).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(mock.count('/auth/refresh')).toBe(1)
})

test('required and invalid email validation stay client-side', async ({ page, mock }) => {
  await signInButton(page).click()
  await expect(page.getByText('Enter your email address.')).toBeVisible()
  await expect(page.getByText('Enter your password.')).toBeVisible()
  await expect(page.getByLabel('Email address')).toBeFocused()
  await page.getByLabel('Email address').fill('bad-email')
  await signInButton(page).click()
  await expect(page.getByText('Enter a valid email address.')).toBeVisible()
  expect(mock.count('/auth/login')).toBe(0)
})

test('incorrect credentials display sanitized feedback', async ({ page, mock }) => {
  await logIn(page, 'admin@school.test', 'intentionally-invalid-mock')
  await expect(page.getByRole('alert')).toHaveText('Sign in again or check your credentials.')
  await expect(page.locator('#portal-password')).toHaveValue('')
  expect(mock.count('/auth/login')).toBe(1)
})

test('visibility toggle and keyboard submission allow only one in-flight login', async ({ page, mock }) => {
  await fillLogin(page, 'student@school.test', mockPassword)
  const password = page.locator('#portal-password')
  await expect(password).toHaveAttribute('type', 'password')
  await page.getByRole('button', { name: 'Show password' }).press('Enter')
  await expect(password).toHaveAttribute('type', 'text')
  await page.getByRole('button', { name: 'Hide password' }).press('Enter')
  await expect(password).toHaveAttribute('type', 'password')

  const release = mock.pauseLogin()
  await password.press('Enter')
  const pending = page.getByRole('button', { name: 'Signing in…' })
  await expect(pending).toBeDisabled()
  await pending.press('Enter')
  await expect.poll(() => mock.count('/auth/login')).toBe(1)
  release()
  await expect(dashboardHeading(page, 'student')).toBeVisible()
  expect(mock.count('/auth/login')).toBe(1)
})

test('a failed identity read shows service unavailable separately from recovery', async ({ page, mock }) => {
  mock.fail.identity = true
  await logIn(page, 'admin@school.test', mockPassword)
  await expect(page.getByRole('alert')).toHaveText('The service could not be reached.')
  await expect(page.getByRole('button', { name: 'Reload portal' })).toBeVisible()
  await expect(page.getByText('Session recovery required')).toHaveCount(0)
})

test('ambiguous login requires recovery and stays fail-closed after reload', async ({ page, mock }) => {
  mock.fail.login = true
  await logIn(page, 'admin@school.test', mockPassword)
  await expect(page.getByRole('heading', { name: 'Session recovery required' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Session recovery required' })).toBeVisible()
  await expect(signInButton(page)).toHaveCount(0)
  expect(mock.count('/auth/login')).toBe(1)
  expect(mock.count('/auth/refresh')).toBe(1)
})

test('unconfirmed logout is visibly distinct from successful logout', async ({ page, mock }) => {
  mock.fail.logout = true
  await logIn(page, 'admin@school.test', mockPassword)
  await expect(dashboardHeading(page, 'admin')).toBeVisible()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('alert')).toHaveText('Signed out on this tab. The server did not confirm sign-out.')
  expect(mock.count('/auth/logout')).toBe(1)
})
