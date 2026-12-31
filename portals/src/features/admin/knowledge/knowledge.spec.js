import { expect, mockFailure, mockPassword, mockSuccess, test } from '../../../../e2e/fixtures/mock-api.js'
import { apiBase, dashboardHeading, logIn, portalOrigin, signInButton } from '../../../../e2e/helpers/portal.js'
import { knowledgeRecoveryKey } from './recovery.js'

const mountPath = '/src/features/admin/knowledge/test-mount.js'
const firstEmail = 'admin@school.test'
const secondEmail = 'admin2@school.test'
const id = (n) => n.toString(16).padStart(24, '0')
const firstActor = id(40)
const secondActor = id(41)
const headers = { 'Access-Control-Allow-Origin': portalOrigin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS' }
const denied = mockFailure(403, 'FORBIDDEN')
const sample = (n, data = {}) => ({ _id: id(n), title: `Policy document ${n}`, category: 'faq', audience: 'teacher', uploadedBy: firstActor,
  createdAt: '2026-12-10T00:00:00.000Z', updatedAt: '2026-12-10T00:00:00.000Z', archived: false, ...data })

async function intercept(page, mock, rows = []) {
  mock.parent.users[firstEmail] = { _id: firstActor, name: 'Synthetic admin', role: 'admin' }
  mock.parent.users[secondEmail] = { _id: secondActor, name: 'Other synthetic admin', role: 'admin' }
  const state = { rows, calls: [] }
  let issued
  let nextId = 100
  page.on('response', (response) => {
    if (response.status() === 200 && [apiBase + '/auth/login', apiBase + '/auth/refresh'].includes(response.url())) {
      issued = response.json().then((body) => body.data)
    }
  })
  await page.route((url) => url.href.startsWith(apiBase + '/admin/knowledge') &&
    /^\/api\/v1\/admin\/knowledge(?:\/[a-f0-9]{24})?$/.test(url.pathname), async (route) => {
    const request = route.request()
    const method = request.method()
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const session = await issued
    expect(session?.user.role).toBe('admin')
    expect(await request.headerValue('authorization')).toBe(`Bearer ${session.accessToken}`)
    const url = new URL(request.url())
    expect(url.search).toBe('')
    const last = url.pathname.split('/').at(-1)
    const docId = last === 'knowledge' ? null : last
    const body = method === 'GET' ? undefined : request.postDataJSON()
    const call = { method, docId, body, actorId: session.user._id }
    state.calls.push(call)

    function respond() {
      if (method === 'GET') {
        expect(docId).toBeNull()
        return mockSuccess(state.rows.filter((row) => !row.archived))
      }
      if (method === 'POST') {
        expect(docId).toBeNull()
        const { title, category, audience } = body
        const stored = sample(nextId++, { title, category, audience, uploadedBy: call.actorId })
        state.rows.unshift(stored)
        return { ...mockSuccess({ docId: stored._id, chunkCount: 2 }), status: 201 }
      }
      expect(method).toBe('DELETE')
      const row = state.rows.find(({ _id, archived }) => _id === docId && !archived)
      if (!row) return mockFailure(404, 'NOT_FOUND')
      Object.assign(row, { archived: true, archiveReason: body.reason })
      return mockSuccess(row)
    }

    const reply = await (state.intercept ? state.intercept(call, respond) : respond())
    if (request.failure()) return
    if (reply === 'network-failure') await route.abort('failed')
    else await route.fulfill({ status: reply.status, json: reply.body, headers })
  })
  return state
}

const writes = (state) => state.calls.filter(({ method }) => method !== 'GET')
const add = (page) => page.getByRole('button', { name: 'Add document' })
const dialog = (page) => page.getByRole('dialog')
const confirm = (page) => dialog(page).getByRole('button', { name: 'Confirm ingestion' })
const policyText = 'Synthetic policy text for the test audience.'

async function mount(page) {
  await page.evaluate(async (path) => (await import(path)).mountKnowledge(), mountPath)
  await expect(page.getByRole('heading', { name: 'Knowledge management' })).toBeVisible()
}

async function open(page) {
  await page.goto('/login')
  await expect(signInButton(page)).toBeEnabled()
  await logIn(page, firstEmail, mockPassword)
  await expect(dashboardHeading(page, 'admin')).toBeVisible()
  await mount(page)
}

async function fill(page, title = 'Synthetic policy', { approve = true, text = policyText } = {}) {
  await add(page).click()
  await dialog(page).getByRole('textbox', { name: 'Title' }).fill(title)
  await dialog(page).getByRole('combobox', { name: 'Category' }).fill('fa')
  await dialog(page).getByRole('option', { name: 'FAQ' }).click()
  await dialog(page).getByRole('combobox', { name: 'Audience' }).fill('teach')
  await dialog(page).getByRole('option', { name: 'Teachers' }).click()
  await dialog(page).getByRole('textbox', { name: 'Policy text' }).fill(text)
  if (approve) await dialog(page).getByRole('checkbox', { name: /confirm this document is approved/ }).check()
  await dialog(page).getByRole('button', { name: 'Review ingestion' }).click()
}

async function acknowledge(page) {
  await page.getByRole('button', { name: 'Review current documents' }).click()
  await expect(page.getByText(/matching title or other metadata does not establish/)).toBeVisible()
  const button = page.getByRole('button', { name: 'Acknowledge unresolved outcome' })
  await expect(button).toBeDisabled()
  await page.getByRole('checkbox', { name: /previous outcome is unresolved/ }).check()
  await button.click()
}

async function switchActor(page, email) {
  await page.evaluate(async ({ path, credentials }) => {
    await (await import(path)).switchKnowledgeTestActor(credentials)
  }, { path: mountPath, credentials: { email, password: mockPassword } })
}

test('lists metadata only, confirms approved ingestion and reports the exact document and chunk count', async ({ page, mock }) => {
  const state = await intercept(page, mock, [sample(1, { chunks: ['Not for the UI'], vectors: [[23]], text: 'Raw content not for the UI' })])
  await open(page)
  await expect(page.getByRole('rowheader', { name: 'Policy document 1' })).toBeVisible()
  await expect(page.getByText(/Not for the UI/i)).toHaveCount(0)
  await expect(page.getByText('23', { exact: true })).toHaveCount(0)
  await fill(page, ' Synthetic policy ', { text: ` ${policyText} ` })
  await expect(dialog(page)).toHaveAccessibleName('Confirm ingestion')
  await expect(dialog(page).getByText('Teachers', { exact: true })).toBeVisible()
  await expect(dialog(page).getByText(policyText)).toHaveCount(0)
  expect(writes(state)).toHaveLength(0)
  await confirm(page).click()
  await expect(page.getByText(`Document ${id(100)} ingested. 2 chunks created.`)).toBeVisible()
  await expect(page.getByRole('rowheader', { name: 'Synthetic policy' })).toBeVisible()
  expect(writes(state)).toEqual([{ method: 'POST', actorId: firstActor, docId: null,
    body: { title: 'Synthetic policy', text: policyText, category: 'faq', audience: 'teacher', approved: true } }])
})

test('rejects invalid fields and unsupported option text, and requires approval and separate confirmation', async ({ page, mock }) => {
  const state = await intercept(page, mock)
  await open(page)
  await add(page).click()
  for (const field of ['Category', 'Audience']) {
    await dialog(page).getByRole('combobox', { name: field }).fill('not supported')
    await expect(dialog(page).getByRole('status').filter({ hasText: 'No matching options' })).toBeVisible()
  }
  await dialog(page).getByRole('button', { name: 'Review ingestion' }).click()
  await expect(dialog(page).getByText('Select a supported category.')).toBeVisible()
  await expect(dialog(page).getByText('Select a supported audience.')).toBeVisible()
  await expect(dialog(page).getByRole('group', { name: 'Category selection' })).toHaveAccessibleDescription('Select a supported category.')
  await expect(dialog(page).getByRole('group', { name: 'Audience selection' })).toHaveAccessibleDescription('Select a supported audience.')
  await expect(dialog(page).getByRole('textbox', { name: 'Policy text' })).toHaveAccessibleDescription('Use 10 to 12,000 characters. Enter document text of 10 to 12000 characters.')
  await expect(dialog(page).getByRole('textbox', { name: 'Title' })).toHaveAttribute('aria-invalid', 'true')
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  await fill(page, 'Synthetic policy', { approve: false })
  await expect(dialog(page).getByRole('checkbox')).toHaveAccessibleDescription('Confirm approval before continuing.')
  await dialog(page).getByRole('checkbox').check()
  await dialog(page).getByRole('button', { name: 'Review ingestion' }).click()
  await dialog(page).getByRole('button', { name: 'Back to form' }).click()
  await expect(dialog(page).getByRole('textbox', { name: 'Title' })).toHaveValue('Synthetic policy')
  await dialog(page).getByRole('textbox', { name: 'Title' }).fill('Revised synthetic policy')
  await expect(dialog(page).getByRole('checkbox')).not.toBeChecked()
  await dialog(page).getByRole('button', { name: 'Review ingestion' }).click()
  await expect(dialog(page).getByRole('checkbox')).toHaveAccessibleDescription('Confirm approval before continuing.')
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  expect(writes(state)).toHaveLength(0)
})

test('archives only after confirmation with a valid reason and refreshes the active list', async ({ page, mock }) => {
  const state = await intercept(page, mock, [sample(1)])
  await open(page)
  await page.getByRole('button', { name: 'Archive for Policy document 1' }).click()
  await expect(dialog(page).getByText('FAQ', { exact: true })).toBeVisible()
  await expect(dialog(page).getByText('Teachers', { exact: true })).toBeVisible()
  await expect(dialog(page).getByRole('textbox', { name: 'Archive reason' })).toBeFocused()
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  expect(writes(state)).toHaveLength(0)
  await page.getByRole('button', { name: 'Archive for Policy document 1' }).click()
  await dialog(page).getByRole('button', { name: 'Confirm archive' }).click()
  await expect(dialog(page).getByText('Enter an archive reason of 1 to 180 characters.')).toBeVisible()
  await dialog(page).getByRole('textbox', { name: 'Archive reason' }).fill('  Replaced with approved revision  ')
  await dialog(page).getByRole('button', { name: 'Confirm archive' }).click()
  await expect(page.getByText('Document archived.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'No active knowledge documents' })).toBeVisible()
  expect(writes(state)).toEqual([{ method: 'DELETE', actorId: firstActor, docId: id(1), body: { reason: 'Replaced with approved revision' } }])
})

test('blocks duplicate ingestion and an uncertain reload requires a fresh authorized read and acknowledgment', async ({ page, mock }) => {
  const state = await intercept(page, mock)
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  let denyReads = false
  state.intercept = async (call, respond) => {
    if (call.method === 'GET') return denyReads ? denied : respond()
    respond()
    started.resolve()
    await release.promise
    return 'network-failure'
  }
  await open(page)
  await fill(page)
  try {
    await confirm(page).dblclick()
    await started.promise
    await expect(confirm(page)).toBeDisabled()
    expect(writes(state)).toHaveLength(1)
    const stored = await page.evaluate((key) => globalThis.localStorage.getItem(key), knowledgeRecoveryKey(firstActor))
    expect(stored).toMatch(/^[0-9a-f-]{36}$/i)
    await page.reload()
    await expect(dashboardHeading(page, 'admin')).toBeVisible()
    await mount(page)
  } finally {
    release.resolve()
  }
  await expect(page.getByRole('rowheader', { name: 'Synthetic policy' })).toBeVisible()
  await expect(page.getByText(/previous change has an unresolved outcome/)).toBeVisible()
  await expect(add(page)).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Acknowledge unresolved outcome' })).toHaveCount(0)
  denyReads = true
  await page.getByRole('button', { name: 'Review current documents' }).click()
  await expect(page.getByRole('heading', { name: 'Knowledge access denied' })).toBeVisible()
  await expect(page.getByRole('rowheader', { name: 'Synthetic policy' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Acknowledge unresolved outcome' })).toHaveCount(0)
  denyReads = false
  await acknowledge(page)
  await expect(add(page)).toBeEnabled()
  expect(writes(state)).toHaveLength(1)
})

test('an unverified archive stays unresolved even when the document disappears from the active list', async ({ page, mock }) => {
  const state = await intercept(page, mock, [sample(1)])
  state.intercept = (call, respond) => {
    const result = respond()
    if (call.method === 'DELETE') result.body.data = { ...result.body.data, _id: id(9) }
    return result
  }
  await open(page)
  await page.getByRole('button', { name: 'Archive for Policy document 1' }).click()
  await dialog(page).getByRole('textbox', { name: 'Archive reason' }).fill('Retired')
  await dialog(page).getByRole('button', { name: 'Confirm archive' }).dblclick()
  await expect(page.getByRole('heading', { name: 'No active knowledge documents' })).toBeVisible()
  await expect(page.getByText('Document archived.')).toHaveCount(0)
  await expect(add(page)).toBeDisabled()
  await acknowledge(page)
  await expect(add(page)).toBeEnabled()
  expect(writes(state)).toHaveLength(1)
})

test('handles provider failures conservatively and surfaces a definitive rate-limit rejection', async ({ page, mock }) => {
  const state = await intercept(page, mock)
  let failure = mockFailure(500, 'INTERNAL')
  state.intercept = (call, respond) => call.method === 'POST' ? failure : respond()
  await open(page)
  await fill(page)
  await confirm(page).click()
  await expect(page.getByText(/embedding provider is unavailable/)).toBeVisible()
  await expect(add(page)).toBeDisabled()
  await acknowledge(page)
  failure = mockFailure(429, 'LIMIT')
  await fill(page)
  await confirm(page).click()
  await expect(page.getByText(/ingestion rate limit was reached/)).toBeVisible()
  await expect(add(page)).toBeEnabled()
  await expect(page.getByRole('region', { name: 'Knowledge write recovery' })).toHaveCount(0)
  expect(writes(state)).toHaveLength(2)
})

test('blocks a write when recovery storage cannot be persisted', async ({ page, mock }) => {
  const state = await intercept(page, mock)
  await open(page)
  await fill(page)
  await page.evaluate((target) => {
    const original = globalThis.Storage.prototype.setItem
    globalThis.Storage.prototype.setItem = function (key, value) {
      if (key === target) throw new Error('Synthetic storage failure')
      original.call(this, key, value)
    }
  }, knowledgeRecoveryKey(firstActor))
  await confirm(page).click()
  await expect(page.getByText(/recovery marker could not be saved/)).toBeVisible()
  await expect(add(page)).toBeDisabled()
  expect(writes(state)).toHaveLength(0)
})

test('write denial hides cached metadata and failed authorization cannot restore controls', async ({ page, mock }) => {
  const state = await intercept(page, mock, [sample(1)])
  let revoke = false
  state.intercept = (call, respond) => revoke ? denied : respond()
  await open(page)
  await fill(page)
  revoke = true
  await confirm(page).click()
  await expect(page.getByRole('heading', { name: 'Knowledge access denied' })).toBeVisible()
  await expect(page.getByRole('rowheader', { name: 'Policy document 1' })).toHaveCount(0)
  await expect(add(page)).toBeDisabled()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'Knowledge access denied' })).toBeVisible()
  await expect(add(page)).toBeDisabled()
  revoke = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('rowheader', { name: 'Policy document 1' })).toBeVisible()
  await expect(add(page)).toBeEnabled()
  expect(writes(state)).toHaveLength(1)
})

test('switching accounts discards the previous draft and suppresses obsolete write responses', async ({ page, mock }) => {
  const state = await intercept(page, mock, [sample(1)])
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  state.intercept = async (call, respond) => {
    if (call.method === 'GET') return call.actorId === secondActor ? mockSuccess([sample(2)]) : respond()
    started.resolve()
    await release.promise
    return respond()
  }
  await open(page)
  await fill(page, 'First admin draft')
  try {
    await confirm(page).click()
    await started.promise
    await switchActor(page, secondEmail)
    await expect(page.getByRole('rowheader', { name: 'Policy document 2' })).toBeVisible()
    await expect(dialog(page)).toHaveCount(0)
    await expect(page.getByText('First admin draft')).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Knowledge write recovery' })).toHaveCount(0)
  } finally {
    release.resolve()
  }
  await switchActor(page, firstEmail)
  await expect(page.getByText(/previous change has an unresolved outcome/)).toBeVisible()
  await expect(page.getByText(/chunks created/)).toHaveCount(0)
  await expect(add(page)).toBeDisabled()
  expect(writes(state)).toHaveLength(1)
})

test('searches authorized metadata locally and keeps archive actions tied to the matching document', async ({ page, mock }) => {
  const state = await intercept(page, mock, [sample(1), sample(2, { title: 'Term dates', category: 'calendar', audience: 'parent' })])
  await open(page)
  const search = page.getByRole('searchbox', { name: 'Search documents' })
  await search.fill('  PARENTS ')
  await expect(page.getByRole('rowheader', { name: 'Term dates' })).toBeVisible()
  await expect(page.getByRole('rowheader', { name: 'Policy document 1' })).toHaveCount(0)
  await expect(page.getByText('Showing 1 of 2 active documents')).toBeVisible()
  await page.getByRole('button', { name: 'Archive for Term dates' }).press('Enter')
  await expect(dialog(page).getByText('Calendar', { exact: true })).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('button', { name: 'Archive for Term dates' })).toBeFocused()
  await search.fill('No such policy')
  await expect(page.getByRole('heading', { name: 'No matching documents' })).toBeVisible()
  await search.fill('document 1')
  await expect(page.getByRole('rowheader', { name: 'Policy document 1' })).toBeVisible()
  expect(state.calls.map(({ method }) => method)).toEqual(['GET'])
})

test('distinguishes loading, read failure and confirmed empty states at all supported widths', async ({ page, mock }, testInfo) => {
  const state = await intercept(page, mock)
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  state.intercept = async () => {
    started.resolve()
    await release.promise
    return mockFailure(500, 'INTERNAL')
  }
  const capture = async (label, target) => {
    for (const width of [320, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(target).toBeVisible()
      await expect(page.getByRole('table', { name: 'Knowledge documents' })).toHaveCount(0)
      if (label === 'empty') await expect(add(page)).toBeEnabled()
      else await expect(add(page)).toBeDisabled()
      expect(await page.evaluate(() => {
        const root = globalThis.document.documentElement
        return root.scrollWidth <= root.clientWidth
      })).toBe(true)
      await page.screenshot({ path: testInfo.outputPath(`${label}-${width}.png`) })
    }
  }
  try {
    await open(page)
    await started.promise
    await capture('loading', page.getByText('Loading knowledge documents…', { exact: true }))
    release.resolve()
    await capture('error', page.getByRole('heading', { name: 'Unable to load knowledge' }))
    state.intercept = undefined
    await page.getByRole('button', { name: 'Try again' }).click()
    await capture('empty', page.getByRole('heading', { name: 'No active knowledge documents' }))
    await expect(add(page)).toBeEnabled()
    expect(state.calls.map(({ method }) => method)).toEqual(['GET', 'GET'])
  } finally {
    release.resolve()
  }
})

test('keeps the metadata table and confirmation usable at mobile, tablet and desktop widths', async ({ page, mock }, testInfo) => {
  const state = await intercept(page, mock, [sample(1, { title: 'x'.repeat(180) })])
  await open(page)
  const table = page.getByRole('region', { name: 'Knowledge documents' })
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(table).toBeVisible()
    const scrollRegion = table.and(page.locator('[tabindex="0"]'))
    await scrollRegion.focus()
    await expect(scrollRegion).toBeFocused()
    expect(await page.evaluate(() => {
      const root = globalThis.document.documentElement
      return root.scrollWidth <= root.clientWidth
    })).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`populated-${width}.png`) })
  }
  await fill(page, 'x'.repeat(180))
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(confirm(page)).toBeVisible()
    expect(await dialog(page).evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
    await expect(dialog(page).getByRole('button', { name: 'Back to form' })).toBeFocused()
    await page.screenshot({ path: testInfo.outputPath(`confirmation-${width}.png`) })
  }
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(add(page)).toBeFocused()
  expect(writes(state)).toHaveLength(0)
})
