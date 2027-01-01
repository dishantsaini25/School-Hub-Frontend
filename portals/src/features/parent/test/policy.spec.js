import { parentEmails } from '../../../../e2e/fixtures/dashboard-data.js'
import { expect, mockPassword, test } from '../../../../e2e/fixtures/mock-api.js'
import { apiBase, dashboardHeading, logIn, portalOrigin, signOut } from '../../../../e2e/helpers/portal.js'

const routeUrl = apiBase + '/ai/query'
const question = 'When does the library open?'
const newerQuestion = 'How can I borrow a library book?'
const answer = 'The library opens at 8 a.m.'
const docId = '500000000000000000000001'
const response = (text = answer) => ({
  answer: text, grounded: true, sources: [{ title: 'Library guide', docId, excerpt: text }],
})
const fallback = { answer: 'No verified information. Please contact the school office.', grounded: false, sources: [] }
const field = (page) => page.getByRole('textbox', { name: /Policy question/ })
const askButton = (page) => page.getByRole('button', { name: 'Ask a question' })
const result = (page) => page.getByRole('region', { name: 'Verified policy answer' })

async function mockPolicy(page, getReply) {
  const calls = []
  await page.route((url) => url.origin + url.pathname === routeUrl, async (route) => {
    const headers = {
      'Access-Control-Allow-Origin': portalOrigin,
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
    }
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    expect(request.method()).toBe('POST')
    expect(new URL(request.url()).search).toBe('')
    expect(request.headers().authorization).toMatch(/^Bearer mock-bearer-\d+$/)
    const body = request.postDataJSON()
    expect(Object.keys(body)).toEqual(['question'])
    calls.push(body.question)
    const { data, status = 200, code } = await getReply(body.question)
    if (request.failure()) return
    return route.fulfill({ status, headers, json: code
      ? { success: false, code, message: 'Synthetic diagnostic', fieldErrors: {} }
      : { success: true, message: 'OK', data } })
  })
  return calls
}

async function signInToPolicy(page, email = parentEmails.primary) {
  if (new URL(page.url()).pathname !== '/login') await page.goto('/login')
  await logIn(page, email, mockPassword)
  await expect(dashboardHeading(page, 'parent')).toBeVisible()
  if (email === parentEmails.empty) await expect(page.getByRole('heading', { name: 'No linked children' })).toBeVisible()
  await page.getByRole('link', { name: 'Policy Assistance' }).click()
  await expect(page.getByRole('heading', { name: 'Policy Assistance' })).toBeVisible()
}

async function ask(page, value) {
  await field(page).fill(value)
  await askButton(page).click()
}

test('a parent without linked children can ask an authenticated general policy question', async ({ page, mock }) => {
  const literal = '<strong>The library opens at 8 a.m.</strong>'
  const calls = await mockPolicy(page, () => ({ data: response(literal) }))
  await signInToPolicy(page, parentEmails.empty)
  const childReads = mock.count('/parent/children')
  expect(calls).toEqual([])
  await ask(page, '  ' + question + '  ')
  await expect(result(page)).toBeVisible()
  await expect(result(page).getByText('Library guide')).toBeVisible()
  await expect(result(page).locator('blockquote')).toHaveText(literal)
  await expect(result(page).locator('strong')).toHaveCount(0)
  expect(calls).toEqual([question])
  expect(mock.count('/parent/children')).toBe(childReads)
})

test('the no-answer response shows the backend fallback without citations', async ({ page, mock }) => {
  const calls = await mockPolicy(page, () => ({ data: fallback }))
  await signInToPolicy(page)
  await ask(page, question)
  await expect(page.getByRole('heading', { name: 'No verified answer' })).toBeVisible()
  await expect(page.getByText(fallback.answer)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Sources' })).toHaveCount(0)
  expect(calls).toEqual([question])
  expect(mock.count('/auth/login')).toBe(1)
})

test('bad lengths and prohibited input produce field errors without any POST', async ({ page, mock }) => {
  const calls = await mockPolicy(page, () => ({ data: response() }))
  await signInToPolicy(page)
  for (const input of [' ab ', 'x'.repeat(501), 'Find a student ID']) {
    await ask(page, input)
    await expect(field(page)).toHaveAttribute('aria-invalid', 'true')
    await expect(field(page)).toBeFocused()
  }
  expect(calls).toEqual([])
  expect(mock.count('/auth/login')).toBe(1)
})

test('a malformed response never renders unverified text or sources', async ({ page, mock }) => {
  const calls = await mockPolicy(page, () => ({ data: { ...response(), sources: [] } }))
  await signInToPolicy(page)
  await ask(page, question)
  await expect(page.getByRole('alert')).toContainText('The service returned an unexpected response.')
  await expect(page.getByText(answer)).toHaveCount(0)
  await expect(result(page)).toHaveCount(0)
  expect(calls).toEqual([question])
  expect(mock.count('/auth/login')).toBe(1)
})

test('provider failure displays safe feedback and retries only on request', async ({ page, mock }) => {
  let unavailable = true
  const calls = await mockPolicy(page, () => unavailable ? { status: 500, code: 'INTERNAL' } : { data: response() })
  await signInToPolicy(page)
  await ask(page, question)
  await expect(page.getByRole('alert')).toContainText('Policy assistance is unavailable')
  await expect(page.getByText('Synthetic diagnostic')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'No verified answer' })).toHaveCount(0)
  expect(calls).toEqual([question])
  unavailable = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(result(page)).toBeVisible()
  expect(calls).toEqual([question, question])
  expect(mock.count('/auth/login')).toBe(1)
})

test('editing cancels the old policy request before a newer question can settle', async ({ page, mock }) => {
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const oldText = 'The old policy result.'
  const calls = await mockPolicy(page, async (value) => {
    if (value !== question) return { data: response() }
    started.resolve()
    await release.promise
    return { data: response(oldText) }
  })
  try {
    await signInToPolicy(page)
    await ask(page, question)
    await started.promise
    await expect(page.getByRole('status').filter({ hasText: 'Checking school policies' })).toBeVisible()
    await expect(askButton(page)).toBeDisabled()
    const cancelled = page.waitForEvent('requestfailed', { predicate: (request) =>
      request.method() === 'POST' && request.url() === routeUrl && request.postDataJSON().question === question })
    await ask(page, newerQuestion)
    expect((await cancelled).failure()?.errorText).toBe('net::ERR_ABORTED')
    release.resolve()
    await expect(result(page)).toBeVisible()
    await expect(page.getByText(oldText)).toHaveCount(0)
    expect(calls).toEqual([question, newerQuestion])
    expect(mock.count('/auth/login')).toBe(1)
  } finally { release.resolve() }
})

test('sign-out cancels work and the next Parent account receives an empty policy page', async ({ page, mock }) => {
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const calls = await mockPolicy(page, async (value) => {
    if (value !== question) {
      started.resolve()
      await release.promise
    }
    return { data: response() }
  })
  try {
    await signInToPolicy(page)
    await ask(page, question)
    await expect(result(page)).toBeVisible()
    await ask(page, newerQuestion)
    await started.promise
    const cancelled = page.waitForEvent('requestfailed', { predicate: (request) =>
      request.method() === 'POST' && request.url() === routeUrl && request.postDataJSON().question === newerQuestion })
    await signOut(page)
    await expect(page).toHaveURL(/\/login$/)
    expect((await cancelled).failure()?.errorText).toBe('net::ERR_ABORTED')
    await signInToPolicy(page, parentEmails.other)
    release.resolve()
    await expect(field(page)).toHaveValue('')
    await expect(result(page)).toHaveCount(0)
    await expect(page.getByText(answer)).toHaveCount(0)
    expect(calls).toEqual([question, newerQuestion])
    expect(mock.count('/auth/login')).toBe(2)
  } finally { release.resolve() }
})

test('signing back into the same account does not restore the previous answer or question', async ({ page, mock }) => {
  const calls = await mockPolicy(page, () => ({ data: response() }))
  await signInToPolicy(page)
  await ask(page, question)
  await expect(result(page)).toBeVisible()
  await signOut(page)
  await expect(page).toHaveURL(/\/login$/)
  await signInToPolicy(page)
  await expect(field(page)).toHaveValue('')
  await expect(result(page)).toHaveCount(0)
  expect(calls).toEqual([question])
  expect(mock.count('/auth/login')).toBe(2)
})

test('the Parent route rejects signed-out visitors and callers with another role', async ({ page, mock }) => {
  const calls = await mockPolicy(page, () => ({ data: response() }))
  await page.goto('/parent/policy')
  await expect(page).toHaveURL(/\/login$/)
  await logIn(page, 'teacher@school.test', mockPassword)
  await expect(dashboardHeading(page, 'teacher')).toBeVisible()
  await page.goto('/parent/policy')
  await expect(page).toHaveURL(/\/forbidden$/)
  await expect(field(page)).toHaveCount(0)
  expect(calls).toEqual([])
  expect(mock.count('/auth/login')).toBe(1)
})
