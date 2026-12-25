import { Buffer } from 'node:buffer'
import { createServer } from 'node:http'
import { apiBase, logIn, portalOrigin, signInButton } from './helpers/portal.js'
import { expect, mockPassword, test } from './fixtures/mock-api.js'

const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 11, 22, 33])
const mediaId = 'a'.repeat(24)
const recordId = 'b'.repeat(24)
const pagination = (data) => ({ page: 1, limit: 25, total: data.length, totalPages: Math.ceil(data.length / 25) })
const success = (data, paged = false) => ({ success: true, message: 'OK', data, ...(paged ? { pagination: pagination(data) } : {}) })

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
    json: success([{ _id: recordId, actorLabel: 'Synthetic administrator', action: 'POST /admin/cms/pages/:id/restore',
      target: recordId, createdAt: '2026-12-24T08:00:00.000Z' }], true),
  }))
  await page.goto('/admin/cms/pages')
  await page.getByLabel('Visibility').selectOption('archived')
  await page.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(page.getByText('Restoration saves a draft.', { exact: false })).toBeVisible()
  await page.getByLabel('Restore reason').fill('Review the page')
  await page.getByRole('dialog').getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(page.getByText('Change saved.')).toBeVisible()
  expect(writes).toEqual([{ reason: 'Review the page' }])
  await page.getByLabel('Visibility').selectOption('active')
  await expect(page.getByRole('cell', { name: 'Draft', exact: true })).toBeVisible()
  await page.goto('/admin/audit-logs')
  await expect(page.getByRole('cell', { name: 'Synthetic administrator' })).toBeVisible()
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

const editorial = { _id: recordId, title: 'Fixture page', body: 'Page body', slug: 'fixture', status: 'draft', archived: false }
const imageRow = { _id: mediaId, url: 'https://fixture.invalid/image.png', archived: false }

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
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    const dialog = page.getByRole('dialog')
    const image = dialog.getByRole('combobox', { name: 'Image', exact: true })
    const save = dialog.getByRole('button', { name: 'Save content' })
    await expect(image).toHaveValue(mediaId)
    failReload = true
    await save.click()
    await started.promise
    await expect(dialog.getByText('Loading active media options…')).toBeVisible()
    await expect(image).toBeDisabled()
    await expect(image.locator('option')).toHaveText(['Select an active image'])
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
    await expect(image).toHaveValue('')
    await expect(save).toBeDisabled()
    await image.selectOption(replacement._id)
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
    await expect(page.getByRole('alert')).toHaveText('Use a 24-character hexadecimal ID.')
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
      await expect(page.getByRole('cell', { name: valid.title ?? valid.url })).toHaveCount(0)
      const next = invalid.indexOf(changes) + 1
      row = { ...valid, ...invalid[next] }
      const response = page.waitForResponse((candidate) => candidate.url().startsWith(`${apiBase}/admin/${endpoint}?`))
      await page.getByRole('button', { name: 'Try again' }).click()
      await response
    }
    await expect(page.getByRole('cell', { name: valid.title ?? valid.url })).toBeVisible()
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
    await page.getByRole('button', { name: 'Archive', exact: true }).click()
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
