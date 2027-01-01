import { expect, test } from '@playwright/test'
import process from 'node:process'
import { mockPassword, test as authenticated } from './fixtures/mock-api.js'
import { apiBase, logIn, portalOrigin, signInButton } from './helpers/portal.js'

const validToken = 'b'.repeat(64)

test('activation removes the fragment and consumes the token only after explicit submission', async ({ page }) => {
  const posted = []
  await page.route(apiBase + '/auth/accept-invitation', async (route) => {
    const req = route.request()
    const headers = { 'access-control-allow-origin': portalOrigin,
      'access-control-allow-headers': 'content-type, x-portal',
      'access-control-allow-methods': 'POST, OPTIONS' }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    posted.push({ body: req.postDataJSON(), marker: req.headers()['x-portal'] })
    return route.fulfill({ headers, json: { success: true, message: 'OK', data: null } })
  })
  await page.goto('/activate#token=' + validToken)
  await expect(page.getByRole('heading', { name: 'Activate account' })).toBeVisible()
  await expect(page).toHaveURL(/\/activate$/)
  expect(posted).toHaveLength(0)
  await page.getByLabel(/^New password/).fill('synthetic-password')
  await page.getByLabel('Confirm new password').fill('synthetic-password')
  await page.getByRole('button', { name: 'Activate account' }).click()
  await expect(page.getByRole('status')).toHaveText('Your account is active. Sign in to continue.')
  expect(posted).toEqual([{ body: { token: validToken, newPassword: 'synthetic-password' }, marker: '1' }])
  const persisted = await page.evaluate(() => JSON.stringify([globalThis.localStorage, globalThis.sessionStorage]))
  expect(persisted).not.toContain(validToken)
})

test('an invalid link shows a recovery state without sending a token', async ({ page }) => {
  const sent = []
  await page.route(apiBase + '/auth/reset-password', (route) => {
    sent.push(route.request().method())
    return route.abort()
  })
  await page.goto('/reset-password#token=malformed')
  await expect(page.getByRole('alert')).toContainText('This link is unavailable')
  await expect(page).toHaveURL(/\/reset-password$/)
  expect(sent).toHaveLength(0)
})

authenticated('invitation mode requires an intentional role and sends no staff-chosen password', async ({ page, mock }) => {
  authenticated.skip(process.env.VITE_ACCOUNT_INVITATIONS !== 'true', 'Run with invitations enabled for this case')
  const requests = []
  await page.route(apiBase + '/admin/users/invitations', async (route) => {
    const req = route.request()
    const headers = { 'access-control-allow-origin': portalOrigin,
      'access-control-allow-headers': 'content-type, authorization',
      'access-control-allow-methods': 'POST, OPTIONS' }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    requests.push(req.postDataJSON())
    return route.fulfill({ status: 201, headers, json: {
      success: true, message: 'OK', data: {
        userId: 'a'.repeat(24), activationState: 'pending', invitationExpiresAt: '2027-01-02T09:00:00.000Z',
      },
    } })
  })
  await page.goto('/login')
  await expect(signInButton(page)).toBeEnabled()
  expect(mock.count('/auth/refresh')).toBe(1)
  await logIn(page, 'admin@school.test', mockPassword)
  await page.getByRole('link', { name: 'Accounts', exact: true }).click()
  await page.getByRole('button', { name: 'Invite account' }).click()
  const panel = page.getByRole('dialog', { name: 'Invite account' })
  await expect(panel.getByLabel(/^Role/)).toHaveValue('')
  await expect(panel.locator('input[type=password]')).toHaveCount(0)
  await panel.getByLabel(/^Name/).fill('Synthetic Invite')
  await panel.getByLabel(/^Email/).fill('invite@example.test')
  await panel.getByLabel(/^Role/).selectOption('teacher')
  await panel.getByRole('button', { name: 'Invite account' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Invitation queued for delivery.' })).toBeVisible()
  expect(requests).toEqual([{ name: 'Synthetic Invite', email: 'invite@example.test', role: 'teacher' }])
})
