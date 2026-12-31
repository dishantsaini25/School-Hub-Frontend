import { expect, mockFailure, mockPassword, mockSuccess, test } from '../../../../e2e/fixtures/mock-api.js'
import { apiBase, dashboardHeading, logIn, portalOrigin, signInButton } from '../../../../e2e/helpers/portal.js'
import { announcementRecoveryKey } from './recovery.js'

const mountPath = '/src/features/admin/announcements/test-mount.js'
const firstEmail = 'admin@school.test'
const otherEmail = 'admin2@school.test'
const firstId = '000000000000000000000011'
const otherId = '000000000000000000000012'
const sent = (count) => ({ ...mockSuccess({ sent: count }), status: 201 })
const headers = { 'Access-Control-Allow-Origin': portalOrigin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const message = (page) => page.getByRole('textbox', { name: 'Announcement message' })
const review = (page) => page.getByRole('button', { name: 'Review announcement' })
const confirm = (page) => page.getByRole('dialog').getByRole('button', { name: 'Send announcement' })

async function intercept(page, mock, reply) {
  mock.parent.users[firstEmail] = { _id: firstId, name: 'Synthetic admin', role: 'admin' }
  mock.parent.users[otherEmail] = { _id: otherId, name: 'Other synthetic admin', role: 'admin' }
  let issued
  const calls = []
  page.on('response', (response) => {
    if (response.status() === 200 && [apiBase + '/auth/login', apiBase + '/auth/refresh'].includes(response.url())) {
      issued = response.json().then((body) => body.data)
    }
  })
  await page.route(apiBase + '/admin/announcements', async (route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    expect(request.method()).toBe('POST')
    const session = await issued
    expect(session?.user.role).toBe('admin')
    expect(await request.headerValue('authorization')).toBe(`Bearer ${session.accessToken}`)
    calls.push({ actorId: session.user._id, body: request.postDataJSON() })
    const result = await (typeof reply === 'function' ? reply(calls.at(-1)) : reply)
    if (request.failure()) return
    if (result === 'network-failure') await route.abort('failed')
    else await route.fulfill({ status: result.status, json: result.body, headers })
  })
  return calls
}

async function mount(page) {
  await page.evaluate(async (path) => { (await import(path)).mountAnnouncements() }, mountPath)
}

async function open(page, email = firstEmail) {
  await page.goto('/login')
  await expect(signInButton(page)).toBeEnabled()
  await logIn(page, email, mockPassword)
  await expect(dashboardHeading(page, email === 'teacher@school.test' ? 'teacher' : 'admin')).toBeVisible()
  await mount(page)
}

async function prepare(page, role = 'teacher', text = 'Synthetic school notice') {
  await page.getByRole('combobox', { name: 'Audience' }).selectOption(role)
  await message(page).fill(text)
  await review(page).click()
}

async function switchActor(page, email) {
  await page.evaluate(async ({ path, credentials }) => {
    await (await import(path)).switchAnnouncementTestActor(credentials)
  }, { path: mountPath, credentials: { email, password: mockPassword } })
}

for (const [count, role, label] of [[4, 'teacher', 'Teachers'], [0, 'parent', 'Parents']]) {
  test(`confirms the audience and displays ${count} actual recipients`, async ({ page, mock }) => {
    const calls = await intercept(page, mock, sent(count))
    await open(page)
    await prepare(page, role, '  Synthetic school notice  ')
    const dialog = page.getByRole('dialog', { name: 'Confirm announcement' })
    await expect(dialog).toHaveAccessibleDescription(new RegExp(`selected audience: ${label}`))
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
    expect(calls).toHaveLength(0)
    await confirm(page).click()
    await expect(page.getByText(`Announcement sent to ${count} recipients.`)).toBeVisible()
    expect(calls).toEqual([{ actorId: firstId, body: { role, text: 'Synthetic school notice' } }])
    await expect(message(page)).toHaveValue('')
    await expect(review(page)).toBeEnabled()
    expect(await page.evaluate((key) => globalThis.localStorage.getItem(key), announcementRecoveryKey(firstId))).toBeNull()
  })
}

test('validates the audience and message and cancelling confirmation sends nothing', async ({ page, mock }) => {
  const calls = await intercept(page, mock, sent(1))
  await open(page)
  await review(page).click()
  const audience = page.getByRole('combobox', { name: 'Audience' })
  await expect(audience).toHaveAccessibleDescription('Choose the role that should receive this message. Select an audience.')
  await expect(audience).toBeFocused()
  await expect(message(page)).toHaveAttribute('aria-invalid', 'true')
  await expect(message(page)).toHaveAccessibleDescription(/Enter an announcement of 1 to 2000 characters/)
  await page.getByRole('combobox', { name: 'Audience' }).selectOption('student')
  await message(page).fill('a'.repeat(2001))
  await review(page).click()
  await expect(message(page)).toBeFocused()
  await expect(page.getByText('2001 / 2000 characters', { exact: true })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await prepare(page, 'student', 'Notice pending approval')
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(review(page)).toBeFocused()
  await expect(message(page)).toHaveValue('Notice pending approval')
  expect(calls).toHaveLength(0)
})

test('duplicate confirmation cannot send twice and uncertain delivery requires explicit acknowledgment after reload', async ({ page, mock }) => {
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const calls = await intercept(page, mock, async () => {
    started.resolve()
    await release.promise
    return 'network-failure'
  })
  await open(page)
  await prepare(page)
  try {
    await confirm(page).dblclick()
    await started.promise
    await expect(confirm(page)).toBeDisabled()
    await expect(page.getByText('Sending announcement…')).toBeVisible()
    expect(calls).toHaveLength(1)
    const marker = await page.evaluate((key) => JSON.parse(globalThis.localStorage.getItem(key)), announcementRecoveryKey(firstId))
    expect(marker).toEqual({ version: 1, actorId: firstId, attemptId: expect.any(String) })
    await page.reload()
    await expect(dashboardHeading(page, 'admin')).toBeVisible()
    await mount(page)
  } finally {
    release.resolve()
  }
  await expect(page.getByText(/previous announcement may already have been delivered/)).toBeVisible()
  await expect(page.getByText(/no announcement history or duplicate protection/)).toBeVisible()
  await expect(message(page)).toHaveValue('')
  await expect(review(page)).toBeDisabled()
  const acknowledge = page.getByRole('button', { name: 'Acknowledge duplicate risk' })
  await expect(acknowledge).toBeDisabled()
  await page.getByRole('checkbox', { name: /new announcement may duplicate/ }).check()
  await acknowledge.click()
  await expect(review(page)).toBeEnabled()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(calls).toHaveLength(1)
})

test('malformed success remains unresolved and a rejected storage write sends nothing', async ({ page, mock }) => {
  const calls = await intercept(page, mock, { ...mockSuccess({ sent: 'one' }), status: 201 })
  await open(page)
  await prepare(page)
  await confirm(page).click()
  await expect(page.getByText(/previous announcement may already have been delivered/)).toBeVisible()
  await expect(page.getByText(/Announcement sent to/)).toHaveCount(0)
  await page.getByRole('checkbox', { name: /new announcement may duplicate/ }).check()
  await page.getByRole('button', { name: 'Acknowledge duplicate risk' }).click()
  await prepare(page)
  await page.evaluate((prefix) => {
    const original = globalThis.Storage.prototype.setItem
    globalThis.Storage.prototype.setItem = function (key, value) {
      if (key === prefix) throw new Error('Synthetic storage failure')
      original.call(this, key, value)
    }
  }, announcementRecoveryKey(firstId))
  await confirm(page).click()
  await expect(page.getByText(/recovery marker could not be saved/)).toBeVisible()
  await expect(review(page)).toBeDisabled()
  expect(calls).toHaveLength(1)
})

test('authorization denial suppresses sending and does not label a definitive denial uncertain', async ({ page, mock }) => {
  const calls = await intercept(page, mock, mockFailure(403, 'FORBIDDEN'))
  await open(page)
  await prepare(page)
  await confirm(page).click()
  await expect(page.getByRole('heading', { name: 'Announcement access denied' })).toBeVisible()
  await expect(review(page)).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Announcement recovery' })).toHaveCount(0)
  expect(calls).toHaveLength(1)
  await switchActor(page, 'teacher@school.test')
  await expect(page.getByRole('heading', { name: 'Administrator access required' })).toBeVisible()
  await expect(review(page)).toHaveCount(0)
})

test('a late response cannot expose the earlier admin draft or resolve that admin’s recovery in another account', async ({ page, mock }) => {
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const calls = await intercept(page, mock, async () => {
    started.resolve()
    await release.promise
    return sent(7)
  })
  await open(page)
  await prepare(page, 'admin', 'First admin draft')
  try {
    await confirm(page).click()
    await started.promise
    await switchActor(page, otherEmail)
    await expect(message(page)).toHaveValue('')
    await expect(review(page)).toBeEnabled()
    await expect(page.getByText('First admin draft')).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Announcement recovery' })).toHaveCount(0)
  } finally {
    release.resolve()
  }
  await switchActor(page, firstEmail)
  await expect(page.getByText(/previous announcement may already have been delivered/)).toBeVisible()
  await expect(page.getByText('Announcement sent to 7 recipients.')).toHaveCount(0)
  expect(calls).toHaveLength(1)
})

test('a definitive rejection preserves the draft and requires a new confirmation', async ({ page, mock }) => {
  let response = mockFailure(400, 'INVALID')
  const calls = await intercept(page, mock, () => response)
  await open(page)
  await prepare(page, 'student')
  await confirm(page).click()
  await expect(page.getByRole('alert')).toContainText('The server rejected the announcement.')
  await expect(message(page)).toHaveValue('Synthetic school notice')
  await expect(page.getByRole('combobox', { name: 'Audience' })).toHaveValue('student')
  await expect(page.getByRole('region', { name: 'Announcement recovery' })).toHaveCount(0)
  expect(calls).toHaveLength(1)
  response = sent(1)
  await review(page).press('Enter')
  expect(calls).toHaveLength(1)
  await confirm(page).click()
  await expect(page.getByText('Announcement sent to 1 recipient.')).toBeVisible()
  expect(calls).toEqual(Array.from({ length: 2 }, () => ({
    actorId: firstId, body: { role: 'student', text: 'Synthetic school notice' },
  })))
})

test('long confirmation text fits mobile, tablet and desktop and supports Escape', async ({ page, mock }, testInfo) => {
  const calls = await intercept(page, mock, sent(1))
  await open(page)
  await page.getByRole('combobox', { name: 'Audience' }).selectOption('student')
  await message(page).fill('a'.repeat(2000))
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(page.getByText('2000 / 2000 characters', { exact: true })).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath(`compose-${width}.png`), fullPage: true })
  }
  await prepare(page, 'student', 'a'.repeat(2000))
  const dialog = page.getByRole('dialog')
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(confirm(page)).toBeVisible()
    const preview = dialog.getByRole('region', { name: 'Message preview' })
    await preview.focus()
    await expect(preview).toBeFocused()
    expect(await dialog.evaluate((node) => {
      const root = globalThis.document.documentElement
      return node.scrollWidth <= node.clientWidth && root.scrollWidth <= root.clientWidth
    })).toBe(true)
    expect(await preview.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`confirmation-${width}.png`) })
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(review(page)).toBeFocused()
  expect(calls).toHaveLength(0)
})
