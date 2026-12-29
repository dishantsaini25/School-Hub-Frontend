import { expect, mockPassword, test } from './fixtures/mock-api.js'
import { accountOptions, signOut, apiBase, dashboardHeading, fillLogin, logIn, roles, signInButton } from './helpers/portal.js'

const replacement = 'synthetic-new-password'
const passwordPath = '/auth/password'
const marker = (page) => page.evaluate(() => localStorage.getItem('schoolhub.portal.unresolved'))

async function openPasswordDialog(page, role) {
  await logIn(page, role + '@school.test', mockPassword)
  await expect(dashboardHeading(page, role)).toBeVisible()
  await accountOptions(page).click()
  await page.getByRole('button', { name: 'Change password', exact: true }).click()
  return page.getByRole('dialog', { name: 'Change password' })
}

async function fillPassword(dialog, current = mockPassword, next = replacement, confirmation = next) {
  await dialog.getByLabel(/^Current password/).fill(current)
  await dialog.getByLabel(/^New password/).fill(next)
  await dialog.getByLabel(/^Confirm new password/).fill(confirmation)
}

test.beforeEach(async ({ page, mock }) => {
  await page.goto('/login')
  await expect(signInButton(page)).toBeEnabled()
  expect(mock.count('/auth/refresh')).toBe(1)
})

test('initial restoration rejection and successful logout both leave a clean form', async ({ page, mock }) => {
  await expect(page.getByRole('alert')).toHaveCount(0)
  await logIn(page, 'admin@school.test', mockPassword)
  await expect(dashboardHeading(page, 'admin')).toBeVisible()
  await signOut(page)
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
  await signOut(page)
  await expect(page.getByRole('alert')).toHaveText('Signed out on this tab. The server did not confirm sign-out.')
  expect(mock.count('/auth/logout')).toBe(1)
})

for (const role of roles) {
  test(`the ${role} portal offers password change and closing clears input before any request`, async ({ page, mock }) => {
    const dialog = await openPasswordDialog(page, role)
    await expect(dialog.getByLabel(/^Current password/)).toBeFocused()
    await expect(dialog).toContainText('Sign in again with your new password')
    await fillPassword(dialog)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    await accountOptions(page).click()
    await page.getByRole('button', { name: 'Change password', exact: true }).click()
    for (const field of ['Current password', 'New password', 'Confirm new password'])
      await expect(dialog.getByLabel(new RegExp('^' + field))).toHaveValue('')
    expect(mock.count(passwordPath)).toBe(0)
    expect(await marker(page)).toBeNull()
  })
}

test('validates policy and confirmation and preserves the session after a wrong current password', async ({ page, mock }) => {
  const dialog = await openPasswordDialog(page, 'teacher')
  const submit = dialog.getByRole('button', { name: 'Change password', exact: true })
  await fillPassword(dialog, mockPassword, 'é'.repeat(37), replacement)
  await submit.click()
  await expect(dialog.getByText(/72 UTF-8 bytes/)).toBeVisible()
  await expect(dialog.getByText('New passwords must match.')).toBeVisible()
  expect(mock.count(passwordPath)).toBe(0)
  await fillPassword(dialog, 'wrong-current-password')
  await submit.click()
  await expect(dialog.getByRole('alert')).toContainText('Check your current password')
  await expect(dialog.getByLabel(/^Current password/)).toHaveValue('')
  await expect(dialog.getByLabel(/^New password/)).toHaveValue('')
  expect(await marker(page)).toBeNull()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dashboardHeading(page, 'teacher')).toBeVisible()
  expect(mock.count(passwordPath)).toBe(1)
})

test('holds the password change under coordination and requires fresh sign-in on success', async ({ page, context, mock }) => {
  const dialog = await openPasswordDialog(page, 'student')
  await fillPassword(dialog)
  const held = mock.nextRead(passwordPath, undefined, { pause: true })
  const request = page.waitForRequest((req) => req.url() === apiBase + passwordPath && req.method() === 'PATCH')
  const submit = dialog.getByRole('button', { name: 'Change password', exact: true })
  await submit.click()
  await held.started
  const body = (await request).postDataJSON()
  expect(Object.keys(body).sort()).toEqual(['currentPassword', 'newPassword'])
  expect(body.currentPassword === mockPassword && body.newPassword === replacement).toBe(true)
  await expect(submit).toBeDisabled()
  await dialog.locator('form').evaluate((element) => element.requestSubmit())
  const operation = JSON.parse(await marker(page))
  expect(Object.keys(operation).sort()).toEqual(['epoch', 'kind'])
  expect(operation.kind).toBe('change-password')
  held.release()
  await expect(signInButton(page)).toBeEnabled()
  expect((await context.cookies()).some(({ name }) => name === 'school')).toBe(false)
  expect(await marker(page)).toBeNull()
  await page.reload()
  await expect(signInButton(page)).toBeEnabled()
  expect(mock.count('/auth/login')).toBe(1)
  expect(mock.count('/auth/refresh')).toBe(1)
  await logIn(page, 'student@school.test', mockPassword)
  await expect(page.getByRole('alert')).toContainText('check your credentials')
  await logIn(page, 'student@school.test', replacement)
  await expect(dashboardHeading(page, 'student')).toBeVisible()
  expect(mock.count(passwordPath)).toBe(1)
})

test('an unmounted password dialog cannot cancel tab-owned settlement after dispatch', async ({ page, mock }) => {
  const dialog = await openPasswordDialog(page, 'parent')
  await fillPassword(dialog)
  const held = mock.nextRead(passwordPath, undefined, { pause: true })
  await dialog.getByRole('button', { name: 'Change password', exact: true }).click()
  await held.started
  await page.evaluate(() => {
    globalThis.history.pushState(null, '', '/unknown')
    globalThis.dispatchEvent(new globalThis.PopStateEvent('popstate'))
  })
  const home = page.getByRole('link', { name: 'Go to the portal' })
  await expect(home).toBeVisible()
  await expect(dialog).toHaveCount(0)
  expect(await marker(page)).not.toBeNull()
  held.release()
  await expect.poll(() => marker(page)).toBeNull()
  await home.click()
  await expect(signInButton(page)).toBeEnabled()
  expect(mock.count(passwordPath)).toBe(1)
  expect(mock.count('/auth/login')).toBe(1)
})

test('an uncertain password change requires recovery and never tries either credential', async ({ page, mock }) => {
  const dialog = await openPasswordDialog(page, 'admin')
  await fillPassword(dialog)
  mock.nextRead(passwordPath, { commit: true, disconnect: true })
  await dialog.getByRole('button', { name: 'Change password', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Session recovery required' })).toBeVisible()
  const unresolved = await marker(page)
  expect(JSON.parse(unresolved).kind).toBe('change-password')
  expect(unresolved.includes(replacement) || unresolved.includes(mockPassword)).toBe(false)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Session recovery required' })).toBeVisible()
  expect(await marker(page)).toBe(unresolved)
  expect(mock.count('/auth/login')).toBe(1)
  expect(mock.count('/auth/refresh')).toBe(1)
  expect(mock.count(passwordPath)).toBe(1)
})

test('account disclosure supports keyboard dismissal and restores focus', async ({ page }) => {
  await logIn(page, 'admin@school.test', mockPassword)
  const trigger = accountOptions(page)
  await trigger.press('Enter')
  await trigger.press('Tab')
  const action = page.getByRole('button', { name: 'Change password', exact: true })
  await expect(action).toBeFocused()
  await action.press('Escape')
  await expect(action).toBeHidden()
  await expect(trigger).toBeFocused()
})
