import { expect, mockPassword, test } from './fixtures/mock-api.js'
import { apiBase, dashboardHeading, logIn, signInButton } from './helpers/portal.js'

const path = '/admin/enquiries'
const timestamp = '2026-12-20T10:00:00.000Z'
const message = '<img src=x onerror=alert(1)>\n' + 'longmessage'.repeat(150)
const active = { _id: 'b'.repeat(24), name: 'First in server order', email: 'sender@example.test', message,
  archived: false, createdAt: timestamp, updatedAt: timestamp }
const archived = { ...active, _id: 'a'.repeat(24), name: 'Second in server order', message: 'An archived enquiry',
  archived: true, archiveReason: 'Archived fixture' }

function reply(data, page = 1, total = data.length) {
  return { success: true, data, pagination: { page, limit: 25, total, totalPages: Math.ceil(total / 25) } }
}

async function signIn(page, mock, role = 'admin') {
  await page.goto('/login')
  await expect(signInButton(page)).toBeEnabled()
  await logIn(page, role + '@school.test', mockPassword)
  await expect(dashboardHeading(page, role)).toBeVisible()
  expect(mock.count('/auth/me')).toBe(1)
}

async function mockInbox(page, respond) {
  const calls = []
  await page.route((url) => url.origin + url.pathname === apiBase + path, (route) => {
    const request = route.request()
    const query = Object.fromEntries(new URL(request.url()).searchParams)
    expect(request.method()).toBe('GET')
    expect(query).toEqual({ page: expect.stringMatching(/^\d+$/), limit: '25' })
    calls.push(Number(query.page))
    return respond(route, calls.at(-1), calls.length)
  })
  return calls
}

test('applies bounded enquiry filters on submit and preserves them during paging', async ({ page, mock }) => {
  await signIn(page, mock)
  const queries = []
  await page.route((url) => url.origin + url.pathname === apiBase + path, (route) => {
    const query = Object.fromEntries(new URL(route.request().url()).searchParams)
    queries.push(query)
    return route.fulfill({ json: reply([query.status === 'archived' ? archived : active], Number(query.page), 26) })
  })
  await page.goto(path)
  await expect(page.getByRole('rowheader', { name: active.name })).toBeVisible()
  const initial = queries.length
  const reference = page.getByRole('searchbox', { name: 'Visitor reference' })
  const apply = page.getByRole('button', { name: 'Apply filters' })
  await reference.fill('.*')
  await apply.click()
  await expect(reference).toHaveAttribute('aria-invalid', 'true')
  expect(queries).toHaveLength(initial)
  await reference.fill(archived._id.toUpperCase())
  await page.getByLabel('Sender email').fill(' SENDER@EXAMPLE.TEST ')
  await page.getByLabel('Visibility').selectOption('archived')
  expect(queries).toHaveLength(initial)
  await apply.click()
  await expect(page.getByRole('rowheader', { name: archived.name })).toBeVisible()
  const expected = { reference: archived._id, email: archived.email, status: 'archived', limit: '25' }
  expect(queries.at(-1)).toEqual({ ...expected, page: '1' })
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByText(/Page 2 of 2/)).toBeVisible()
  expect(queries.at(-1)).toEqual({ ...expected, page: '2' })
  await page.getByRole('button', { name: 'Reset filters' }).click()
  await expect(page.getByRole('rowheader', { name: active.name })).toBeVisible()
  expect(queries.at(-1)).toEqual({ page: '1', limit: '25' })
})

test('preserves server order and renders complete enquiry text with read-only pagination', async ({ page, mock }) => {
  await signIn(page, mock)
  const calls = await mockInbox(page, (route, number) => route.fulfill({
    json: number === 1 ? reply([active, archived], 1, 26) : reply([{ ...active, name: 'Page two sender' }], 2, 26),
  }))
  await page.setViewportSize({ width: 375, height: 850 })
  await page.goto(path)
  const table = page.getByRole('table', { name: 'Enquiries' })
  await expect(table.getByRole('rowheader')).toHaveText([active.name, archived.name])
  await expect(table.getByText(active.email).first()).toBeVisible()
  await expect(table.locator('p').filter({ hasText: '<img src=x onerror=alert(1)>' })).toHaveJSProperty('textContent', message)
  await expect(table.locator('img, script')).toHaveCount(0)
  await expect(table.locator('time').first()).toHaveAttribute('datetime', timestamp)
  await expect(table.getByText('Active', { exact: true })).toBeVisible()
  await expect(table.getByText('Archived fixture')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(table.getByRole('rowheader')).toHaveText(['Page two sender'])
  await expect(page.getByRole('button', { name: 'Next page' })).toBeDisabled()
  expect(calls.slice(0, -1).every((number) => number === 1)).toBe(true)
  expect(calls.at(-1)).toBe(2)
  await expect(page.getByRole('button', { name: /edit|archive|delete|assign|reply/i })).toHaveCount(0)
})

test('recovers from an out-of-range page with a single explicit return to the first page', async ({ page, mock }) => {
  await signIn(page, mock)
  let total = 26
  const calls = await mockInbox(page, (route, number) => route.fulfill({
    json: total ? reply([active], number, total) : reply([], number),
  }))
  await page.goto(path)
  const next = page.getByRole('button', { name: 'Next page' })
  await expect(next).toBeEnabled()
  const firstPageCalls = [...calls]
  total = 0
  await next.click()
  await expect(page.getByRole('heading', { name: 'Page unavailable' })).toBeVisible()
  expect(firstPageCalls.every((number) => number === 1)).toBe(true)
  expect(calls).toEqual([...firstPageCalls, 2])
  await page.getByRole('button', { name: 'Return to first page' }).click()
  await expect(page.getByRole('heading', { name: 'No enquiries' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Pagination' })).toContainText('0 items')
  expect(calls).toEqual([...firstPageCalls, 2, 1])
})

test('rejects failed, malformed record and malformed pagination responses and supports retry', async ({ page, mock }) => {
  await signIn(page, mock)
  const responses = [
    { status: 500, json: { success: false, code: 'INTERNAL', message: 'Synthetic failure' } },
    { json: reply([{ ...active, _id: 123 }]) },
    { json: reply([{ ...active, _id: 'invalid' }]) },
    { json: reply([{ ...active, archived: 'false', createdAt: 'not a date' }]) },
    { json: reply([active], 2) },
    { json: { ...reply([active]), pagination: { ...reply([active]).pagination, limit: 101 } } },
    { json: reply([active]) },
  ]
  let responseIndex = 0
  const calls = await mockInbox(page, (route) => route.fulfill(responses[responseIndex]))
  await page.goto(path)
  for (let index = 0; index < responses.length - 1; index += 1) {
    await expect(page.getByRole('alert')).toContainText(index ? 'unexpected response' : 'could not complete')
    await expect(page.getByText(active.email)).toHaveCount(0)
    const reads = calls.length
    responseIndex = index + 1
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect.poll(() => calls.length).toBe(reads + 1)
  }
  await expect(page.getByText(active.email)).toBeVisible()
})

test('cancels the obsolete list on navigation and keeps the new result', async ({ page, mock }) => {
  await signIn(page, mock)
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const settled = Promise.withResolvers()
  let phase = 'initial'
  const calls = await mockInbox(page, async (route) => {
    if (phase === 'initial') return route.fulfill({
      status: 500, json: { success: false, code: 'INTERNAL', message: 'Synthetic failure' },
    })
    if (phase === 'returned') return route.fulfill({ json: reply([active]) })
    started.resolve()
    await release.promise
    try {
      await route.fulfill({ json: reply([{ ...active, name: 'Obsolete enquiry' }]) })
    } finally {
      settled.resolve()
    }
  })
  try {
    await page.goto(path)
    await expect(page.getByRole('alert')).toContainText('could not complete')
    const initialReads = calls.length
    phase = 'pending'
    await page.getByRole('button', { name: 'Try again' }).click()
    await started.promise
    const cancelled = page.waitForEvent('requestfailed', { predicate: (request) => request.url().startsWith(apiBase + path) })
    await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
    await cancelled
    await dashboardHeading(page, 'admin').waitFor()
    expect(calls).toHaveLength(initialReads + 1)
    phase = 'returned'
    await page.getByRole('navigation', { name: 'Administration tools' }).getByRole('link', { name: 'Enquiries' }).click()
    await expect(page.getByText(active.name, { exact: true })).toBeVisible()
    release.resolve()
    await settled.promise
    await expect(page.getByText('Obsolete enquiry')).toHaveCount(0)
    expect(calls.length).toBeGreaterThan(initialReads + 1)
  } finally {
    release.resolve()
  }
})

test('signed-out and non-admin direct visits are denied before reading enquiries', async ({ page, mock }) => {
  const calls = await mockInbox(page, (route) => route.abort())
  await page.goto(path)
  await expect(page).toHaveURL(/\/login$/)
  await expect(signInButton(page)).toBeEnabled()
  expect(mock.count('/auth/refresh')).toBe(1)
  await logIn(page, 'teacher@school.test', mockPassword)
  await expect(dashboardHeading(page, 'teacher')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Enquiries' })).toHaveCount(0)
  await page.goto(path)
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  expect(calls).toEqual([])
})

for (const fail of [false, true]) {
  test('shows the original enquiry reference and reports clipboard ' + (fail ? 'failure' : 'success'), async ({ page, mock }) => {
    await page.addInitScript((reject) => {
      Object.defineProperty(globalThis.navigator, 'clipboard', { value: { async writeText(value) {
        if (reject) throw new Error('Clipboard denied in fixture')
        document.body.dataset.copied = value
      } } })
    }, fail)
    await signIn(page, mock)
    await mockInbox(page, (route) => route.fulfill({ json: reply([active]) }))
    await page.goto(path)
    const opener = page.getByRole('button', { name: 'View enquiry for ' + active.name })
    await opener.press('Enter')
    const details = page.getByRole('dialog', { name: 'Enquiry details' })
    await expect(details.getByText(active._id, { exact: true })).toBeVisible()
    await expect(details.locator('img, script')).toHaveCount(0)
    await details.getByRole('button', { name: 'Copy reference' }).click()
    await expect(details.getByRole(fail ? 'alert' : 'status')).toContainText(fail ? 'Copy failed' : 'Reference copied')
    if (!fail) await expect(page.locator('body')).toHaveAttribute('data-copied', active._id)
    else await expect(page.locator('body')).not.toHaveAttribute('data-copied', active._id)
    await page.keyboard.press('Escape')
    await expect(opener).toBeFocused()
  })
}
