import { Buffer } from 'node:buffer'
import { createServer } from 'node:http'
import { signOut, apiBase, logIn, portalOrigin, signInButton } from './helpers/portal.js'
import { expect, mockFailure, mockPassword, test } from './fixtures/mock-api.js'

const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 11, 22, 33])
const mediaId = 'a'.repeat(24)
const recordId = 'b'.repeat(24)
const pagination = (data) => ({ page: 1, limit: 25, total: data.length, totalPages: Math.ceil(data.length / 25) })
const success = (data, paged = false) => ({ success: true, message: 'OK', data, ...(paged ? { pagination: pagination(data) } : {}) })

const settingsPath = '/admin/cms/settings'
const setting = { _id: recordId, title: 'Settings fixture', body: 'Fresh body', status: 'draft', archived: false }
const settingDetails = (row) => apiBase + settingsPath + '/' + row._id

test.beforeEach(async ({ page }) => {
  await page.route('https://fixture.invalid/**', (route) => route.abort('blockedbyclient'))
})

async function mockSettingsList(page, list, exact = () => []) {
  await page.route(`${apiBase}${settingsPath}?*`, async (route) => {
    const request = route.request()
    expect(request.method()).toBe('GET')
    const params = Object.fromEntries(new URL(request.url()).searchParams)
    if (!params.id) return route.fulfill({ json: success(list(), true) })
    expect(params).toEqual({ id: setting._id, status: 'all', page: '1', limit: '1' })
    const rows = await exact()
    return route.fulfill({ json: { ...success(rows), pagination: {
      page: 1, limit: 1, total: rows.length, totalPages: rows.length,
    } } })
  })
}

async function editFirstSetting(page) {
  await page.getByRole('button', { name: /^Edit for / }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  return dialog
}

test('Settings edit reads fresh values, rejects invalid and unchanged input, and saves a single partial PATCH', async ({ page, mock }) => {
  await signIn(page, mock)
  let current = setting
  let listed = { ...setting, title: 'Stale list title', body: 'Stale list body' }
  const writes = []
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  await mockSettingsList(page, () => [listed])
  await page.route(settingDetails(setting), async (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill({ json: success(current) })
    expect(request.method()).toBe('PATCH')
    writes.push(request.postDataJSON())
    started.resolve()
    await release.promise
    current = { ...current, ...writes.at(-1) }
    listed = current
    await route.fulfill({ json: success(current) })
  })
  try {
    await page.goto(settingsPath)
    await expect(page.getByText('Stale list title')).toBeVisible()
    const dialog = await editFirstSetting(page)
    const save = dialog.getByRole('button', { name: 'Save content' })
    await expect(dialog.getByLabel('Title')).toHaveValue(setting.title)
    await expect(dialog.getByLabel('Body')).toHaveValue(setting.body)
    await expect(save).toBeDisabled()
    await dialog.getByLabel('Title').fill('  ' + setting.title + ' ')
    await expect(save).toBeDisabled()
    await dialog.getByLabel('Title').fill('  ')
    await save.click()
    await expect(dialog.getByRole('alert')).toHaveText('Enter a title of 1 to 180 characters.')
    expect(writes).toEqual([])
    await dialog.getByLabel('Title').fill(setting.title)
    await dialog.getByLabel('Publication', { exact: true }).selectOption('published')
    await expect(dialog.getByText('Publishing this setting makes it visible to the public immediately.')).toBeVisible()
    await save.evaluate((button) => {
      button.click()
      button.click()
    })
    await started.promise
    await expect(save).toBeDisabled()
    expect(writes).toEqual([{ status: 'published' }])
    release.resolve()
    await expect(page.getByText('Change saved.')).toBeVisible()
    await expect(page.getByRole('cell', { name: 'Published', exact: true })).toBeVisible()
    const published = await editFirstSetting(page)
    await expect(published.getByText('Saving changes to this published setting may affect public content immediately.')).toBeVisible()
    await published.getByRole('button', { name: 'Close' }).click()
    await page.getByRole('button', { name: /^Archive for / }).click()
    await expect(page.getByRole('dialog').getByText('Archived settings cannot currently be restored through the application.')).toBeVisible()
    await expect(page.getByRole('dialog').getByLabel('Archive reason')).toBeVisible()
    expect(writes).toHaveLength(1)
  } finally {
    release.resolve()
  }
})

test('Settings edit ignores a superseded detail and handles missing or archived detail safely', async ({ page, mock }) => {
  await signIn(page, mock)
  const second = { ...setting, _id: 'c'.repeat(24), title: 'Second setting' }
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const settled = Promise.withResolvers()
  let firstCalls = 0
  let secondCalls = 0
  await mockSettingsList(page, () => [setting, second])
  await page.route(settingDetails(setting), async (route) => {
    expect(route.request().method()).toBe('GET')
    if (++firstCalls > 1) {
      const error = mockFailure(404, 'NOT_FOUND')
      return route.fulfill({ status: error.status, json: error.body })
    }
    started.resolve()
    await release.promise
    try {
      await route.fulfill({ json: success({ ...setting, title: 'Obsolete settings detail' }) })
    } finally {
      settled.resolve()
    }
  })
  await page.route(settingDetails(second), (route) => {
    expect(route.request().method()).toBe('GET')
    return route.fulfill({ json: success({ ...second, archived: ++secondCalls > 1 }) })
  })
  const edit = (title) => page.getByRole('row').filter({ hasText: title }).getByRole('button', { name: 'Edit' })
  try {
    await page.goto(settingsPath)
    await edit(setting.title).click()
    await started.promise
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const cancelled = page.waitForEvent('requestfailed', { predicate: (request) => request.url() === settingDetails(setting) })
    await edit(second.title).click()
    await cancelled
    await expect(page.getByRole('dialog').getByLabel('Title')).toHaveValue(second.title)
    release.resolve()
    await settled.promise
    await expect(page.getByRole('dialog').getByLabel('Title')).toHaveValue(second.title)
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
    await edit(setting.title).click()
    await expect(page.getByRole('alert')).toContainText('missing or archived')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await edit(second.title).click()
    await expect(page.getByRole('alert')).toContainText('Could not load current settings')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  } finally {
    release.resolve()
  }
})

for (const [failure, resolution, finding] of [
  ['conflict', 'different', 'Current values differ'],
  ['malformed success', 'matching', 'Current values match'],
  ['conflict', 'archived', 'This setting is now archived'],
  ['conflict', 'missing', 'No setting with this ID was found'],
  ['timeout', 'matching', 'Current values match'],
  ['malformed success', 'failed', 'Could not verify the current setting'],
]) {
  test(`Settings reconciles ${failure} with a ${resolution} current record without replaying the PATCH`, async ({ page, mock }) => {
    if (failure === 'timeout') test.slow()
    await signIn(page, mock)
    const attempted = 'Proposed settings title'
    let reads = 0
    let detailReads = 0
    const writes = []
    const release = Promise.withResolvers()
    const attemptedRow = { ...setting, title: attempted }
    let current = resolution === 'matching' ? attemptedRow : setting
    await mockSettingsList(page, () => [setting], () => {
      reads += 1
      if (resolution === 'failed' && reads === 1) return [{ ...setting, _id: mediaId }]
      if (resolution === 'missing') return []
      if (resolution === 'archived') return [{ ...setting, archived: true, archiveReason: 'Archived elsewhere' }]
      return [current]
    })
    await page.route(settingDetails(setting), async (route) => {
      const request = route.request()
      if (request.method() === 'GET') {
        detailReads += 1
        return route.fulfill({ json: success(detailReads === 1 ? setting : current) })
      }
      expect(request.method()).toBe('PATCH')
      writes.push(request.postDataJSON())
      if (failure === 'timeout') {
        await release.promise
        return route.fulfill({ json: success(attemptedRow) })
      }
      if (failure === 'conflict') {
        const error = mockFailure(409, 'CONFLICT')
        return route.fulfill({ status: error.status, json: error.body })
      }
      return route.fulfill({ json: success({ ...attemptedRow, archived: undefined }) })
    })
    try {
      await page.goto(settingsPath)
      const dialog = await editFirstSetting(page)
      await dialog.getByLabel('Title').fill('  ' + attempted + '  ')
      await dialog.getByRole('button', { name: 'Save content' }).click()
      const recovery = page.getByRole('region', { name: 'Settings save recovery' })
      await expect(recovery.getByRole('status')).toContainText(finding, { timeout: 18_000 })
      release.resolve()
      expect(writes).toEqual([{ title: attempted }])
      expect(reads).toBe(1)
      await expect(page.getByRole('button', { name: /^Edit for / })).toBeDisabled()
      await expect(page.getByRole('button', { name: 'Add content' })).toBeDisabled()
      await expect(page.getByRole('button', { name: /^Archive for / })).toBeDisabled()
      await expect(page.getByText('Change saved.')).toHaveCount(0)
      await recovery.getByText('Review attempted changes').click()
      await expect(recovery.getByText(attempted, { exact: true })).toBeVisible()
      if (resolution === 'failed') {
        await expect(recovery.getByRole('checkbox')).toHaveCount(0)
        await expect(recovery.getByRole('button', { name: 'Reload current settings' })).toHaveCount(0)
        await recovery.getByRole('button', { name: 'Check current setting' }).click()
        await expect(recovery.getByRole('status')).toContainText('Current values differ')
        expect(reads).toBe(2)
      }
      if (['archived', 'missing'].includes(resolution)) {
        await expect(recovery.getByRole('button', { name: 'Reload current settings' })).toHaveCount(0)
        const dismiss = recovery.getByRole('button', { name: 'Dismiss previous attempt' })
        await expect(dismiss).toBeDisabled()
        await recovery.getByRole('checkbox').check()
        await dismiss.click()
        await expect(recovery).toHaveCount(0)
      } else {
        const reload = recovery.getByRole('button', { name: 'Reload current settings' })
        await expect(reload).toBeDisabled()
        await recovery.getByRole('checkbox').check()
        current = { ...current, body: 'Current body after reconciliation' }
        await reload.click()
        await expect(dialog.getByLabel('Body')).toHaveValue(current.body)
        await expect(dialog.getByLabel('Title')).toHaveValue(current.title)
        await expect(dialog.getByRole('button', { name: 'Save content' })).toBeDisabled()
        expect(detailReads).toBe(2)
      }
      expect(writes).toEqual([{ title: attempted }])
    } finally {
      release.resolve()
    }
  })
}

test('Settings cancels obsolete reconciliation when leaving and retains the save lock on return', async ({ page, mock }) => {
  await signIn(page, mock)
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const repeatStarted = Promise.withResolvers()
  const repeatRelease = Promise.withResolvers()
  const writes = []
  let checks = 0
  await mockSettingsList(page, () => [setting], async () => {
    checks += 1
    if (checks === 1) {
      started.resolve()
      await release.promise
      return [{ ...setting, title: 'Attempted title' }]
    }
    if (checks === 3) {
      repeatStarted.resolve()
      await repeatRelease.promise
    }
    return [setting]
  })
  await page.route(settingDetails(setting), (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill({ json: success(setting) })
    expect(request.method()).toBe('PATCH')
    writes.push(request.postDataJSON())
    const error = mockFailure(409, 'CONFLICT')
    return route.fulfill({ status: error.status, json: error.body })
  })
  try {
    await page.goto(settingsPath)
    const dialog = await editFirstSetting(page)
    await dialog.getByLabel('Title').fill('Attempted title')
    await dialog.getByRole('button', { name: 'Save content' }).click()
    await started.promise
    const waitForCancelledCheck = () => page.waitForEvent('requestfailed', { predicate: (request) =>
      request.url().startsWith(apiBase + settingsPath + '?') && new URL(request.url()).searchParams.has('id') })
    const cancelled = waitForCancelledCheck()
    await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
    await cancelled
    await page.goBack()
    const recovery = page.getByRole('region', { name: 'Settings save recovery' })
    await expect(recovery.getByText('The previous save outcome needs to be checked.')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Edit for / })).toBeDisabled()
    await recovery.getByRole('button', { name: 'Check current setting' }).click()
    await expect(recovery.getByRole('status')).toContainText('Current values differ')
    release.resolve()
    await expect(recovery.getByRole('status')).toContainText('Current values differ')
    expect(writes).toEqual([{ title: 'Attempted title' }])
    expect(checks).toBe(2)
    await recovery.getByRole('button', { name: 'Check current setting' }).click()
    await repeatStarted.promise
    const repeatCancelled = waitForCancelledCheck()
    await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
    await repeatCancelled
    await page.goBack()
    await expect(recovery.getByText('The previous save outcome needs to be checked.')).toBeVisible()
    await expect(recovery.getByRole('checkbox')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Edit for / })).toBeDisabled()
    expect(writes).toHaveLength(1)
  } finally {
    release.resolve()
    repeatRelease.resolve()
  }
})

const settingsRecoveryKey = 'schoolhub.settings-recovery.v1:mock-admin'

function savedSettingsMarker(page) {
  return page.evaluate((key) => sessionStorage.getItem(key), settingsRecoveryKey)
}

test('Settings recovery survives a full reload during PATCH and requires reconciliation, acknowledgment and a fresh read', async ({ page, mock }) => {
  await signIn(page, mock)
  const patchStarted = Promise.withResolvers()
  const patchRelease = Promise.withResolvers()
  const freshStarted = Promise.withResolvers()
  const freshRelease = Promise.withResolvers()
  const writes = []
  const current = { ...setting, title: 'Current authorized title', body: 'Current authorized body' }
  let details = 0
  await mockSettingsList(page, () => [setting], () => [current])
  await page.route(settingDetails(setting), async (route) => {
    const request = route.request()
    if (request.method() === 'GET') {
      if (++details === 1) return route.fulfill({ json: success(setting) })
      freshStarted.resolve()
      await freshRelease.promise
      return route.fulfill({ json: success(current) })
    }
    expect(request.method()).toBe('PATCH')
    writes.push(request.postDataJSON())
    patchStarted.resolve()
    await patchRelease.promise
    return route.fulfill({ json: success({ ...setting, ...writes[0] }) })
  })
  try {
    await page.goto(settingsPath)
    const dialog = await editFirstSetting(page)
    await dialog.getByLabel('Title').fill('Local attempted title')
    await dialog.getByRole('button', { name: 'Save content' }).click()
    await patchStarted.promise
    const marker = await savedSettingsMarker(page)
    expect(JSON.parse(marker)).toEqual({ id: setting._id, attempt: expect.any(String) })
    expect(marker).not.toContain('Local attempted title')
    const cancelled = page.waitForEvent('requestfailed', { predicate: (request) =>
      request.url() === settingDetails(setting) && request.method() === 'PATCH' })
    await page.reload()
    await cancelled
    const recovery = page.getByRole('region', { name: 'Settings save recovery' })
    await expect(recovery.getByText('The original save outcome cannot be determined after reloading this page.')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Edit for / })).toBeDisabled()
    await expect(page.getByRole('button', { name: /^Archive for / })).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Add content' })).toBeDisabled()
    await expect(recovery.getByRole('checkbox')).toHaveCount(0)
    expect(await savedSettingsMarker(page)).toBe(marker)

    await recovery.getByRole('button', { name: 'Check current setting' }).click()
    await expect(recovery.getByText(current.title, { exact: true })).toBeVisible()
    await expect(recovery.getByText(current.body, { exact: true })).toBeVisible()
    await expect(recovery.getByText('Local attempted title')).toHaveCount(0)
    const reload = recovery.getByRole('button', { name: 'Reload current settings' })
    await expect(reload).toBeDisabled()
    await recovery.getByRole('checkbox').check()
    await reload.click()
    await freshStarted.promise
    expect(await savedSettingsMarker(page)).toBe(marker)
    await expect(dialog).toHaveCount(0)
    freshRelease.resolve()
    await expect(dialog.getByLabel('Title')).toHaveValue(current.title)
    await expect(dialog.getByRole('button', { name: 'Save content' })).toBeDisabled()
    expect(await savedSettingsMarker(page)).toBeNull()
    patchRelease.resolve()
    expect(writes).toEqual([{ title: 'Local attempted title' }])
  } finally {
    freshRelease.resolve()
    patchRelease.resolve()
  }
})

for (const resolution of ['missing', 'archived']) {
  test(`Settings retains failed reconciliation across reload and keeps a confirmed ${resolution} record non-editable`, async ({ page, mock }) => {
    await signIn(page, mock)
    let result = 'malformed'
    let writes = 0
    const archived = { ...setting, archived: true, archiveReason: 'Archived elsewhere' }
    await mockSettingsList(page, () => result === 'malformed' ? [setting] : [], () => {
      if (result === 'malformed') return [{ ...setting, _id: mediaId }]
      return result === 'archived' ? [archived] : []
    })
    await page.route(settingDetails(setting), (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: success(setting) })
      expect(route.request().method()).toBe('PATCH')
      writes += 1
      const error = mockFailure(409, 'CONFLICT')
      return route.fulfill({ status: error.status, json: error.body })
    })
    await page.goto(settingsPath)
    const dialog = await editFirstSetting(page)
    await dialog.getByLabel('Title').fill('Not stored in the marker')
    await dialog.getByRole('button', { name: 'Save content' }).click()
    const recovery = page.getByRole('region', { name: 'Settings save recovery' })
    await expect(recovery.getByRole('status')).toContainText('Could not verify the current setting')
    const marker = await savedSettingsMarker(page)
    expect(marker).not.toBeNull()
    await page.reload()
    await expect(recovery.getByText('The original save outcome cannot be determined after reloading this page.')).toBeVisible()
    await recovery.getByRole('button', { name: 'Check current setting' }).click()
    await expect(recovery.getByRole('status')).toContainText('Could not verify the current setting')
    await expect(recovery.getByRole('checkbox')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Edit for / })).toBeDisabled()
    expect(await savedSettingsMarker(page)).toBe(marker)
    result = resolution
    await recovery.getByRole('button', { name: 'Check current setting' }).click()
    await expect(recovery.getByRole('status')).toContainText(resolution === 'missing' ? 'No setting with this ID' : 'now archived')
    await expect(recovery.getByRole('button', { name: 'Reload current settings' })).toHaveCount(0)
    const dismiss = recovery.getByRole('button', { name: 'Dismiss previous attempt' })
    await expect(dismiss).toBeDisabled()
    await recovery.getByRole('checkbox').check()
    await dismiss.click()
    await expect(recovery).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Edit for / })).toHaveCount(0)
    await expect(dialog).toHaveCount(0)
    expect(await savedSettingsMarker(page)).toBeNull()
    expect(writes).toBe(1)
  })
}

test('Settings marker is scoped to one admin and a definitive save clears only the current admin marker', async ({ page, mock }) => {
  await signIn(page, mock)
  const otherEmail = 'second-admin@example.test'
  const otherId = 'd'.repeat(24)
  mock.parent.users[otherEmail] = { _id: otherId, name: 'Second fixture admin', role: 'admin' }
  const marker = JSON.stringify({ id: setting._id, attempt: '10000000-0000-4000-8000-000000000001' })
  await page.evaluate(({ key, value }) => sessionStorage.setItem(key, value), { key: settingsRecoveryKey, value: marker })
  let exactReads = 0
  const patchStarted = Promise.withResolvers()
  const patchRelease = Promise.withResolvers()
  await mockSettingsList(page, () => [setting], () => { exactReads += 1; return [setting] })
  await page.route(settingDetails(setting), async (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill({ json: success(setting) })
    expect(request.method()).toBe('PATCH')
    patchStarted.resolve()
    await patchRelease.promise
    return route.fulfill({ json: success({ ...setting, ...request.postDataJSON() }) })
  })
  async function switchAdmin(email) {
    await signOut(page)
    await expect(signInButton(page)).toBeEnabled()
    await logIn(page, email, mockPassword)
    await expect(page).toHaveURL(/\/admin\/dashboard$/)
    await page.goto(settingsPath)
  }
  try {
    await page.goto(settingsPath)
    const recovery = page.getByRole('region', { name: 'Settings save recovery' })
    await expect(recovery).toBeVisible()
    await switchAdmin(otherEmail)
    await expect(recovery).toHaveCount(0)
    const dialog = await editFirstSetting(page)
    await dialog.getByLabel('Title').fill('Second admin update')
    await dialog.getByRole('button', { name: 'Save content' }).click()
    await patchStarted.promise
    const otherKey = 'schoolhub.settings-recovery.v1:' + otherId
    expect(await page.evaluate((key) => sessionStorage.getItem(key), otherKey)).not.toBeNull()
    expect(await savedSettingsMarker(page)).toBe(marker)
    patchRelease.resolve()
    await expect(page.getByText('Change saved.')).toBeVisible()
    expect(await page.evaluate((key) => sessionStorage.getItem(key), otherKey)).toBeNull()
    await switchAdmin('admin@school.test')
    await expect(recovery).toBeVisible()
    expect(await savedSettingsMarker(page)).toBe(marker)
    expect(exactReads).toBe(0)
  } finally {
    patchRelease.resolve()
  }
})

test('Settings blocks changes when the restored storage marker is malformed', async ({ page, mock }) => {
  await signIn(page, mock)
  await mockSettingsList(page, () => [setting])
  await page.evaluate((key) => sessionStorage.setItem(key, '{"id":42}'), settingsRecoveryKey)
  await page.goto(settingsPath)
  await expect(page.getByRole('heading', { name: 'Settings changes are locked' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Edit for / })).toBeDisabled()
  await expect(page.getByRole('button', { name: /^Archive for / })).toBeDisabled()
  await page.getByRole('button', { name: 'Check recovery storage' }).click()
  await expect(page.getByRole('heading', { name: 'Settings changes are locked' })).toBeVisible()
  expect(await savedSettingsMarker(page)).toBe('{"id":42}')
})

test('Settings does not dispatch a PATCH when sessionStorage rejects the marker write', async ({ page, mock }) => {
  await signIn(page, mock)
  await mockSettingsList(page, () => [setting])
  const methods = []
  await page.route(settingDetails(setting), (route) => {
    methods.push(route.request().method())
    return route.fulfill({ json: success(setting) })
  })
  await page.goto(settingsPath)
  const dialog = await editFirstSetting(page)
  await dialog.getByLabel('Title').fill('A blocked save')
  await page.evaluate((recoveryKey) => {
    const prototype = Object.getPrototypeOf(sessionStorage)
    const setItem = prototype.setItem
    prototype.setItem = function (key, value) {
      if (this === sessionStorage && key === recoveryKey) throw new Error('Synthetic storage write failure')
      return setItem.call(this, key, value)
    }
  }, settingsRecoveryKey)
  await dialog.getByRole('button', { name: 'Save content' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Could not establish settings recovery protection')
  await expect(dialog.getByLabel('Title')).toHaveValue('A blocked save')
  expect(await savedSettingsMarker(page)).toBeNull()
  expect(methods).toEqual(['GET'])
})

async function signIn(page, mock, role = 'admin') {
  await page.goto('/login')
  await expect(signInButton(page)).toBeEnabled()
  expect(mock.count('/auth/refresh')).toBe(1)
  await logIn(page, `${role}@school.test`, mockPassword)
  await expect(page).toHaveURL(new RegExp(`/${role}/dashboard$`))
}

async function receiver({ uncertain = false } = {}) {
  const received = []
  const media = []
  const server = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', portalOrigin)
    res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type')
    res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS')
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return }
    if (req.method !== 'POST' || req.url !== '/fixture-upload') { res.writeHead(404).end(); return }
    try {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const type = req.headers['content-type'] ?? ''
      const bytes = Buffer.concat(chunks)
      const boundary = /^multipart\/form-data;\s*boundary=([\w'-]+)$/i.exec(type)?.[1]
      const parsed = await new globalThis.Response(bytes, { headers: { 'Content-Type': type } }).formData()
      const file = parsed.get('file')
      received.push({
        boundary: Boolean(boundary && bytes.includes(Buffer.from(`--${boundary}\r\n`)) &&
          bytes.includes(Buffer.from(`--${boundary}--`))),
        fields: [...parsed.keys()], name: file?.name, type: file?.type,
        matches: file && Buffer.from(await file.arrayBuffer()).equals(image),
        authorized: /^Bearer [^\s]+$/.test(req.headers.authorization ?? ''),
      })
      const row = { _id: mediaId, url: 'https://fixture.invalid/synthetic.png', archived: false }
      if (uncertain) { req.socket.destroy(); return }
      media.push(row)
      res.writeHead(201, { 'Content-Type': 'application/json' })
        .end(JSON.stringify(success({ ...row, publicId: 'fixture/synthetic' })))
    } catch {
      received.push({ malformed: true })
      res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ success: false, code: 'INVALID', message: 'Invalid synthetic upload' }))
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    received, media, url: `http://127.0.0.1:${server.address().port}/fixture-upload`,
    async close() {
      const closed = new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
      server.closeAllConnections()
      await closed
    },
  }
}

for (const uncertain of [false, true]) {
  test(`protected browser multipart reaches the synthetic receiver once, ${uncertain ? 'without a response' : 'with success'}`,
    async ({ page, mock }) => {
      const fixture = await receiver({ uncertain })
      try {
        await signIn(page, mock)
        let catalogReads = 0
        await page.route(`${apiBase}/admin/media/catalog?*`, (route) => {
          catalogReads += 1
          return route.fulfill({ json: success(fixture.media, true) })
        })
        // Continue the browser's native request, including its original body,
        // to the test-owned receiver. The test never fetches or reconstructs it.
        await page.route(`${apiBase}/admin/media`, (route) => route.request().method() === 'POST'
          ? route.continue({ url: fixture.url }) : route.fallback())
        await page.goto('/admin/cms/media')
        const emptyCatalog = page.getByRole('heading', { name: 'No results' })
        await expect(emptyCatalog).toBeVisible()
        const initialReads = catalogReads
        await page.getByRole('button', { name: 'Upload image' }).click()
        await page.getByLabel('Image file').setInputFiles({ name: 'synthetic.png', mimeType: 'image/png', buffer: image })
        const upload = page.getByRole('dialog').getByRole('button', { name: 'Upload', exact: true })
        await upload.click()
        if (uncertain) {
          const dialog = page.getByRole('dialog')
          await expect(dialog.getByText('Outcome unconfirmed.', { exact: true })).toBeVisible()
          await expect(dialog.getByText(
            'The upload outcome could not be confirmed. A missing Media catalog record does not mean the provider upload failed. Reconcile the previous attempt before uploading the same file again.',
          )).toBeVisible()
          await expect.poll(() => catalogReads).toBeGreaterThan(initialReads)
          await expect(emptyCatalog).toBeVisible()
          await expect(upload).toBeDisabled()
          await dialog.getByRole('checkbox').check()
          await expect(upload).toBeEnabled()
          await dialog.getByRole('checkbox').uncheck()
          await expect(upload).toBeDisabled()
        } else {
          await expect(page.getByText('Image uploaded.', { exact: true })).toBeVisible()
          await expect(page.getByRole('cell', { name: 'https://fixture.invalid/synthetic.png' })).toBeVisible()
        }
        expect(fixture.received).toEqual([{
          boundary: true, fields: ['file'], name: 'synthetic.png', type: 'image/png', matches: true, authorized: true,
        }])
      } finally {
        await fixture.close()
      }
    })
}

test('archived editorial content restores to a draft and audit remains read-only', async ({ page, mock }) => {
  await signIn(page, mock)
  let row = { _id: recordId, title: 'Archived page', body: 'Page body', slug: 'archived-page', status: 'published', archived: true }
  const writes = []
  await page.route(`${apiBase}/admin/cms/pages**`, (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (req.method() === 'POST' && url.pathname.endsWith('/restore')) {
      writes.push(req.postDataJSON())
      row = { ...row, archived: false, status: 'draft' }
      return route.fulfill({ json: success(row) })
    }
    const status = url.searchParams.get('status') ?? 'active'
    return route.fulfill({ json: success(status === 'all' || (status === 'archived') === row.archived ? [row] : [], true) })
  })
  await page.route(`${apiBase}/admin/audit-logs**`, (route) => route.fulfill({
    json: success([{ _id: recordId, actorId: mediaId, actorLabel: 'Synthetic administrator', action: 'POST /admin/cms/pages/:id/restore',
      target: recordId, createdAt: '2026-12-24T08:00:00.000Z' }], true),
  }))
  await page.goto('/admin/cms/pages')
  await page.getByLabel('Visibility').selectOption('archived')
  await page.getByRole('button', { name: /^Restore for / }).click()
  await expect(page.getByText('Restoration saves a draft.', { exact: false })).toBeVisible()
  await page.getByLabel('Restore reason').fill('Review the page')
  await page.getByRole('dialog').getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(page.getByText('Change saved.')).toBeVisible()
  expect(writes).toEqual([{ reason: 'Review the page' }])
  await page.getByLabel('Visibility').selectOption('active')
  await expect(page.getByRole('cell', { name: 'Draft', exact: true })).toBeVisible()
  await page.goto('/admin/audit-logs')
  await expect(page.getByRole('rowheader', { name: 'Synthetic administrator' })).toBeVisible()
  await expect(page.getByRole('button', { name: /edit|archive|restore/i })).toHaveCount(0)
})

test('CMS and audit routes deny a student before management requests', async ({ page, mock }) => {
  let calls = 0
  await page.route(`${apiBase}/admin/**`, (route) => { calls += 1; return route.abort() })
  await signIn(page, mock, 'student')
  for (const path of ['/admin/cms/pages', '/admin/audit-logs']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  }
  expect(calls).toBe(0)
})

test('signed-out visits do not read audit logs or CMS detail', async ({ page, mock }) => {
  const reads = []
  await page.route(`${apiBase}/admin/**`, (route) => {
    reads.push(route.request().url())
    return route.abort()
  })
  for (const path of ['/admin/audit-logs', '/admin/cms/pages']) {
    await page.goto(path)
    await expect(signInButton(page)).toBeVisible()
  }
  expect(reads).toEqual([])
  expect(mock.calls.every((path) => !path.startsWith('/admin/'))).toBe(true)
})

test('audit details use the selected validated row and respect list authorization', async ({ page, mock }) => {
  await signIn(page, mock)
  const target = '<img src=x onerror=alert(1)>'
  const rows = [
    { _id: recordId, actorId: mediaId, actorLabel: 'Unknown actor', action: 'First action', target,
      createdAt: '2026-12-24T08:00:00.000Z', before: 'Private snapshot' },
    { _id: 'c'.repeat(24), actorId: null, actorLabel: 'Anonymous / System', action: 'Second action', target: null,
      createdAt: '2026-12-25T00:00:00.000Z' },
  ]
  const queries = []
  let denied = false
  await page.route(`${apiBase}/admin/audit-logs**`, (route) => {
    expect(route.request().method()).toBe('GET')
    const url = new URL(route.request().url())
    expect(url.pathname).toBe('/api/v1/admin/audit-logs')
    const query = Object.fromEntries(url.searchParams)
    queries.push(query)
    if (denied) return route.fulfill({ status: 403, json: mockFailure(403, 'FORBIDDEN').body })
    const current = Number(query.page)
    return route.fulfill({ json: { ...success(current === 1 ? rows : [rows[1]]),
      pagination: { page: current, limit: 25, total: 26, totalPages: 2 } } })
  })
  await page.goto('/admin/audit-logs')
  await expect(page.getByRole('row', { name: /First action/ })).toBeVisible()
  const listQueries = queries.slice()
  const firstView = page.getByRole('row', { name: /First action/ }).getByRole('button', { name: 'View details' })
  await firstView.click()
  const detail = page.getByRole('dialog', { name: 'Audit record details' })
  for (const value of [recordId, mediaId, 'Unknown actor', 'First action', target, rows[0].createdAt]) {
    await expect(detail.getByText(value, { exact: true })).toBeVisible()
  }
  await expect(detail.locator('time')).toHaveAttribute('datetime', rows[0].createdAt)
  const readableTime = await page.evaluate((value) => new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium', timeStyle: 'long', timeZone: 'UTC',
  }).format(new Date(value)), rows[0].createdAt)
  await expect(detail.locator('time')).toHaveText(readableTime)
  await expect(detail.getByText('Time (UTC)', { exact: true })).toBeVisible()
  await expect(detail.locator('img')).toHaveCount(0)
  await expect(detail.getByText('Private snapshot')).toHaveCount(0)
  await expect(detail.getByRole('link')).toHaveCount(0)
  await expect(detail.getByRole('button')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(firstView).toBeFocused()
  await page.getByRole('row', { name: /Second action/ }).getByRole('button', { name: 'View details' }).click()
  await expect(detail.getByText('Anonymous / System', { exact: true })).toBeVisible()
  await expect(detail.getByText('Actor ID', { exact: true })).toHaveCount(0)
  await expect(detail.getByText('Target', { exact: true })).toHaveCount(0)
  expect(queries).toEqual(listQueries)
  await detail.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByRole('navigation', { name: 'Pagination' })).toContainText('Page 2 of 2')
  denied = true
  await page.getByLabel('Sort').selectOption('oldest')
  await page.getByRole('button', { name: 'Apply filters' }).click()
  await expect(page.getByRole('alert')).toContainText('Audit logs unavailable')
  await expect(detail).toHaveCount(0)
  await expect(page.getByText('Second action')).toHaveCount(0)
  expect(queries.at(-1)).toEqual({ page: '1', sort: 'oldest' })
  denied = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('row', { name: /First action/ })).toBeVisible()
  await page.getByLabel('Actor ID', { exact: true }).fill('invalid')
  const lastRead = queries.length
  await page.getByRole('button', { name: 'Apply filters' }).click()
  await expect(page.getByLabel('Actor ID', { exact: true })).toHaveAttribute('aria-invalid', 'true')
  expect(queries).toHaveLength(lastRead)
  await page.getByLabel('Actor ID', { exact: true }).fill(mediaId)
  await page.getByLabel('Exact action').fill('First action')
  await page.getByLabel('From UTC date').fill('2026-12-24')
  await page.getByLabel('To UTC date').fill('2026-12-23')
  await page.getByRole('button', { name: 'Apply filters' }).click()
  await expect(page.getByLabel('To UTC date')).toHaveAttribute('aria-invalid', 'true')
  expect(queries).toHaveLength(lastRead)
  await page.getByLabel('To UTC date').fill('2026-12-25')
  await page.getByRole('button', { name: 'Apply filters' }).click()
  await expect.poll(() => queries.at(-1)).toEqual({
    page: '1', sort: 'oldest', actorId: mediaId, action: 'First action', dateFrom: '2026-12-24', dateTo: '2026-12-25',
  })
  await expect(page.getByRole('status').filter({ hasText: 'Applied filters' })).toContainText('First action')
  await page.getByRole('button', { name: 'Reset filters' }).click()
  await expect.poll(() => queries.at(-1)).toEqual({ page: '1' })
  await expect(page.getByLabel('Actor ID', { exact: true })).toHaveValue('')
})

const editorial = { _id: recordId, title: 'Fixture page', body: 'Page body', slug: 'fixture', status: 'draft', archived: false }
const imageRow = { _id: mediaId, url: 'https://fixture.invalid/image.png', archived: false }
const previewImage = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6MsAAAAASUVORK5CYII=', 'base64')

test('media catalog shows validated previews, IDs and projected metadata', async ({ page, mock }) => {
  await signIn(page, mock)
  const timestamp = '2026-12-24T08:00:00.000Z'
  const archived = {
    _id: recordId, url: 'https://fixture.invalid/broken.png', archived: true, archiveReason: 'Duplicate asset',
    createdAt: timestamp, updatedAt: '2026-12-25T08:00:00.000Z',
  }
  let invalid = false
  const imageRequests = []
  await page.route('https://fixture.invalid/**', (route) => {
    const url = route.request().url()
    imageRequests.push(url)
    return url === imageRow.url ? route.fulfill({ contentType: 'image/png', body: previewImage })
      : route.fulfill({ status: 404 })
  })
  await page.route(`${apiBase}/admin/media/catalog?*`, (route) => {
    const { searchParams } = new URL(route.request().url())
    const row = invalid ? { ...imageRow, url: 'http://fixture.invalid/unsupported.png' } : {
      ...imageRow, createdAt: timestamp, providerIdentity: { assetId: 'internal-only' },
    }
    const rows = searchParams.get('status') === 'all' ? [row, archived] : [row]
    return route.fulfill({ json: success(rows, true) })
  })
  await page.goto('/admin/cms/media')
  const activeRow = page.getByRole('row', { name: new RegExp(mediaId) })
  const preview = activeRow.getByRole('img')
  await expect(preview).toBeVisible()
  await expect.poll(() => preview.evaluate((img) => img.naturalWidth)).toBe(1)
  await expect(preview).toHaveAttribute('referrerpolicy', 'no-referrer')
  await expect(activeRow.getByText('Active', { exact: true })).toBeVisible()
  await expect(activeRow.getByText(timestamp, { exact: true })).toBeVisible()
  await expect(page.getByText('internal-only')).toHaveCount(0)
  await page.getByLabel('Visibility').selectOption('all')
  const archivedRow = page.getByRole('row', { name: new RegExp(recordId) })
  await expect(archivedRow.getByText('Preview unavailable')).toBeVisible()
  for (const value of ['Archived', archived.archiveReason, archived.createdAt, archived.updatedAt]) {
    await expect(archivedRow.getByText(value, { exact: true })).toBeVisible()
  }
  await expect(archivedRow.getByRole('button')).toHaveCount(0)
  invalid = true
  await page.getByLabel('Sort').selectOption('oldest')
  await expect(page.getByRole('alert')).toContainText('unexpected response')
  await expect(page.getByRole('img', { name: /Preview of image/ })).toHaveCount(0)
  expect(new Set(imageRequests)).toEqual(new Set([imageRow.url, archived.url]))
})

test('media upload rejects unsupported files and archive preserves a reference conflict', async ({ page, mock }) => {
  await signIn(page, mock)
  const writes = []
  await page.route(`${apiBase}/admin/media/catalog?*`, (route) => route.fulfill({ json: success([imageRow], true) }))
  await page.route(`${apiBase}/admin/media`, (route) => {
    writes.push(route.request().method())
    return route.abort()
  })
  await page.route(`${apiBase}/admin/media/${mediaId}`, (route) => {
    writes.push(route.request().method())
    expect(route.request().postDataJSON()).toEqual({ reason: 'Replace image' })
    return route.fulfill({ status: 409, json: mockFailure(409, 'CONFLICT').body })
  })
  await page.goto('/admin/cms/media')
  const dialog = page.getByRole('dialog')
  await page.getByRole('button', { name: 'Upload image' }).click()
  const fileInput = dialog.getByLabel('Image file')
  const upload = dialog.getByRole('button', { name: 'Upload', exact: true })
  for (const file of [
    { name: 'bad.gif', mimeType: 'image/gif', buffer: image },
    { name: 'large.png', mimeType: 'image/png', buffer: Buffer.alloc(5_000_001) },
  ]) {
    await fileInput.setInputFiles(file)
    await upload.click()
    await expect(dialog.getByRole('alert')).toContainText('Choose a PNG or JPEG image no larger than 5 MB.')
  }
  expect(writes).toEqual([])
  await dialog.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByRole('button', { name: /^Archive for / }).click()
  await dialog.getByLabel('Archive reason').fill('Replace image')
  await dialog.getByRole('button', { name: 'Archive', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('This request conflicts with the current state.')
  await dialog.getByRole('button', { name: 'Close dialog' }).click()
  await expect(page.getByRole('cell', { name: 'Active', exact: true })).toBeVisible()
  expect(writes).toEqual(['DELETE'])
})

for (const [kind, fields] of [
  ['pages', { slug: 'fixture' }], ['heroes', { imageId: mediaId }], ['gallery', { imageId: mediaId }],
  ['notices', {}], ['events', { date: '2026-12-30' }], ['faqs', {}], ['settings', {}],
]) {
  test(`CMS details read active ${kind} without offering a write`, async ({ page, mock }) => {
    await signIn(page, mock)
    const path = `${apiBase}/admin/cms/${kind}`
    const listRow = { _id: recordId, title: editorial.title, body: editorial.body, status: 'draft', archived: false, ...fields }
    const body = '<strong>Fresh content</strong>\nSecond line'
    const timestamp = '2026-12-24T08:00:00.000Z'
    const detailRow = { ...listRow, body, createdAt: timestamp, updatedAt: timestamp }
    const methods = []
    await page.route(`${path}?*`, (route) => route.fulfill({ json: success([listRow], true) }))
    await page.route(path + '/' + recordId, (route) => {
      methods.push(route.request().method())
      return route.fulfill({ json: success(detailRow) })
    })
    if (fields.imageId) await page.route(`${apiBase}/admin/media`, (route) => route.fulfill({ json: success([]) }))
    await page.goto('/admin/cms/' + kind)
    await page.getByRole('button', { name: 'View details' }).click()
    const detail = page.getByRole('dialog', { name: 'Content details' })
    await expect(detail.getByText(body, { exact: true })).toBeVisible()
    await expect(detail.locator('strong')).toHaveCount(0)
    await expect(detail.getByText(timestamp, { exact: true })).toHaveCount(2)
    await expect(detail.getByText('Draft', { exact: true })).toBeVisible()
    await expect(detail.getByText('Active', { exact: true })).toBeVisible()
    for (const value of Object.values(fields)) await expect(detail.getByText(value, { exact: true })).toBeVisible()
    await expect(detail.getByRole('button')).toHaveCount(1)
    expect(methods.length).toBeGreaterThan(0)
    expect(methods.every((method) => method === 'GET')).toBe(true)
  })
}

test('CMS archived details use one exact page and handle stale or invalid records', async ({ page, mock }) => {
  await signIn(page, mock)
  const archived = { ...setting, archived: true, archiveReason: 'Scheduled retirement' }
  let rows = [archived]
  const requests = []
  await page.route(`${apiBase}${settingsPath}**`, (route) => {
    const url = new URL(route.request().url())
    expect(route.request().method()).toBe('GET')
    expect(url.pathname).toBe('/api/v1' + settingsPath)
    const params = Object.fromEntries(url.searchParams)
    if (!params.id) return route.fulfill({ json: success(params.status === 'archived' ? [archived] : [], true) })
    requests.push(params)
    expect(params).toEqual({ id: recordId, status: 'all', page: '1', limit: '1' })
    return route.fulfill({ json: { ...success(rows), pagination: {
      page: 1, limit: 1, total: rows.length, totalPages: rows.length,
    } } })
  })
  await page.goto('/admin/cms/settings')
  await page.getByLabel('Visibility').selectOption('archived')
  await expect(page.getByRole('button', { name: /^Restore for / })).toHaveCount(0)
  const view = page.getByRole('button', { name: 'View details' })
  const detail = page.getByRole('dialog', { name: 'Content details' })
  await view.click()
  await expect(detail.getByText(archived.archiveReason)).toBeVisible()
  await detail.getByRole('button', { name: 'Close dialog' }).click()
  for (const response of [[], [setting]]) {
    rows = response
    await view.click()
    await expect(detail.getByRole('heading', { name: 'Record unavailable' })).toBeVisible()
    await expect(detail.getByText(archived.archiveReason)).toHaveCount(0)
    await detail.getByRole('button', { name: 'Close dialog' }).click()
  }
  rows = [{ ...archived, _id: mediaId }]
  await view.click()
  await expect(detail.getByRole('alert')).toContainText('unexpected response')
  rows = [{ ...archived, updatedAt: 'invalid' }]
  await detail.getByRole('button', { name: 'Try again' }).click()
  await expect(detail.getByRole('alert')).toContainText('unexpected response')
  rows = [archived]
  await detail.getByRole('button', { name: 'Try again' }).click()
  await expect(detail.getByText(archived.archiveReason)).toBeVisible()
  expect(requests.length).toBeGreaterThanOrEqual(6)
})

test('CMS details discard an obsolete read and recover from a denied detail request', async ({ page, mock }) => {
  await signIn(page, mock)
  const path = `${apiBase}/admin/cms/pages`
  const second = { ...editorial, _id: mediaId, title: 'Second page', slug: 'second', body: 'Second page detail' }
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  let status = 403
  let returned = { ...second, _id: recordId }
  await page.route(`${path}?*`, (route) => route.fulfill({ json: success([editorial, second], true) }))
  await page.route(path + '/' + recordId, async (route) => {
    started.resolve()
    await release.promise
    await route.fulfill({ json: success({ ...editorial, body: 'Obsolete detail' }) }).catch(() => {})
  })
  await page.route(path + '/' + mediaId, (route) => route.fulfill({
    status, json: status === 200 ? success(returned) : mockFailure(status, 'FORBIDDEN').body,
  }))
  const detail = page.getByRole('dialog', { name: 'Content details' })
  try {
    await page.goto('/admin/cms/pages')
    const firstView = page.getByRole('row', { name: /Fixture page/ }).getByRole('button', { name: 'View details' })
    await firstView.click()
    await started.promise
    await expect(detail.getByText('Loading content details…')).toBeVisible()
    await detail.getByRole('button', { name: 'Close dialog' }).click()
    await expect(firstView).toBeFocused()
    await page.getByRole('row', { name: /Second page/ }).getByRole('button', { name: 'View details' }).click()
    await expect(detail.getByRole('alert')).toContainText('This request was denied.')
    await expect(detail.getByText(second.body)).toHaveCount(0)
    release.resolve()
    status = 200
    await detail.getByRole('button', { name: 'Try again' }).click()
    await expect(detail.getByRole('alert')).toContainText('unexpected response')
    returned = second
    await detail.getByRole('button', { name: 'Try again' }).click()
    await expect(detail.getByText(second.body)).toBeVisible()
    await expect(detail.getByText('Obsolete detail')).toHaveCount(0)
  } finally {
    release.resolve()
  }
})

for (const path of ['/admin/audit-logs', '/admin/cms/pages']) {
  test(`session takeover clears the open detail on ${path}`, async ({ page, context, mock }) => {
    await signIn(page, mock)
    const protectedText = 'Protected detail text'
    if (path.endsWith('audit-logs')) {
      await page.route(`${apiBase}${path}?*`, (route) => route.fulfill({ json: success([{
        _id: recordId, actorId: null, actorLabel: 'Anonymous / System', action: 'Test action',
        target: protectedText, createdAt: '2026-12-24T08:00:00.000Z',
      }], true) }))
    } else {
      await page.route(`${apiBase}${path}?*`, (route) => route.fulfill({ json: success([editorial], true) }))
      await page.route(`${apiBase}${path}/${recordId}`, (route) => route.fulfill({
        json: success({ ...editorial, body: protectedText }),
      }))
    }
    await page.goto(path)
    await page.getByRole('button', { name: 'View details' }).click()
    await expect(page.getByRole('dialog').getByText(protectedText, { exact: true })).toBeVisible()
    const second = await context.newPage()
    await second.goto('/login')
    await second.getByRole('button', { name: 'Use this tab' }).click()
    await expect(page.getByRole('button', { name: 'Use this tab' })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText(protectedText, { exact: true })).toHaveCount(0)
  })
}

test('CMS pages still create drafts, publish edits, archive and restore', async ({ page, mock }) => {
  await signIn(page, mock)
  const path = `${apiBase}/admin/cms/pages`
  let row = null
  const writes = []
  await page.route(`${path}**`, (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'GET') {
      const archived = url.searchParams.get('status') === 'archived'
      return route.fulfill({ json: success(row && row.archived === archived ? [row] : [], true) })
    }
    const body = request.postDataJSON()
    writes.push({ method: request.method(), path: url.pathname, body })
    if (request.method() === 'DELETE') row = { ...row, archived: true, archiveReason: body.reason }
    else if (url.pathname.endsWith('/restore')) {
      row = { ...row, status: 'draft', archived: false, archiveReason: undefined }
    } else row = { _id: recordId, ...body, archived: false }
    return route.fulfill({ json: success(row) })
  })
  await page.goto('/admin/cms/pages')
  const dialog = page.getByRole('dialog')
  await page.getByRole('button', { name: 'Add content' }).click()
  await dialog.getByRole('textbox', { name: 'Title', exact: true }).fill('New page')
  await dialog.getByLabel('Body', { exact: true }).fill('New content')
  await dialog.getByLabel('Slug').fill('new-page')
  await expect(dialog.getByLabel('Publication')).toHaveValue('draft')
  await dialog.getByRole('button', { name: 'Save content' }).click()
  await expect(page.getByRole('cell', { name: 'Draft', exact: true })).toBeVisible()
  await page.getByRole('button', { name: /^Edit for / }).click()
  await dialog.getByLabel('Publication').selectOption('published')
  await dialog.getByRole('button', { name: 'Save content' }).click()
  await expect(page.getByRole('cell', { name: 'Published', exact: true })).toBeVisible()
  await page.getByRole('button', { name: /^Archive for / }).click()
  await dialog.getByLabel('Archive reason').fill('Scheduled retirement')
  await dialog.getByRole('button', { name: 'Archive', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await page.getByLabel('Visibility').selectOption('archived')
  await page.getByRole('button', { name: /^Restore for / }).click()
  await dialog.getByLabel('Restore reason').fill('Available again')
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await page.getByLabel('Visibility').selectOption('active')
  await expect(page.getByRole('cell', { name: 'Draft', exact: true })).toBeVisible()
  const body = { title: 'New page', body: 'New content', slug: 'new-page' }
  const endpoint = '/api/v1/admin/cms/pages'
  expect(writes).toEqual([
    { method: 'POST', path: endpoint, body: { ...body, status: 'draft' } },
    { method: 'PATCH', path: endpoint + '/' + recordId, body: { ...body, status: 'published' } },
    { method: 'DELETE', path: endpoint + '/' + recordId, body: { reason: 'Scheduled retirement' } },
    { method: 'POST', path: endpoint + '/' + recordId + '/restore', body: { reason: 'Available again' } },
  ])
})

test('editorial image selection is invalidated during reload and uses fresh options after retry', async ({ page, mock }) => {
  await signIn(page, mock)
  const hero = { _id: recordId, title: 'Fixture hero', body: 'Hero body', status: 'draft', archived: false, imageId: mediaId }
  const replacement = { ...imageRow, _id: 'c'.repeat(24), url: 'https://fixture.invalid/replacement.png' }
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  let failReload = false
  let replacementAvailable = false
  const writes = []
  await page.route(`${apiBase}/admin/media`, async (route) => {
    if (failReload) {
      started.resolve()
      await release.promise
      return route.fulfill({ status: 500, json: { success: false, message: 'Fixture read failed' } })
    }
    const image = replacementAvailable ? replacement : imageRow
    return route.fulfill({ json: success([{ ...image, publicId: 'fixture/' + image._id }]) })
  })
  await page.route(`${apiBase}/admin/cms/heroes?*`, (route) => route.fulfill({ json: success([hero], true) }))
  await page.route(`${apiBase}/admin/cms/heroes/${hero._id}`, (route) => {
    expect(route.request().method()).toBe('PATCH')
    const body = route.request().postDataJSON()
    writes.push(body)
    return route.fulfill({ json: success({ ...hero, ...body, ...(writes.length === 1 && { status: undefined }) }) })
  })
  try {
    await page.goto('/admin/cms/heroes')
    await page.getByRole('button', { name: /^Edit for / }).click()
    const dialog = page.getByRole('dialog')
    const image = dialog.getByRole('combobox', { name: 'Image', exact: true })
    const save = dialog.getByRole('button', { name: 'Save content' })
    await expect(dialog.getByText(new RegExp('Selected: ' + mediaId))).toBeVisible()
    await image.fill(mediaId)
    await expect(dialog.getByRole('option', { name: new RegExp(mediaId) })).toBeVisible()
    await image.press('Escape')
    await expect(dialog.getByText('Preview unavailable')).toBeVisible()
    failReload = true
    await save.click()
    await started.promise
    await expect(dialog.getByText('Loading active media options…')).toBeVisible()
    await expect(image).toBeDisabled()
    await expect(dialog.getByRole('listbox', { name: 'Image' })).toHaveCount(0)
    await dialog.getByRole('checkbox').check()
    await expect(save).toBeDisabled()
    release.resolve()
    await expect(dialog.getByRole('heading', { name: 'Active media options unavailable' })).toBeVisible()
    await expect(save).toBeDisabled()
    expect(writes.map(({ imageId }) => imageId)).toEqual([mediaId])
    failReload = false
    replacementAvailable = true
    await dialog.getByRole('button', { name: 'Retry active media' }).click()
    await expect(dialog.getByText('Select an available active image.')).toBeVisible()
    await expect(dialog.getByText(/^Selected:/)).toHaveCount(0)
    await expect(dialog.getByText('Preview unavailable')).toHaveCount(0)
    await expect(save).toBeDisabled()
    await page.route(replacement.url, (route) => route.fulfill({ contentType: 'image/png', body: previewImage }))
    await image.fill('replacement.png')
    await expect(dialog.getByRole('option', { name: /replacement.png/ })).toBeVisible()
    await image.press('ArrowDown')
    await image.press('Enter')
    await expect(dialog.getByText(new RegExp('Selected: ' + replacement._id))).toBeVisible()
    await expect(dialog.getByRole('img', { name: `Preview of image ${replacement._id}` })).toBeVisible()
    await save.click()
    await expect(page.getByText('Change saved.')).toBeVisible()
    expect(writes.map(({ imageId }) => imageId)).toEqual([mediaId, replacement._id])
  } finally {
    release.resolve()
  }
})

for (const [kind, endpoint, row] of [['pages', 'cms/pages', editorial], ['media', 'media/catalog', imageRow]]) {
  test(`${kind} exact ID resets pagination and clearing it restores discovery`, async ({ page, mock }) => {
    const queries = []
    await signIn(page, mock)
    await page.route(`${apiBase}/admin/${endpoint}?*`, (route) => {
      const query = Object.fromEntries(new URL(route.request().url()).searchParams)
      queries.push(query)
      const total = query.id ? Number(query.id === row._id) : 26
      return route.fulfill({ json: { ...success(total ? [row] : []),
        pagination: { page: Number(query.page), limit: 25, total, totalPages: Math.ceil(total / 25) } } })
    })
    await page.goto('/admin/cms/' + kind)
    await page.getByLabel('Sort').selectOption('oldest')
    await page.getByRole('button', { name: 'Next page' }).click()
    await expect(page.getByText('26 items · Page 2 of 2')).toBeVisible()
    const input = page.getByLabel('Record ID')
    const apply = page.getByRole('button', { name: 'Apply ID filter' })
    const before = queries.length
    await input.fill(row._id + '0')
    await apply.click()
    await expect(page.getByLabel('Record ID', { exact: true })).toHaveAccessibleDescription('Use a 24-character hexadecimal ID.')
    await expect(page.getByText('26 items · Page 2 of 2')).toBeVisible()
    expect(queries).toHaveLength(before)
    await input.fill(' ' + row._id + ' ')
    await apply.click()
    await expect(page.getByText('1 item · Page 1 of 1')).toBeVisible()
    expect(queries.at(-1)).toMatchObject({ page: '1', id: row._id, sort: 'oldest' })
    await input.clear()
    await apply.click()
    await expect(page.getByText('26 items · Page 1 of 2')).toBeVisible()
    expect(queries.at(-1)).not.toHaveProperty('id')
  })
}

for (const [kind, endpoint, valid, invalid] of [
  ['pages', 'cms/pages', editorial, [{ archived: undefined }, { status: undefined }, { status: 'review' }, { slug: false }]],
  ['media', 'media/catalog', imageRow, [{ archived: 'false' }, { url: undefined }, { url: 'invalid-image' }]],
]) {
  test(`${kind} rejects malformed management rows and recovers on a valid retry`, async ({ page, mock }) => {
    await signIn(page, mock)
    let row = { ...valid, ...invalid[0] }
    await page.route(`${apiBase}/admin/${endpoint}?*`, (route) => route.fulfill({ json: success([row], true) }))
    await page.goto('/admin/cms/' + kind)
    for (const changes of invalid) {
      await expect(page.getByRole('heading', { name: 'Collection unavailable' })).toBeVisible()
      await expect(page.getByRole('cell', { name: valid.title ?? valid.url, exact: true })).toHaveCount(0)
      const next = invalid.indexOf(changes) + 1
      row = { ...valid, ...invalid[next] }
      const response = page.waitForResponse((candidate) => candidate.url().startsWith(`${apiBase}/admin/${endpoint}?`))
      await page.getByRole('button', { name: 'Try again' }).click()
      await response
    }
    await expect(page.getByRole('cell', { name: valid.title ?? valid.url, exact: true })).toBeVisible()
  })
}

for (const [kind, endpoint, valid, malformed] of [
  ['pages', 'cms/pages', editorial, { status: undefined }],
  ['media', 'media/catalog', imageRow, { url: undefined }],
]) {
  test(`${kind} preserves uncertainty after a malformed archive response`, async ({ page, mock }) => {
    await signIn(page, mock)
    let row = valid
    let writes = 0
    const reads = []
    await page.route(`${apiBase}/admin/${endpoint}?*`, (route) => {
      const query = Object.fromEntries(new URL(route.request().url()).searchParams)
      reads.push(query)
      return route.fulfill({ json: success(query.status === 'all' || !row.archived ? [row] : [], true) })
    })
    const path = kind === 'media' ? 'media' : endpoint
    await page.route(`${apiBase}/admin/${path}/${valid._id}`, (route) => {
      expect(route.request().method()).toBe('DELETE')
      writes += 1
      row = { ...row, archived: true, archiveReason: route.request().postDataJSON().reason }
      return route.fulfill({ json: success({ ...row, ...(kind === 'media' && { publicId: 'fixture/image' }), ...malformed }) })
    })
    await page.goto('/admin/cms/' + kind)
    await page.getByRole('button', { name: /^Archive for / }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Archive reason').fill('Archive this fixture')
    await dialog.getByRole('button', { name: 'Archive', exact: true }).click()
    await expect(dialog.getByText('Outcome unconfirmed.', { exact: true })).toBeVisible()
    await expect(dialog.getByText('The exact record is currently archived.', { exact: true })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Archive', exact: true })).toBeDisabled()
    await expect(page.getByText('Change saved.')).toHaveCount(0)
    expect(reads).toContainEqual(expect.objectContaining({ id: valid._id, status: 'all' }))
    expect(writes).toBe(1)
  })
}
