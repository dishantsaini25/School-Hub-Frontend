import { expect, mockFailure, mockPassword, mockSuccess, test as base } from './fixtures/mock-api.js'
import { apiBase, dashboardHeading, logIn, signInButton } from './helpers/portal.js'

const path = '/admin/parent-links'
const id = (index) => String(index).padStart(24, '0')
const dialog = (page) => page.getByRole('dialog')
const relationship = (page, relation) => page.getByRole('row').filter({ has: page.getByRole('cell', { name: relation, exact: true }) })
const count = (mock, method, endpoint = path) => mock.linkCalls.filter((call) =>
  call.method === method && call.path === endpoint).length

const test = base.extend({
  browseMock: [async ({ context, mock }, use) => {
    const seen = new Map()
    const calls = []
    // Extend the existing synthetic relationship state without modifying the
    // shared mock. Writes and injected failures still use its original routes.
    await context.route(`${apiBase}${path}/browse**`, async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      const query = Object.fromEntries(url.searchParams)
      calls.push(query)
      const authorization = request.headers().authorization
      const result = await request.frame().page().evaluate(async ({ url, authorization }) => {
        const reply = await globalThis.fetch(url, { headers: { Authorization: authorization } })
        return { status: reply.status, body: await reply.json() }
      }, { url: apiBase + path, authorization })
      if (!Array.isArray(result.body.data)) {
        await route.fulfill({ status: result.status, json: result.body })
        return
      }
      const current = new Set(result.body.data.map(({ _id }) => _id))
      for (const [id, old] of seen) {
        if (!current.has(id)) seen.set(id, { ...old, archived: true, archiveReason: 'Archived in fixture' })
      }
      for (const row of result.body.data) seen.set(row._id, row)
      const visibility = query.status ?? 'active'
      const rows = [...seen.values()].filter((row) =>
        (visibility === 'all' || row.archived === (visibility === 'archived')) &&
        ['_id', 'parentId', 'studentId'].every((field) => {
          const filter = query[field === '_id' ? 'id' : field]
          return !filter || row[field] === filter
        }))
      rows.sort((left, right) => (left._id.localeCompare(right._id)) * (query.sort === 'oldest' ? 1 : -1))
      const page = Number(query.page ?? 1)
      const limit = Number(query.limit ?? 25)
      await route.fulfill({ json: { success: true, data: rows.slice((page - 1) * limit, page * limit),
        pagination: { page, limit, total: rows.length, totalPages: Math.ceil(rows.length / limit) } } })
    })
    await use({ calls, mock })
  }, { auto: true }],
})

async function signIn(page, role = 'admin') {
  await page.goto('/login')
  await expect(signInButton(page)).toBeEnabled()
  await logIn(page, role + '@school.test', mockPassword)
  await expect(dashboardHeading(page, role)).toBeVisible()
}

async function openLinks(page) {
  await signIn(page)
  const menu = page.getByRole('button', { name: 'Open navigation' })
  if (await menu.isVisible()) await menu.click()
  await page.getByRole('link', { name: 'Parent links', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Parent links', exact: true })).toBeVisible()
}

async function selectAccount(page, root, label, query) {
  const picker = root.getByRole('combobox', { name: label, exact: true })
  await picker.fill(query)
  await expect(page.getByRole('option', { name: new RegExp(query, 'i') })).toBeVisible()
  await picker.press('ArrowDown')
  await picker.press('Enter')
  await expect(picker).toHaveAttribute('aria-expanded', 'false')
  return picker
}

const accountEmail = (value) => 'account' + value.slice(-2) + '@school.test'

async function createForm(page, parentId, studentId, relation) {
  await page.getByRole('button', { name: 'Add link' }).click()
  const form = dialog(page)
  await selectAccount(page, form, 'Parent', accountEmail(parentId))
  await selectAccount(page, form, 'Student', accountEmail(studentId))
  await form.getByLabel('Relationship').fill(relation)
  return form
}

function writeRequest(page, method, endpoint = path) {
  return page.waitForRequest((request) => request.method() === method && request.url() === apiBase + endpoint)
}

test('resolves visible relationships and searches both scopes without loading every page', async ({ page, mock }) => {
  const accounts = ['parent', 'student'].flatMap((role, group) =>
    Array.from({ length: 99 }, (_, index) => ({
      _id: id(2000 + group * 100 + index), name: 'Shared Name', email: role + index + '@school.test', role,
      archived: false, createdAt: '2026-12-15T10:00:00.000Z', updatedAt: '2026-12-15T10:00:00.000Z',
    })))
  mock.addLinkOptions(accounts)
  const lookups = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (['/api/v1/admin/parents', '/api/v1/admin/students'].includes(url.pathname)) lookups.push(url.searchParams)
  })
  await openLinks(page)
  const nav = page.getByRole('navigation', { name: 'Administrator navigation' })
  await expect(nav.getByRole('link')).toHaveCount(18)
  await expect(nav.getByRole('link', { name: 'Admissions', exact: true })).toHaveAttribute('href', '/admin/workflows/applications')
  await expect(nav.getByRole('link', { name: 'Finance', exact: true })).toHaveAttribute('href', '/admin/workflows/invoices')
  await expect(nav.getByRole('link', { name: 'Announcements', exact: true })).toHaveAttribute('href', '/admin/announcements')
  await expect(nav.getByRole('link', { name: 'Knowledge Management', exact: true })).toHaveAttribute('href', '/admin/knowledge')
  await expect(nav.getByRole('link', { name: 'Enquiries', exact: true })).toHaveAttribute('href', '/admin/enquiries')
  for (const [relation, parent, student] of [
    ['Guardian', 'Account 02', 'Account 01'], ['Parent', 'Account 02', 'Account 05'],
    ['Family contact', 'Account 06', 'Account 01'],
  ]) {
    await expect(relationship(page, relation)).toContainText(parent)
    await expect(relationship(page, relation)).toContainText(student)
  }
  await page.getByRole('button', { name: 'Add link' }).click()
  const form = dialog(page)
  const parent = await selectAccount(page, form, 'Parent', 'parent98@school.test')
  await parent.fill('no account')
  await expect(form.getByText('No matching active accounts')).toBeVisible()
  await expect(form.getByText(/Selected:.*parent98@school.test/)).toBeVisible()
  await selectAccount(page, form, 'Student', 'student98@school.test')
  await form.getByLabel('Relationship').fill('  Emergency contact  ')
  const sent = writeRequest(page, 'POST')
  await form.getByRole('button', { name: 'Create link' }).click()
  expect((await sent).postDataJSON()).toEqual({ parentId: id(2098), studentId: id(2198), relation: 'Emergency contact' })
  await expect(relationship(page, 'Emergency contact')).toContainText('student98@school.test')
  expect(lookups.length).toBeGreaterThan(0)
  expect(lookups.every((query) => query.get('page') === '1' && query.get('limit') === '15')).toBe(true)
  expect(count(mock, 'POST')).toBe(1)
})

test('rejects a non-admin without relationship or option reads', async ({ page, mock }) => {
  await signIn(page, 'teacher')
  await page.goto(path)
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  expect(mock.linkCalls).toEqual([])
  expect(mock.accountCalls).toEqual([])
})

test('keeps relationships usable after a failed search and ignores stale responses', async ({ page, mock }) => {
  await openLinks(page)
  const account = page.getByRole('combobox', { name: 'Filter by parent', exact: true })
  await expect(relationship(page, 'Guardian')).toContainText('Account 02')
  const held = mock.nextAccount('GET', '/admin/parents', mockFailure(500, 'INTERNAL'), { pause: true })
  await account.fill('old')
  await held.started
  await expect(page.getByText('Loading options…')).toBeVisible()
  await selectAccount(page, page, 'Filter by parent', 'account02@school.test')
  held.release()
  await held.settled
  await expect(relationship(page, 'Guardian')).toBeVisible()

  mock.nextAccount('GET', '/admin/parents', mockFailure(500, 'INTERNAL'))
  await account.fill('different')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Retry filter by parent search' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add link' })).toBeEnabled()
  await expect(relationship(page, 'Guardian')).toBeVisible()
})

test('retries malformed link data and shows a bounded empty page', async ({ page, mock }) => {
  mock.nextLink('GET', path, mockSuccess({ rows: [] }))
  mock.nextLink('GET', path, mockSuccess([]))
  await openLinks(page)
  await expect(page.getByRole('alert')).toContainText('unexpected response')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'No active parent links' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add link' })).toBeEnabled()
  await expect(page.getByRole('navigation', { name: 'Parent link pages' })).toContainText('0 items')
  expect(count(mock, 'GET')).toBe(2)
})

test('preserves selections and free text on invalid-reference and duplicate-pair rejection', async ({ page, mock }) => {
  await openLinks(page)
  const form = await createForm(page, id(2), id(1), 'Backup contact')
  const submit = form.getByRole('button', { name: 'Create link' })
  mock.nextLink('POST', path, {
    status: 400, body: { success: false, code: 'INVALID', message: 'Check both roles', fieldErrors: { parentId: 'Parent no longer active' } },
  })
  await submit.click()
  await expect(form.getByText('Parent no longer active')).toBeVisible()
  await expect(form.getByText(/Selected:.*account02@school.test/)).toBeVisible()
  await expect(form.getByText(/Selected:.*account01@school.test/)).toBeVisible()
  await expect(form.getByLabel('Relationship')).toHaveValue('Backup contact')
  await submit.click()
  await expect(form.getByRole('alert')).toContainText('already have an active link')
  await expect(form.getByLabel('Relationship')).toHaveValue('Backup contact')
  expect(count(mock, 'POST')).toBe(2)
})

test('handles archive not-found and archives and recreates a pair using its link ID', async ({ page, mock }) => {
  await openLinks(page)
  await expect(relationship(page, 'Guardian')).toContainText('Account 02')
  const endpoint = path + '/' + id(1001)
  mock.nextLink('DELETE', endpoint, mockFailure(404, 'NOT_FOUND'))
  await relationship(page, 'Guardian').getByRole('button', { name: /Archive link/ }).click()
  let form = dialog(page)
  const archive = form.getByRole('button', { name: 'Archive relationship' })
  await archive.click()
  await expect(form.getByLabel('Archive reason')).toHaveAttribute('aria-invalid', 'true')
  expect(count(mock, 'DELETE', endpoint)).toBe(0)
  await form.getByLabel('Archive reason').fill('  Change of guardian  ')
  await archive.click()
  await expect(form.getByRole('alert')).toContainText('no longer available')
  await expect(form.getByLabel('Archive reason')).toHaveValue('  Change of guardian  ')
  await form.getByRole('button', { name: 'Close and refresh links' }).click()

  await relationship(page, 'Guardian').getByRole('button', { name: /Archive link/ }).click()
  await form.getByLabel('Archive reason').fill('  Change of guardian  ')
  const sent = writeRequest(page, 'DELETE', endpoint)
  await archive.click()
  expect((await sent).postDataJSON()).toEqual({ reason: 'Change of guardian' })
  await expect(relationship(page, 'Guardian')).toHaveCount(0)
  form = await createForm(page, id(2), id(1), 'Guardian restored as a new relationship')
  const created = page.waitForResponse((response) => response.url() === apiBase + path &&
    response.request().method() === 'POST' && response.status() === 201)
  await form.getByRole('button', { name: 'Create link' }).click()
  expect((await (await created).json()).data._id).not.toBe(id(1001))
  await expect(relationship(page, 'Guardian restored as a new relationship')).toBeVisible()
})

test('reconciles an uncertain create and requires acknowledgement after reopening the pair', async ({ page, mock }) => {
  await openLinks(page)
  const pending = mock.nextLink('POST', path, { commit: true, disconnect: true }, { pause: true })
  let form = await createForm(page, id(6), id(5), 'Emergency contact')
  const submit = form.getByRole('button', { name: 'Create link' })
  await submit.click()
  await pending.started
  await expect(submit).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(form).toBeVisible()
  expect(count(mock, 'POST')).toBe(1)
  pending.release()
  await expect(form.getByText(/active pair matches.*does not confirm/i)).toBeVisible()
  await form.getByRole('button', { name: 'Close and refresh links' }).click()
  await expect(relationship(page, 'Emergency contact')).toBeVisible()
  form = await createForm(page, id(6), id(5), 'Alternate description')
  await expect(form.getByRole('alert')).toContainText('previous change')
  await expect(submit).toBeDisabled()
  await form.getByRole('button', { name: 'Check previous outcome' }).click()
  await expect(form.getByText(/active pair matches.*does not confirm/i)).toBeVisible()
  expect(count(mock, 'POST')).toBe(1)
  await form.getByRole('checkbox', { name: /I acknowledge/ }).check()
  await submit.click()
  await expect(form.getByRole('alert').filter({ hasText: 'already have an active link' })).toBeVisible()
  await expect(form.getByRole('alert').filter({ hasText: 'previous change' })).toBeVisible()
  expect(count(mock, 'POST')).toBe(2)
})

test('reconciles an uncertain archive by exact ID and rejects malformed creation success', async ({ page, mock, browseMock }) => {
  await openLinks(page)
  const endpoint = path + '/' + id(1001)
  mock.nextLink('DELETE', endpoint, { commit: true, disconnect: true })
  await relationship(page, 'Guardian').getByRole('button', { name: /Archive link/ }).click()
  let form = dialog(page)
  await form.getByLabel('Archive reason').fill('Ended')
  await form.getByRole('button', { name: 'Archive relationship' }).click()
  await expect(form.getByText(/exact link ID is archived.*does not confirm/i)).toBeVisible()
  expect(browseMock.calls).toContainEqual(expect.objectContaining({ id: id(1001), status: 'all' }))
  await form.getByRole('button', { name: 'Close and refresh links' }).click()
  await expect(relationship(page, 'Guardian')).toHaveCount(0)
  form = await createForm(page, id(2), id(1), 'New guardian')
  await expect(form.getByRole('alert')).toContainText('previous change')
  const submit = form.getByRole('button', { name: 'Create link' })
  await expect(submit).toBeDisabled()
  await form.getByRole('button', { name: 'Check previous outcome' }).click()
  await expect(form.getByText(/exact link ID is archived.*does not confirm/i)).toBeVisible()
  expect(count(mock, 'DELETE', endpoint)).toBe(1)
  expect(count(mock, 'POST')).toBe(0)
  await form.getByRole('checkbox', { name: /I acknowledge/ }).check()
  mock.nextLink('POST', path, mockSuccess({ parentId: id(2), studentId: id(1), relation: 'Inconsistent' }))
  await submit.click()
  await expect(form.getByRole('alert')).toContainText('Outcome unconfirmed')
  await expect(form.getByText(/pair was not found.*unconfirmed/i)).toBeVisible()
  expect(count(mock, 'POST')).toBe(1)
})

test('browses an archived pair by exact IDs and offers restoration only', async ({ page, browseMock }) => {
  await openLinks(page)
  await relationship(page, 'Guardian').getByRole('button', { name: /Archive link/ }).click()
  await dialog(page).getByLabel('Archive reason').fill('Historical example')
  await dialog(page).getByRole('button', { name: 'Archive relationship' }).click()
  await expect(relationship(page, 'Guardian')).toHaveCount(0)
  await page.getByLabel('Visibility').selectOption('archived')
  await selectAccount(page, page, 'Filter by parent', 'account02@school.test')
  await selectAccount(page, page, 'Filter by student', 'account01@school.test')
  const row = relationship(page, 'Guardian')
  await expect(row).toContainText('Archived')
  await expect(row.getByRole('button', { name: /Archive link|Edit relationship/ })).toHaveCount(0)
  await expect(row.getByRole('button', { name: /^Restore relationship/ })).toBeVisible()
  const detail = row.getByRole('button', { name: /^View relationship/ })
  await detail.click()
  await expect(dialog(page)).toContainText('Archived in fixture')
  await page.keyboard.press('Escape')
  await expect(detail).toBeFocused()
  expect(browseMock.calls).toContainEqual(expect.objectContaining({ status: 'archived', parentId: id(2), studentId: id(1) }))
  const writes = []
  await page.route(apiBase + path + '/' + id(1001) + '/restore', (route) => {
    expect(route.request().method()).toBe('POST')
    writes.push(route.request().postDataJSON())
    if (writes.length === 1) return route.fulfill({ status: 409, json: mockFailure(409, 'CONFLICT').body })
    const time = '2026-12-15T10:00:00.000Z'
    return route.fulfill({ json: mockSuccess({
      _id: id(1001), parentId: id(2), studentId: id(1), relation: 'Guardian',
      archived: false, createdAt: time, updatedAt: time,
    }).body })
  })
  await row.getByRole('button', { name: /^Restore relationship/ }).click()
  const form = dialog(page)
  await expect(form.getByText(/Confirm restoration/)).toBeVisible()
  const restore = form.getByRole('button', { name: 'Restore relationship' })
  await restore.click()
  await expect(form.getByLabel('Restore reason')).toHaveAttribute('aria-invalid', 'true')
  expect(writes).toEqual([])
  await form.getByLabel('Restore reason').fill('Eligibility checked')
  await restore.click()
  await expect(form.getByRole('alert')).toContainText('already active')
  await expect(form.getByLabel('Restore reason')).toHaveValue('Eligibility checked')
  await restore.click()
  await expect(form).toHaveCount(0)
  expect(writes).toEqual([{ reason: 'Eligibility checked' }, { reason: 'Eligibility checked' }])
})

test('edits only relationship text and reconciles an uncertain edit with an exact read', async ({ page, mock, browseMock }) => {
  const linkId = id(1001)
  const writes = []
  let exactRead
  await page.route(`${apiBase}${path}/browse**`, (route) => {
    const query = Object.fromEntries(new URL(route.request().url()).searchParams)
    if (!query.id) return route.fallback()
    exactRead = query
    const time = '2026-12-15T10:00:00.000Z'
    return route.fulfill({ json: { success: true,
      data: [{ _id: linkId, parentId: id(2), studentId: id(1), relation: 'Caregiver', archived: false, createdAt: time, updatedAt: time }],
      pagination: { page: 1, limit: 1, total: 1, totalPages: 1 },
    } })
  })
  await page.route(apiBase + path + '/' + linkId, (route) => {
    expect(route.request().method()).toBe('PATCH')
    writes.push(route.request().postDataJSON())
    return route.abort()
  })
  await openLinks(page)
  await relationship(page, 'Guardian').getByRole('button', { name: /^Edit relationship/ }).click()
  const form = dialog(page)
  await expect(form.getByRole('combobox')).toHaveCount(0)
  await form.getByLabel('Relationship').fill('Caregiver')
  await form.getByRole('button', { name: 'Save relationship' }).click()
  await expect(form.getByLabel('Edit reason')).toHaveAttribute('aria-invalid', 'true')
  await form.getByLabel('Edit reason').fill('Reviewed relationship')
  await form.getByRole('button', { name: 'Save relationship' }).click()
  await expect(form.getByText(/current record matches the requested change/)).toBeVisible()
  await expect(form.getByRole('button', { name: 'Save relationship' })).toHaveCount(0)
  expect(writes).toEqual([{ relation: 'Caregiver', expectedRelation: 'Guardian', reason: 'Reviewed relationship' }])
  expect(exactRead).toEqual({ id: linkId, status: 'all', limit: '1' })
  expect(count(mock, 'POST')).toBe(0)
  expect(browseMock.calls.length).toBeGreaterThan(0)
})

test('refreshes a stale edit and requires a new submission against the current relation', async ({ page, mock }) => {
  let relation = 'Guardian'
  const linkId = id(1001)
  const time = '2026-12-15T10:00:00.000Z'
  const row = () => ({ _id: linkId, parentId: id(2), studentId: id(1), relation, archived: false, createdAt: time, updatedAt: time })
  const writes = []
  await page.route(`${apiBase}${path}/browse**`, (route) => route.fulfill({
    json: { success: true, data: [row()], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } },
  }))
  await page.route(apiBase + path + '/' + linkId, (route) => {
    expect(route.request().method()).toBe('PATCH')
    const body = route.request().postDataJSON()
    writes.push(body)
    if (body.expectedRelation !== relation) return route.fulfill({ status: 409, json: mockFailure(409, 'CONFLICT').body })
    relation = body.relation
    return route.fulfill({ json: mockSuccess(row()).body })
  })
  await openLinks(page)
  const form = dialog(page)
  await relationship(page, 'Guardian').getByRole('button', { name: /^Edit relationship/ }).click()
  relation = 'Updated by another admin'
  await form.getByLabel('Relationship').fill('Family contact')
  await form.getByLabel('Edit reason').fill('Reviewed')
  await form.getByRole('button', { name: 'Save relationship' }).click()
  await expect(form.getByRole('alert')).toContainText('has changed')
  await expect(form.getByLabel('Relationship')).toHaveValue('Family contact')
  await expect(form.getByRole('button', { name: 'Save relationship' })).toBeDisabled()
  await form.getByRole('button', { name: 'Close and refresh links' }).click()
  await relationship(page, relation).getByRole('button', { name: /^Edit relationship/ }).click()
  await expect(form.getByLabel('Relationship')).toHaveValue(relation)
  await form.getByLabel('Relationship').fill('Family contact')
  await form.getByLabel('Edit reason').fill('Reviewed again')
  await form.getByRole('button', { name: 'Save relationship' }).click()
  await expect(relationship(page, 'Family contact')).toBeVisible()
  expect(writes.map((body) => body.expectedRelation)).toEqual(['Guardian', 'Updated by another admin'])
  expect(count(mock, 'POST')).toBe(0)
})

test('exact record ID validates, resets pagination and preserves the visibility filter', async ({ page, browseMock }) => {
  const calls = []
  const recordId = id(1001)
  await page.route(`${apiBase}${path}/browse**`, (route) => {
    const query = Object.fromEntries(new URL(route.request().url()).searchParams)
    calls.push(query)
    const rows = Array.from({ length: 26 }, (_, index) => ({
      _id: id(1001 + index), parentId: id(2), studentId: id(1), relation: 'Fixture ' + index,
      archived: false, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    })).filter((row) => !query.id || row._id === query.id)
    const limit = 25
    const pageNumber = Number(query.page)
    return route.fulfill({ json: { success: true, data: rows.slice((pageNumber - 1) * limit, pageNumber * limit),
      pagination: { page: pageNumber, limit, total: rows.length, totalPages: Math.ceil(rows.length / limit) } } })
  })
  await openLinks(page)
  expect(browseMock.calls).toHaveLength(0)
  await page.getByLabel('Visibility').selectOption('all')
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByText('26 items · Page 2 of 2')).toBeVisible()
  const input = page.getByLabel('Record ID')
  const apply = page.getByRole('button', { name: 'Apply ID filter' })
  const before = calls.length
  await input.fill(recordId + '0')
  await apply.click()
  await expect(page.getByLabel('Record ID', { exact: true })).toHaveAccessibleDescription('Use a 24-character hexadecimal ID.')
  await expect(page.getByText('26 items · Page 2 of 2')).toBeVisible()
  expect(calls).toHaveLength(before)
  await input.fill(' ' + recordId + ' ')
  await apply.click()
  await expect(page.getByText('1 item · Page 1 of 1')).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Fixture 0', exact: true })).toBeVisible()
  expect(calls.at(-1)).toMatchObject({ page: '1', id: recordId, status: 'all' })
  await input.clear()
  await apply.click()
  await expect(page.getByText('26 items · Page 1 of 2')).toBeVisible()
  expect(calls.at(-1)).toMatchObject({ page: '1', status: 'all' })
  expect(calls.at(-1)).not.toHaveProperty('id')
})

function recoveryRows() {
  const timestamp = '2026-01-01T00:00:00.000Z'
  return Array.from({ length: 26 }, (_, index) => ({
    _id: id(1100 + index), parentId: id(2), studentId: id(2000 + index),
    relation: 'Recovery link ' + (index + 1), archived: false, createdAt: timestamp, updatedAt: timestamp,
  }))
}

async function mockRecoveryPages(page, rows, hold) {
  const calls = []
  await page.route(`${apiBase}${path}/browse**`, async (route) => {
    const query = Object.fromEntries(new URL(route.request().url()).searchParams)
    calls.push(query)
    const pageNumber = Number(query.page)
    const limit = 25
    const visible = rows.filter((row) => row.archived === (query.status === 'archived'))
    const attempt = hold?.(query)
    try {
      if (attempt) {
        attempt.started.resolve()
        await attempt.release.promise
      }
      await route.fulfill({ json: { success: true, data: visible.slice((pageNumber - 1) * limit, pageNumber * limit),
        pagination: { page: pageNumber, limit, total: visible.length, totalPages: Math.ceil(visible.length / limit) } } })
    } finally {
      attempt?.settled.resolve()
    }
  })
  return calls
}

async function archiveRecoveryRow(page, mock, row) {
  const reason = 'Fixture archive'
  const endpoint = path + '/' + row._id
  mock.nextLink('DELETE', endpoint, mockSuccess({ ...row, archived: true, archiveReason: reason }))
  row.archived = true
  row.archiveReason = reason
  await relationship(page, row.relation).getByRole('button', { name: /Archive link/ }).click()
  const form = dialog(page)
  await form.getByLabel('Archive reason').fill(reason)
  await form.getByRole('button', { name: 'Archive relationship' }).click()
  await expect(form).toHaveCount(0)
}

function expectRecoveryWrites(mock, ...rows) {
  expect(mock.linkCalls.filter(({ method }) => method !== 'GET')).toEqual(
    rows.map((row) => ({ method: 'DELETE', path: path + '/' + row._id })),
  )
}

test('keeps page 1 controlled after archiving the only result on page 2', async ({ page, mock }) => {
  const rows = recoveryRows()
  const calls = await mockRecoveryPages(page, rows)
  await openLinks(page)
  const nav = page.getByRole('navigation', { name: 'Parent link pages' })
  await nav.getByRole('button', { name: 'Next page' }).click()
  await expect(nav).toContainText('26 items · Page 2 of 2')
  await expect(nav.getByRole('button', { name: 'Previous page' })).toBeEnabled()
  await expect(nav.getByRole('button', { name: 'Next page' })).toBeDisabled()
  await expect(relationship(page, rows[0].relation)).toHaveCount(0)

  await archiveRecoveryRow(page, mock, rows[25])
  await expect(nav).toContainText('25 items · Page 1 of 1')
  await expect(nav.getByRole('button', { name: 'Page 1', exact: true })).toHaveAttribute('aria-current', 'page')
  for (const name of ['First page', 'Previous page', 'Next page', 'Last page']) {
    await expect(nav.getByRole('button', { name, exact: true })).toBeDisabled()
  }
  await expect(relationship(page, rows[0].relation)).toBeVisible()
  await expect(relationship(page, rows[25].relation)).toHaveCount(0)
  expect(calls.map(({ page }) => page)).toEqual(['1', '2', '2', '1'])

  await archiveRecoveryRow(page, mock, rows[0])
  await expect(nav).toContainText('24 items · Page 1 of 1')
  await expect(relationship(page, rows[1].relation)).toBeVisible()
  await expect(relationship(page, rows[0].relation)).toHaveCount(0)
  expect(calls.map(({ page }) => page)).toEqual(['1', '2', '2', '1', '1'])
  expectRecoveryWrites(mock, rows[25], rows[0])
})

test('recovers from page 2 when archival leaves zero active matches', async ({ page, mock }) => {
  const rows = recoveryRows()
  const calls = await mockRecoveryPages(page, rows)
  await openLinks(page)
  const nav = page.getByRole('navigation', { name: 'Parent link pages' })
  await nav.getByRole('button', { name: 'Next page' }).click()
  await expect(relationship(page, rows[25].relation)).toBeVisible()
  for (const row of rows.slice(0, 25)) row.archived = true
  await archiveRecoveryRow(page, mock, rows[25])
  await expect(page.getByRole('heading', { name: 'No active parent links' })).toBeVisible()
  await expect(nav).toHaveText('0 items')
  await expect(nav.getByRole('button')).toHaveCount(0)
  await expect(relationship(page, rows[25].relation)).toHaveCount(0)
  expect(calls.map(({ page }) => page)).toEqual(['1', '2', '2', '1'])
  expectRecoveryWrites(mock, rows[25])
})

for (const holdPage of ['2', '1']) {
  test(`preserves newer filters when an obsolete page ${holdPage} recovery read settles`, async ({ page, mock }) => {
    const rows = recoveryRows()
    const started = Promise.withResolvers()
    const release = Promise.withResolvers()
    const settled = Promise.withResolvers()
    const calls = await mockRecoveryPages(page, rows, (query) =>
      rows[25].archived && !query.status && query.page === holdPage ? { started, release, settled } : undefined)
    const nav = page.getByRole('navigation', { name: 'Parent link pages' })
    try {
      await openLinks(page)
      await nav.getByRole('button', { name: 'Next page' }).click()
      await expect(relationship(page, rows[25].relation)).toBeVisible()
      await archiveRecoveryRow(page, mock, rows[25])
      await started.promise
      const cancellation = page.waitForEvent('requestfailed', {
        predicate: (request) => request.url() === `${apiBase}${path}/browse?page=${holdPage}`,
      })
      await page.getByLabel('Visibility').selectOption('archived')
      await expect(nav).toContainText('1 item · Page 1 of 1')
      await expect(relationship(page, rows[25].relation)).toContainText('Archived')
      await cancellation
      release.resolve()
      await settled.promise
      await expect(page.getByLabel('Visibility')).toHaveValue('archived')
      await expect(nav).toContainText('1 item · Page 1 of 1')
      await expect(relationship(page, rows[0].relation)).toHaveCount(0)
      await expect(nav.getByRole('button', { name: 'Next page' })).toBeDisabled()
      expect(calls).toEqual([
        { page: '1' }, { page: '2' }, { page: '2' },
        ...(holdPage === '1' ? [{ page: '1' }] : []),
        { page: '1', status: 'archived' },
      ])
      expectRecoveryWrites(mock, rows[25])
    } finally {
      release.resolve()
    }
  })
}

test('cancels a pending write on tab takeover without exposing its response', async ({ page, context, mock }) => {
  await openLinks(page)
  const pending = mock.nextLink('POST', path, mockFailure(409, 'CONFLICT'), { pause: true })
  const form = await createForm(page, id(6), id(5), 'Old tab')
  const failed = page.waitForEvent('requestfailed', {
    predicate: (request) => request.method() === 'POST' && request.url() === apiBase + path,
  })
  await form.getByRole('button', { name: 'Create link' }).click()
  await pending.started
  const second = await context.newPage()
  await second.goto('/login')
  await second.getByRole('button', { name: 'Use this tab' }).click()
  await failed
  await expect(form).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Use this tab' })).toBeVisible()
  await second.getByRole('link', { name: 'Parent links', exact: true }).click()
  await expect(relationship(second, 'Guardian')).toBeVisible()
  pending.release()
  await pending.settled
  await expect(second.getByRole('alert')).toHaveCount(0)
  await expect(relationship(second, 'Old tab')).toHaveCount(0)
  expect(count(mock, 'POST')).toBe(1)
})

test('keeps table scrolling and dialog focus usable on a phone', async ({ page, mock }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await openLinks(page)
  const table = page.getByRole('region', { name: 'Active parent links' })
  await expect(relationship(page, 'Guardian')).toBeVisible()
  const add = page.getByRole('button', { name: 'Add link' })
  await expect(add).toBeEnabled()
  await table.focus()
  await expect(table).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await add.focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page).getByRole('button', { name: 'Close dialog' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog(page).getByRole('combobox', { name: /^Parent/ })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(add).toBeFocused()
  expect(count(mock, 'GET')).toBe(1)
})
