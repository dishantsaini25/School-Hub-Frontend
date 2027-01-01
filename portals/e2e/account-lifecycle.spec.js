import { expect, test } from '@playwright/test'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { mockPassword, test as authenticated } from './fixtures/mock-api.js'
import { apiBase, logIn, portalOrigin, signInButton } from './helpers/portal.js'

const validToken = 'b'.repeat(64)

for (const outcome of ['password', 'expired', 'uncertain']) {
  test('account action handles a server ' + outcome + ' response safely', async ({ page }) => {
    const posted = []
    await page.route(apiBase + '/auth/reset-password', async route => {
      const headers = { 'access-control-allow-origin': portalOrigin,
        'access-control-allow-headers': 'content-type, x-portal',
        'access-control-allow-methods': 'POST, OPTIONS' }
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
      posted.push(route.request().postDataJSON())
      if (outcome === 'uncertain') return route.abort('failed')
      if (posted.length === 2) return route.fulfill({ headers, json: { success: true, message: 'OK', data: null } })
      return route.fulfill({ status: 400, headers, json: { success: false, code: 'INVALID',
        message: outcome === 'password' ? 'INVALID' : 'This link is unavailable',
        fieldErrors: outcome === 'password' ? { newPassword: 'Maximum 72 bytes' } : {} } })
    })
    await page.goto('/reset-password#token=' + validToken)
    await expect(page).toHaveURL(/\/reset-password$/)
    const submit = async password => {
      await page.getByLabel(/^New password/).fill(password)
      await page.getByLabel('Confirm new password').fill(password)
      await page.getByRole('button', { name: 'Reset password' }).click()
    }
    await submit('synthetic-first-password')
    if (outcome === 'password') {
      await expect(page.getByText('Maximum 72 bytes')).toBeVisible()
      expect(posted).toHaveLength(1)
      await submit('synthetic-second-password')
      await expect(page.getByRole('status')).toContainText('Your password was reset')
      expect(posted).toEqual([
        { token: validToken, newPassword: 'synthetic-first-password' },
        { token: validToken, newPassword: 'synthetic-second-password' },
      ])
    } else if (outcome === 'expired') {
      await expect(page.getByRole('alert')).toContainText('This link is unavailable')
      await expect(page.getByRole('button', { name: 'Reset password' })).toHaveCount(0)
      expect(posted).toHaveLength(1)
    } else {
      await expect(page.getByRole('alert')).toContainText('The result could not be confirmed')
      await expect(page.getByRole('button', { name: 'Reset password' })).toBeEnabled()
      expect(posted).toHaveLength(1)
    }
    expect(await page.evaluate(() => JSON.stringify([globalThis.localStorage, globalThis.sessionStorage])))
      .not.toContain(validToken)
  })
}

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

const identities = {
  'admin@school.test': { _id: '1'.repeat(24), name: 'First administrator', role: 'admin' },
  'other@school.test': { _id: '2'.repeat(24), name: 'Second administrator', role: 'admin' },
}

async function mockSession(context, sessions, device, { logoutFailure, loginLifetime = 900 } = {}) {
  const headers = { 'access-control-allow-origin': portalOrigin, 'access-control-allow-credentials': 'true',
    'access-control-allow-headers': 'authorization, content-type, x-portal', 'access-control-allow-methods': 'GET, POST, OPTIONS' }
  const calls = []
  let rotate
  let refreshHold
  let refreshFailure
  let serial = 0
  function issue(user, sid, rotation, lifetime = 900) {
    const claims = { sub: user._id, sid, rot: rotation, exp: Math.floor(Date.now() / 1000) + lifetime }
    const accessToken = 'test.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.test'
    const session = { user, sid, rotation, accessToken, expiresAt: claims.exp * 1000, cookie: sid + '-' + rotation }
    sessions.set(device, session)
    return session
  }
  await context.route(apiBase + '/**', async (route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const path = new URL(request.url()).pathname.slice('/api/v1'.length)
    const bearer = await request.headerValue('authorization')
    calls.push({ path, bearer })
    const respond = (data, cookie) => route.fulfill({
      headers: { ...headers, ...(cookie && { 'set-cookie': 'school=' + cookie + '; Path=/api/v1/auth; HttpOnly; SameSite=Strict' }) },
      json: { success: true, message: 'OK', data },
    })
    const deny = (status = 401, code = 'UNAUTHORIZED') => route.fulfill({ headers, status,
      json: { success: false, code, message: 'Synthetic denial', fieldErrors: {} } })
    const current = sessions.get(device)
    if (path === '/auth/login') {
      const user = identities[request.postDataJSON().email]
      if (!user) return deny()
      const session = issue(user, String(device * 100 + ++serial).padStart(24, '0'), 0, loginLifetime)
      return respond({ user, accessToken: session.accessToken }, session.cookie)
    }
    if (path === '/auth/refresh') {
      const cookie = await request.headerValue('cookie')
      if (!current || !cookie?.split('; ').includes('school=' + current.cookie)) return deny()
      const failure = refreshFailure
      refreshFailure = undefined
      if (failure === 'limit') return deny(429, 'LIMIT')
      if (failure === 'network') return route.abort('failed')
      if (refreshHold) {
        const hold = refreshHold
        refreshHold = undefined
        await hold
      }
      const session = issue(current.user, current.sid, current.rotation + 1)
      return respond({ user: session.user, accessToken: session.accessToken }, session.cookie)
    }
    if (!current || bearer !== 'Bearer ' + current.accessToken) return deny()
    if (path === '/auth/me') return respond(current.user)
    if (path === '/auth/logout-all') {
      if (logoutFailure === 'network') return route.abort('failed')
      if (logoutFailure === 'unauthorized') return deny()
      for (const [key, session] of sessions) if (session.user._id === current.user._id) sessions.delete(key)
      return respond(null)
    }
    if (path === '/admin/rotate' && rotate) {
      rotate = false
      return deny()
    }
    return respond([])
  })
  return {
    matching: (path) => calls.filter((call) => call.path === path),
    failNextRefresh(failure) { refreshFailure = failure },
    pauseNextRefresh() {
      rotate = true
      const { promise, resolve } = Promise.withResolvers()
      refreshHold = promise
      return resolve
    },
  }
}

async function signInAdmin(page) {
  await page.goto('/login')
  await expect(signInButton(page)).toBeEnabled()
  await logIn(page, 'admin@school.test', mockPassword)
  await expect(page).toHaveURL(/\/admin\//)
}

function sessionRead(page, path) {
  return page.evaluate(async (route) => {
    const { apiClient } = await import('/src/app/store.js')
    return apiClient.get(route).then(() => 'ok', (error) => error.code)
  }, path)
}

async function startLogoutEverywhere(page, twice = false) {
  await page.evaluate(async (repeat) => {
    const { authService } = await import('/src/app/store.js')
    const request = () => authService.logout(true).then(({ revoked }) => revoked, (error) => error.code)
    globalThis.pendingLogoutAll = Promise.all(repeat ? [request(), request()] : [request()])
  }, twice)
  return () => page.evaluate(() => globalThis.pendingLogoutAll)
}

test('logout-all waits for a paused refresh and revokes a second device once', async ({ page, context, browser }) => {
  const sessions = new Map()
  const mock = await mockSession(context, sessions, 1)
  const other = await browser.newContext()
  try {
    await mockSession(other, sessions, 2)
    const device = await other.newPage()
    await signInAdmin(page)
    await signInAdmin(device)
    expect(await sessionRead(device, '/admin/probe')).toBe('ok')
    const refreshes = mock.matching('/auth/refresh').length
    const release = mock.pauseNextRefresh()
    const reading = sessionRead(page, '/admin/rotate')
    await expect.poll(() => mock.matching('/auth/refresh').length).toBe(refreshes + 1)
    const logoutResult = await startLogoutEverywhere(page, true)
    expect(mock.matching('/auth/logout-all')).toHaveLength(0)
    expect(await sessionRead(device, '/admin/probe')).toBe('ok')
    release()
    expect(await logoutResult()).toEqual([true, true])
    await reading
    expect(mock.matching('/auth/logout-all')).toHaveLength(1)
    expect(mock.matching('/auth/logout-all')[0].bearer).not.toBe(mock.matching('/admin/rotate')[0].bearer)
    await expect(signInButton(page)).toBeVisible()
    expect(await sessionRead(device, '/admin/probe')).toBe('UNAUTHORIZED')
  } finally {
    await other.close()
  }
})

test('cross-tab takeover during refresh prevents logout-all from the displaced owner', async ({ page, context }) => {
  const sessions = new Map()
  const mock = await mockSession(context, sessions, 1)
  await signInAdmin(page)
  const second = await context.newPage()
  await second.goto('/login')
  const takeover = second.getByRole('button', { name: 'Use this tab' })
  await expect(takeover).toBeVisible()
  const refreshes = mock.matching('/auth/refresh').length
  const release = mock.pauseNextRefresh()
  const reading = sessionRead(page, '/admin/rotate')
  await expect.poll(() => mock.matching('/auth/refresh').length).toBe(refreshes + 1)
  await takeover.click()
  await expect.poll(() => second.evaluate(async () => (await globalThis.navigator.locks.query())
    .pending.some(({ name }) => name === 'schoolhub.portal.transition'))).toBe(true)
  const logoutResult = await startLogoutEverywhere(page)
  release()
  await reading
  expect(['DISPLACED', 'STALE_SESSION']).toContain((await logoutResult())[0])
  expect(mock.matching('/auth/logout-all')).toHaveLength(0)
  await expect(second).toHaveURL(/\/admin\//)
  expect(await sessionRead(second, '/admin/probe')).toBe('ok')
  expect(mock.matching('/auth/refresh')).toHaveLength(refreshes + 2)
})

test('a queued logout-all cannot revoke the account from an intervening login', async ({ page, context }) => {
  const sessions = new Map()
  const mock = await mockSession(context, sessions, 1)
  await signInAdmin(page)
  const refreshes = mock.matching('/auth/refresh').length
  const release = mock.pauseNextRefresh()
  const reading = sessionRead(page, '/admin/rotate')
  await expect.poll(() => mock.matching('/auth/refresh').length).toBe(refreshes + 1)
  const logoutResult = await startLogoutEverywhere(page)
  const login = page.evaluate(async (password) => {
    const { authService } = await import('/src/app/store.js')
    return authService.login({ email: 'other@school.test', password })
  }, mockPassword)
  await expect.poll(() => page.evaluate(async () => (await import('/src/app/store.js')).store
    .getState().auth.status)).toBe('initializing')
  release()
  await reading
  expect(await logoutResult()).toEqual(['STALE_SESSION'])
  expect((await login).name).toBe('Second administrator')
  expect(mock.matching('/auth/logout-all')).toHaveLength(0)
  expect(await page.evaluate(() => globalThis.localStorage.getItem('schoolhub.portal.restore-suppressed'))).toBeNull()
  expect(await sessionRead(page, '/admin/probe')).toBe('ok')
})

test('a 429 renewing a near-expiry bearer suppresses passive restoration across reload and tabs', async ({ page, context }) => {
  const sessions = new Map()
  const mock = await mockSession(context, sessions, 1, { loginLifetime: 4 })
  await signInAdmin(page)
  const initial = sessions.get(1)
  await page.clock.setFixedTime(new Date(initial.expiresAt - 4000))
  const cookie = async () => (await context.cookies(apiBase + '/auth/refresh')).find(({ name }) => name === 'school')?.value
  expect(await cookie()).toBe(initial.cookie)
  const refreshes = mock.matching('/auth/refresh').length
  mock.failNextRefresh('limit')
  const logoutResult = await startLogoutEverywhere(page)
  expect(await logoutResult()).toEqual(['LIMIT'])
  await expect(page.getByRole('alert')).toHaveText('Signed out on this tab. The server did not confirm sign-out.')
  expect(mock.matching('/auth/logout-all')).toHaveLength(0)
  expect(await cookie()).toBe(initial.cookie)
  expect(sessions.get(1)).toBe(initial)
  expect(mock.matching('/auth/refresh')).toHaveLength(refreshes + 1)

  // The one-shot 429 has cleared. The still-valid refresh cookie must not be used.
  await page.reload()
  await expect(signInButton(page)).toBeEnabled()
  expect(await cookie()).toBe(initial.cookie)
  expect(mock.matching('/auth/refresh')).toHaveLength(refreshes + 1)
  const peer = await context.newPage()
  await peer.goto('/login')
  await peer.getByRole('button', { name: 'Use this tab' }).click()
  await expect(signInButton(peer)).toBeEnabled()
  expect(mock.matching('/auth/refresh')).toHaveLength(refreshes + 1)

  await logIn(peer, 'other@school.test', mockPassword)
  await expect(peer).toHaveURL(/\/admin\//)
  expect(await peer.evaluate(() => globalThis.localStorage.getItem('schoolhub.portal.restore-suppressed'))).toBeNull()
  expect(sessions.get(1).user).toEqual(identities['other@school.test'])
  await peer.reload()
  await expect.poll(() => mock.matching('/auth/refresh').length).toBe(refreshes + 2)
  await expect(peer).toHaveURL(/\/admin\//)
})

test('a lost renewal response during logout-all remains unresolved after reload', async ({ page, context }) => {
  const sessions = new Map()
  const mock = await mockSession(context, sessions, 1, { loginLifetime: -1 })
  await signInAdmin(page)
  const refreshes = mock.matching('/auth/refresh').length
  mock.failNextRefresh('network')
  const logoutResult = await startLogoutEverywhere(page)
  expect(await logoutResult()).toEqual(['RECOVERY_REQUIRED'])
  await expect(page.getByRole('alert')).toContainText('Session recovery required')
  expect(mock.matching('/auth/refresh')).toHaveLength(refreshes + 1)
  expect(mock.matching('/auth/logout-all')).toHaveLength(0)
  expect(await page.evaluate(() => globalThis.localStorage.getItem('schoolhub.portal.restore-suppressed'))).toBe('1')
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('Session recovery required')
  expect(mock.matching('/auth/refresh')).toHaveLength(refreshes + 1)
})

for (const [failure, code] of [['network', 'RECOVERY_REQUIRED'], ['unauthorized', 'UNAUTHORIZED']]) {
  test('logout-all ' + failure + ' remains unconfirmed after one attempt', async ({ page, context }) => {
    const sessions = new Map()
    const mock = await mockSession(context, sessions, 1, { logoutFailure: failure, loginLifetime: -1 })
    await signInAdmin(page)
    const refreshes = mock.matching('/auth/refresh').length
    const logoutResult = await startLogoutEverywhere(page)
    expect(await logoutResult()).toEqual([code])
    expect(mock.matching('/auth/logout-all')).toHaveLength(1)
    expect(mock.matching('/auth/refresh')).toHaveLength(refreshes + 1)
    expect(sessions.size).toBe(1)
    expect(await page.evaluate(async () => (await import('/src/app/store.js')).store.getState().auth.user)).toBeNull()
    expect(await page.evaluate(() => globalThis.localStorage.getItem('schoolhub.portal.restore-suppressed'))).toBe('1')
  })
}
