import { signOut, apiBase, logIn, portalOrigin } from '../../../../e2e/helpers/portal.js'
import { adminDashboard, expect, mockPassword, test } from '../../../../e2e/fixtures/mock-api.js'

const id = (value) => value.toString(16).padStart(24, '0')
const sessionId = id(1)
const classId = id(2)
const studentId = id(3)
const sectionId = id(4)
const feeId = id(5)
const archivedId = id(6)
const dueDate = '2024-02-29'
const fee = { _id: feeId, sessionId, classId, head: 'Tuition', amountPaise: 350_000, archived: false }
const invoice = { studentId, head: fee.head, amountPaise: fee.amountPaise, dueDate, paid: false, archived: false }
const timestamp = '2025-01-01T00:00:00.000Z'
const success = (data, extra = {}) => ({ success: true, message: 'OK', data, ...extra })

function paginated(rows, params) {
  const page = Number(params.get('page') ?? 1)
  const limit = Number(params.get('limit') ?? 25)
  const total = rows.length
  return success(rows.slice((page - 1) * limit, page * limit),
    { pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } })
}

async function setup(page, options = {}) {
  const state = {
    calls: [], sections: { _id: sectionId, sessionId, classId, name: 'Section A', capacity: 30, classTeacherId: id(7), archived: false },
    enrollments: [{ _id: id(8), studentId, sectionId, sessionId, rollNo: 'R-8', archived: false }],
    sessions: [{ _id: sessionId, name: '2024 Session', startDate: '2024-01-01', endDate: '2024-12-31', isCurrent: false, archived: false }],
    classes: [{ _id: classId, name: 'Class A', archived: false }],
    students: [{ _id: studentId, name: 'Synthetic Student', email: 'student@school.test', role: 'student',
      archived: false, createdAt: timestamp, updatedAt: timestamp }],
    'fee-structures': [{ ...fee }, { ...fee, _id: archivedId, head: 'Old fee', archived: true, archiveReason: 'Old schedule' }],
    invoices: [], issuance: new Map(), ...options,
  }
  await page.route((url) => url.href.startsWith(apiBase + '/admin/'), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const [, resource, recordId] = url.pathname.slice('/api/v1/'.length).split('/')
    if (!Object.hasOwn(state, resource) || resource === 'calls') return route.fallback()
    const method = request.method()
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: {
      'Access-Control-Allow-Origin': portalOrigin,
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Portal, Idempotency-Key',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    } })
    expect(request.headers().authorization).toMatch(/^Bearer /)
    const respond = (data, status = 200) => route.fulfill({ status, json: data })
    const reject = ({ status, code, fieldErrors = {} }) => respond({ success: false, message: code, code, fieldErrors }, status)
    const body = method === 'GET' ? undefined : request.postDataJSON()
    const issuanceKey = request.headers()['idempotency-key']
    state.calls.push({ resource, recordId, method, body, issuanceKey, query: Object.fromEntries(url.searchParams) })
    if (method === 'GET') {
      if (resource === 'sections') return respond(success(state.sections))
      if (resource === 'fee-structures' && recordId) {
        const current = state[resource].find((row) => row._id === recordId && !row.archived)
        return current ? respond(success(current)) : reject({ status: 404, code: 'NOT_FOUND' })
      }
      if (resource === 'invoices' && state.invoiceReadError) return reject(state.invoiceReadError)
      if (resource === 'invoices' && recordId === 'issuance') {
        expect(issuanceKey).toMatch(/^[a-f0-9]{64}$/)
        expect(url.search).toBe('')
        const invoiceId = state.issuance.get(issuanceKey)
        const row = state.invoices.find((entry) => entry._id === invoiceId)
        return row ? respond(success(row)) : reject({ status: 404, code: 'NOT_FOUND' })
      }
      const { searchParams: params } = url
      await state.beforeRead?.(resource, params)
      const status = params.get('status') ?? (resource === 'invoices' ? 'all' : 'active')
      const q = params.get('q')?.toLowerCase()
      const rows = state[resource].filter((row) =>
        (status === 'all' || row.archived === (status === 'archived')) &&
        (!params.get('id') || row._id === params.get('id')) &&
        ['studentId', 'sessionId', 'classId'].every((field) => !params.get(field) || row[field] === params.get(field)) &&
        (!params.get('stage') || row.status === params.get('stage')) &&
        (!params.get('paid') || row.paid === (params.get('paid') === 'true')) &&
        (!params.get('dueFrom') || row.dueDate >= params.get('dueFrom')) &&
        (!params.get('dueTo') || row.dueDate <= params.get('dueTo')) &&
        (!q || (resource === 'students'
          ? row.name.toLowerCase().startsWith(q) || row.email === q || row.code === params.get('q')
          : row.head?.toLowerCase().startsWith(q))))
      if (request.failure()) return
      return respond(paginated(rows, params))
    }
    if (state.mutationError) return reject(state.mutationError)
    if (resource === 'invoices') {
      expect(issuanceKey).toMatch(/^[a-f0-9]{64}$/)
      await state.beforeInvoice?.()
      const selected = state['fee-structures'].find((row) => row._id === body.feeId)
      state.invoices.push({ ...invoice, _id: id(1000 + state.invoices.length), studentId: body.studentId,
        dueDate: body.dueDate, head: selected.head, amountPaise: state.authoritativeAmount ?? selected.amountPaise })
      state.issuance.set(issuanceKey, state.invoices.at(-1)._id)
      return state.loseInvoiceReply ? route.abort('failed') : respond(success(state.invoices.at(-1)), 201)
    }
    await state.beforeFee?.()
    if (method === 'POST') {
      state[resource].push({ ...body, _id: id(20), archived: false })
      if (state.loseFeeReply) return route.abort('failed')
      return respond(success(state[resource].at(-1)), 201)
    }
    const row = state[resource].find((entry) => entry._id === recordId)
    if (method === 'DELETE') Object.assign(row, { archived: true, archiveReason: body.reason })
    else Object.assign(row, body)
    return state.loseFeeReply ? route.abort('failed') : respond(success(row))
  })
  await page.goto('/login')
  await logIn(page, 'admin@school.test', mockPassword)
  await page.getByRole('link', { name: 'Fees and admissions' }).click()
  return state
}

async function choose(dialog, label, option) {
  await dialog.getByRole('combobox', { name: label, exact: true }).click()
  await dialog.getByRole('option', { name: option }).click()
}

async function openInvoice(page) {
  await page.getByRole('link', { name: 'Invoices', exact: true }).click()
  await page.getByRole('button', { name: 'Issue invoice', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Issue invoice' })
  await choose(dialog, 'Student', 'Synthetic Student (student@school.test)')
  await choose(dialog, 'Fee structure', 'Tuition · ₹3,500.00')
  await dialog.getByLabel('Due date', { exact: false }).fill(dueDate)
  return dialog
}

test('invoice lookup cancels obsolete reads and keeps selected labels and pricing across option pages', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const release = Promise.withResolvers()
  const started = Promise.withResolvers()
  const state = await setup(page, {
    'fee-structures': [fee, ...Array.from({ length: 25 }, (_, index) => ({
      ...fee, _id: id(100 + index), head: 'Supplement ' + index,
    }))],
    students: [
      { _id: id(40), name: 'Obsolete student', email: 'obsolete@school.test', role: 'student', archived: false,
        createdAt: timestamp, updatedAt: timestamp },
      { _id: studentId, name: 'Synthetic Student', email: 'student@school.test', role: 'student', archived: false,
        createdAt: timestamp, updatedAt: timestamp },
    ],
    beforeRead(resource, params) {
      if (resource !== 'students' || params.get('q') !== 'Obsolete') return
      started.resolve()
      return release.promise
    },
  })
  try {
    await page.getByRole('link', { name: 'Invoices', exact: true }).click()
    await page.getByRole('button', { name: 'Issue invoice', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Issue invoice' })
    const student = dialog.getByRole('combobox', { name: 'Student', exact: true })
    await student.fill('Obsolete')
    await started.promise
    const aborted = page.waitForEvent('requestfailed', { predicate: (request) =>
      request.method() === 'GET' && new URL(request.url()).searchParams.get('q') === 'Obsolete' })
    await student.fill('Synthetic')
    expect((await aborted).failure()?.errorText).toBe('net::ERR_ABORTED')
    await expect(dialog.getByRole('option', { name: /Synthetic Student/ })).toBeVisible()
    await student.press('ArrowDown')
    await student.press('Enter')
    release.resolve()
    await student.fill('Missing')
    await expect(dialog.getByText('No matching options')).toBeVisible()
    await expect(dialog.getByText(/Selected: Synthetic Student/)).toBeVisible()
    await expect(dialog.getByRole('option', { name: /Obsolete student/ })).toHaveCount(0)
    await student.press('Escape')
    await choose(dialog, 'Fee structure', 'Tuition')
    const pager = dialog.getByRole('navigation', { name: 'Fee structure option pages' })
    await pager.getByRole('button', { name: 'Next page' }).click()
    await expect(pager).toContainText('Page 2 of 2')
    await expect(dialog.getByText(/Selected: Tuition/)).toBeVisible()
    await dialog.getByLabel('Due date').fill(dueDate)
    const preview = dialog.getByRole('region', { name: 'Invoice preview' })
    for (const detail of ['Synthetic Student', 'Tuition', '₹3,500.00', dueDate]) {
      await expect(preview.getByText(detail, { exact: true })).toBeVisible()
    }
    expect(state.calls.filter(({ method }) => method !== 'GET')).toHaveLength(0)
  } finally { release.resolve() }
})

for (const width of [320, 375, 768, 1440]) {
  test(`finance filters, tables, search and archive dialogs are usable at ${width}px`, async ({ page, mock }) => {
    expect(mock).toBeDefined()
    const state = await setup(page)
    await page.setViewportSize({ width, height: 500 })
    const table = page.getByRole('region', { name: 'Fee structures', exact: true })
    const row = table.getByRole('row', { name: /Tuition/ })
    await expect(row).toContainText('2024 Session')
    await expect(row).toContainText('Class A')
    const filtered = page.waitForResponse((response) => {
      const url = new URL(response.url())
      return url.pathname.endsWith('/admin/fee-structures') && url.searchParams.get('q') === 'Tuition'
    })
    await page.getByLabel('Search fee head').fill('Tuition')
    await filtered
    await expect(row).toBeVisible()
    await table.focus()
    await expect(table).toBeFocused()
    if (width < 768) {
      await page.keyboard.press('ArrowRight')
      await expect.poll(() => table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
    }
    const archive = row.getByRole('button', { name: 'Archive fee structure for Tuition', exact: true })
    await archive.click()
    const dialog = page.getByRole('dialog', { name: 'Archive fee structure' })
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
    await dialog.getByRole('button', { name: 'Archive fee structure', exact: true }).click()
    await expect(dialog.getByText('Enter an archive reason of 1–180 characters.', { exact: true })).toBeVisible()
    await expect(dialog.getByLabel('Archive reason')).toHaveAccessibleDescription(/Enter an archive reason of 1–180 characters/)
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(archive).toBeFocused()
    await expect(page.getByLabel('Search fee head')).toHaveValue('Tuition')
    const issue = await openInvoice(page)
    await expect(issue.getByRole('region', { name: 'Invoice preview' })).toContainText('₹3,500.00')
    const submit = issue.getByRole('button', { name: 'Issue invoice' })
    await submit.scrollIntoViewIfNeeded()
    await expect(submit).toBeInViewport()
    expect(await issue.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
    expect(state.calls.filter(({ method }) => method !== 'GET')).toHaveLength(0)
  })
}

test('application details preserve the server-side stage filter and current page', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await setup(page, { applications: Array.from({ length: 27 }, (_, index) => ({
    _id: id(300 + index), studentName: 'Applicant ' + (index + 1), guardianName: 'Synthetic guardian',
    sessionId, classId, status: index === 0 ? 'rejected' : 'submitted', archived: false,
  })) })
  await page.getByRole('link', { name: 'Applications', exact: true }).click()
  const stage = page.getByLabel('Application stage')
  await stage.selectOption('submitted')
  const pager = page.getByRole('navigation', { name: 'Pagination' })
  await expect(pager).toContainText('26 items')
  await pager.getByRole('button', { name: 'Next page' }).click()
  await expect(pager).toContainText('Page 2 of 2')
  const action = page.getByRole('button', { name: 'View details for Applicant 27' })
  await action.click()
  const dialog = page.getByRole('dialog', { name: 'Application details' })
  await expect(dialog.getByRole('region', { name: 'Applicant information' })).toContainText('Applicant 27')
  await expect(dialog.getByRole('region', { name: 'Admission invoice' })).toContainText('Admission invoice unavailable')
  await dialog.getByRole('button', { name: 'Close dialog' }).click()
  await expect(action).toBeFocused()
  await expect(pager).toContainText('Page 2 of 2')
  await expect(stage).toHaveValue('submitted')
  expect(state.calls.some(({ resource, query }) =>
    resource === 'applications' && query.stage === 'submitted' && query.page === '2')).toBe(true)
  expect(state.calls.filter(({ method }) => method !== 'GET')).toHaveLength(0)
})

test('creates, edits and archives fees while retaining filters and excluding archived actions', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await setup(page)
  await page.getByLabel('Search fee head').fill('Lunch')
  await page.getByRole('button', { name: 'Create fee structure', exact: true }).click()
  const create = page.getByRole('dialog', { name: 'Create fee structure' })
  await choose(create, 'Academic session', '2024 Session')
  await choose(create, 'Class', 'Class A')
  await create.getByLabel('Fee head').fill(' Lunch ')
  await create.getByLabel('Amount (INR)').fill('20.001')
  await create.getByRole('button', { name: 'Create fee structure', exact: true }).click()
  await expect(create.getByText('Enter ₹0.01 to ₹10,00,000 with up to two decimal places.', { exact: true })).toBeVisible()
  expect(state.calls.some(({ method }) => method === 'POST')).toBe(false)
  await create.getByLabel('Amount (INR)').fill('20.01')
  await create.getByRole('button', { name: 'Create fee structure', exact: true }).click()
  await expect(page.getByText('Fee structure created.')).toBeVisible()
  await expect(page.getByLabel('Search fee head')).toHaveValue('Lunch')
  const row = page.getByRole('row', { name: /Lunch/ })
  await expect(row).toContainText('₹20.01')
  expect(state.calls.find((call) => call.method === 'POST')?.body).toEqual({
    sessionId, classId, head: 'Lunch', amountPaise: 2001,
  })

  await row.getByRole('button', { name: 'Edit fee structure' }).click()
  const edit = page.getByRole('dialog', { name: 'Edit fee structure' })
  await edit.getByRole('button', { name: 'Save fee changes' }).click()
  await expect(edit.getByText('Change at least one field before saving.')).toBeVisible()
  await edit.getByLabel('Amount (INR)').fill('30.02')
  await edit.getByRole('button', { name: 'Save fee changes' }).click()
  await expect(row).toContainText('₹30.02')
  expect(state.calls.find((call) => call.method === 'PATCH')?.body).toEqual({ amountPaise: 3002 })

  await row.getByRole('button', { name: 'Archive fee structure' }).click()
  const archive = page.getByRole('dialog', { name: 'Archive fee structure' })
  for (const detail of ['Lunch', '2024 Session', 'Class A', '₹30.02', 'Previously issued invoices retain their existing financial values.']) {
    await expect(archive.getByText(detail, { exact: true })).toBeVisible()
  }
  await archive.getByRole('button', { name: 'Archive fee structure' }).click()
  await expect(archive.getByText('Enter an archive reason of 1–180 characters.')).toBeVisible()
  await archive.getByLabel('Archive reason').fill(' Replaced ')
  await archive.getByRole('button', { name: 'Archive fee structure' }).click()
  await expect(row).toHaveCount(0)
  expect(state.calls.find((call) => call.method === 'DELETE')?.body).toEqual({ reason: 'Replaced' })
  await page.getByRole('combobox', { name: 'Visibility' }).selectOption('archived')
  await expect(row).toBeVisible()
  await expect(row.getByRole('button')).toHaveCount(0)
})

test('invoice eligibility blocks missing enrollment and class mismatch', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await setup(page, { enrollments: [] })
  const dialog = await openInvoice(page)
  await expect(dialog.getByText('The student needs an active enrollment in the fee’s session and class.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Issue invoice' }).click()
  expect(state.calls.some((call) => call.method === 'POST')).toBe(false)
  await dialog.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByRole('link', { name: 'Fee structures', exact: true }).click()
  state.enrollments = [{ _id: id(8), studentId, sectionId, sessionId, archived: false }]
  state.sections.classId = id(9)
  const second = await openInvoice(page)
  await expect(second.getByText('The student needs an active enrollment in the fee’s session and class.')).toBeVisible()
  expect(state.calls.some((call) => call.method === 'POST')).toBe(false)
})

test('invoice uses the server price and dispatches once under repeated submission', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const release = Promise.withResolvers()
  const started = Promise.withResolvers()
  const state = await setup(page, { authoritativeAmount: 360_025, beforeInvoice: () => {
    started.resolve()
    return release.promise
  } })
  try {
    const dialog = await openInvoice(page)
    await expect(dialog.getByText('₹3,500.00', { exact: true })).toBeVisible()
    const button = dialog.getByRole('button', { name: 'Issue invoice' })
    await expect(button).toBeEnabled()
    await button.click()
    await started.promise
    await dialog.locator('form').evaluate((form) => form.requestSubmit())
    release.resolve()
    await expect(page.getByText('Invoice issued for ₹3,600.25.')).toBeVisible()
    await expect(page.getByRole('row', { name: /Tuition/ })).toContainText('₹3,600.25')
    expect(state.calls.filter((call) => call.method === 'POST').map(({ body }) => body)).toEqual([
      { studentId, feeId, dueDate },
    ])
  } finally { release.resolve() }
})

test('lost invoice reply survives navigation and reload with keyed read-only reconciliation', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const invoices = Array.from({ length: 101 }, (_, index) => ({ ...invoice, _id: id(100 + index), amountPaise: 100 }))
  const state = await setup(page, { invoices, loseInvoiceReply: true })
  const dialog = await openInvoice(page)
  await dialog.getByRole('button', { name: 'Issue invoice' }).click()
  const issue = page.getByRole('button', { name: 'Issue invoice', exact: true })
  const check = page.getByRole('button', { name: 'Check invoice records' })
  await expect(check).toBeVisible()
  await expect(issue).toBeDisabled()

  await page.getByRole('link', { name: 'Fee structures', exact: true }).click()
  await page.getByRole('link', { name: 'Invoices', exact: true }).click()
  const committed = state.invoices.pop()
  await check.click()
  await expect(page.getByText(/No committed invoice was found for this key/)).toBeVisible()
  await expect(issue).toBeDisabled()
  state.invoices.push(committed)
  await check.click()
  await expect(page.getByText(/server confirmed this invoice issuance/)).toBeVisible()
  state.invoiceReadError = { status: 500, code: 'INTERNAL' }
  await check.click()
  await expect(page.getByText(/history check failed/)).toBeVisible()
  delete state.invoiceReadError
  state.invoices.push({ ...invoice, _id: id(1005) })
  await check.click()
  await expect(page.getByText(/server confirmed this invoice issuance/)).toBeVisible()
  await expect(page.getByText(id(1005), { exact: true })).toHaveCount(0)
  await expect(issue).toBeDisabled()
  expect(state.calls.some(({ resource, query }) => resource === 'invoices' && query.page === '2' && query.dueFrom === dueDate)).toBe(true)

  await page.reload()
  await check.click()
  await expect(page.getByText(/server confirmed this invoice issuance/)).toBeVisible()
  const post = state.calls.find(({ method }) => method === 'POST')
  expect(state.calls.filter(({ recordId }) => recordId === 'issuance')
    .every(({ method, issuanceKey }) => method === 'GET' && issuanceKey === post.issuanceKey)).toBe(true)
  await expect(issue).toBeDisabled()
  const resolve = page.getByRole('button', { name: 'Resolve local review' })
  await expect(resolve).toBeDisabled()
  await page.getByLabel('Review reason').fill('Reviewed before reissuing')
  await page.getByRole('checkbox', { name: /reviewed the available evidence/ }).check()
  await resolve.click()
  await expect(page.getByText(/Local review resolved/)).toBeVisible()
  await expect(issue).toBeEnabled()
  expect(state.calls.filter(({ method }) => method === 'POST')).toHaveLength(1)
})

test('definitive 400, 404 and 409 fee failures allow a deliberate correction without auto-retry', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await setup(page)
  await page.getByRole('button', { name: 'Create fee structure', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Create fee structure' })
  await choose(dialog, 'Academic session', '2024 Session')
  await choose(dialog, 'Class', 'Class A')
  await dialog.getByLabel('Fee head').fill('New fee')
  await dialog.getByLabel('Amount (INR)').fill('10')
  const button = dialog.getByRole('button', { name: 'Create fee structure' })
  for (const [status, code, message] of [
    [400, 'INVALID', 'Check the submitted values.'],
    [404, 'NOT_FOUND', 'The requested item was not found.'],
    [409, 'CONFLICT', 'This request conflicts with the current state.'],
  ]) {
    state.mutationError = { status, code }
    await button.click()
    await expect(dialog.getByRole('alert')).toHaveText(message)
    await expect(button).toBeEnabled()
  }
  expect(state.calls.filter(({ method }) => method === 'POST')).toHaveLength(3)
})

test('Applications keeps its list and filters without exposing finance actions', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const application = { _id: id(99), studentName: 'Synthetic applicant', sessionId, classId,
    status: 'submitted', archived: false }
  const state = await setup(page, { applications: [application] })
  await page.getByRole('link', { name: 'Applications', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/workflows\/applications$/)
  await expect(page.getByRole('table', { name: 'Applications' })).toContainText('Synthetic applicant')
  await expect(page.getByRole('button', { name: 'Create fee structure' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Issue invoice' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Archive fee structure' })).toHaveCount(0)
  await page.getByRole('combobox', { name: 'Application stage' }).selectOption('approved')
  await expect(page.getByRole('row', { name: /Synthetic applicant/ })).toHaveCount(0)
  await page.getByRole('combobox', { name: 'Application stage' }).selectOption('submitted')
  await expect(page.getByRole('table', { name: 'Applications' })).toContainText('Synthetic applicant')
  const reads = state.calls.filter(({ resource }) => resource === 'applications')
  expect(reads.every(({ method }) => method === 'GET')).toBe(true)
  expect(reads.some(({ query }) => query.stage === 'approved')).toBe(true)
  expect(reads.some(({ query }) => query.stage === 'submitted')).toBe(true)
})

test('an unresolved invoice review is isolated per admin account in the same tab', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await setup(page, { loseInvoiceReply: true })
  const email = 'finance-reviewer@school.test'
  const password = 'synthetic-admin-review'
  const otherAdmin = { _id: id(2000), name: 'Second synthetic admin', role: 'admin' }
  const bearer = 'synthetic-second-admin-bearer'
  let otherSignedIn = false
  const authPaths = ['/auth/login', '/auth/me', '/auth/logout', '/admin/dashboard']
  await page.route((url) => authPaths.some((path) => url.href === apiBase + path), async (route) => {
    const request = route.request()
    const endpoint = request.url().slice(apiBase.length)
    if (endpoint === '/auth/login' && request.method() === 'POST' && request.postDataJSON().email === email) {
      expect(request.postDataJSON().password).toBe(password)
      otherSignedIn = true
      return route.fulfill({ json: success({ user: otherAdmin, accessToken: bearer }) })
    }
    if (!otherSignedIn || endpoint === '/auth/login' || request.method() === 'OPTIONS') return route.fallback()
    expect(request.headers().authorization).toBe('Bearer ' + bearer)
    if (endpoint === '/auth/logout') {
      otherSignedIn = false
      return route.fulfill({ json: success(null) })
    }
    return route.fulfill({ json: success(endpoint === '/auth/me' ? otherAdmin : adminDashboard) })
  })
  const issue = page.getByRole('button', { name: 'Issue invoice', exact: true })
  const dialog = await openInvoice(page)
  await dialog.getByRole('button', { name: 'Issue invoice' }).click()
  await expect(page.getByRole('button', { name: 'Check invoice records' })).toBeVisible()
  await expect(issue).toBeDisabled()

  await signOut(page)
  await expect(page).toHaveURL(/\/login$/)
  await logIn(page, email, password)
  await page.getByRole('link', { name: 'Fees and admissions' }).click()
  await page.getByRole('link', { name: 'Invoices', exact: true }).click()
  await expect(issue).toBeEnabled()
  await expect(page.getByRole('region', { name: 'Unresolved finance submission' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Check invoice records' })).toHaveCount(0)

  await signOut(page)
  await expect(page).toHaveURL(/\/login$/)
  await logIn(page, 'admin@school.test', mockPassword)
  await page.getByRole('link', { name: 'Fees and admissions' }).click()
  await page.getByRole('link', { name: 'Invoices', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Check invoice records' })).toBeVisible()
  await expect(issue).toBeDisabled()
  expect(state.calls.filter(({ method }) => method === 'POST')).toHaveLength(1)
})

test('later-page duplicate evidence requires confirmation and is invalidated by input changes', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const invoices = Array.from({ length: 101 }, (_, index) => ({
    ...invoice, _id: id(100 + index), amountPaise: index === 100 ? fee.amountPaise : 100,
  }))
  const state = await setup(page, { invoices })
  const dialog = await openInvoice(page)
  const submit = dialog.getByRole('button', { name: 'Issue invoice' })
  const confirm = dialog.getByRole('checkbox', { name: /intend to issue/ })
  state.invoiceReadError = { status: 500, code: 'INTERNAL' }
  await submit.click()
  await expect(dialog.getByRole('alert')).toHaveText('The service could not complete the request.')
  delete state.invoiceReadError
  await submit.click()
  await expect(dialog.getByText(new RegExp(id(200)))).toBeVisible()
  await expect(submit).toBeDisabled()
  await confirm.check()
  await dialog.getByLabel('Due date').fill('2024-03-01')
  await expect(confirm).toHaveCount(0)
  await dialog.getByLabel('Due date').fill(dueDate)
  await submit.click()
  await expect(confirm).not.toBeChecked()
  expect(state.calls.filter(({ method }) => method === 'POST')).toHaveLength(0)
  await confirm.check()
  state.invoices.push({ ...invoice, _id: id(201) })
  await submit.click()
  await expect(dialog.getByText(new RegExp(id(201)))).toBeVisible()
  await expect(confirm).not.toBeChecked()
  expect(state.calls.filter(({ method }) => method === 'POST')).toHaveLength(0)
  await confirm.check()
  await submit.click()
  await expect(page.getByText('Invoice issued for ₹3,500.00.')).toBeVisible()
  expect(state.calls.filter(({ method }) => method === 'POST')).toHaveLength(1)
})

test('changed fee pricing invalidates repeat confirmation and checks duplicates at the current price', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await setup(page, { invoices: [{ ...invoice, _id: id(110) }] })
  const dialog = await openInvoice(page)
  const submit = dialog.getByRole('button', { name: 'Issue invoice' })
  const repeat = dialog.getByRole('checkbox', { name: /intend to issue/ })
  await submit.click()
  await repeat.check()
  state['fee-structures'][0].amountPaise = 425_025
  state.invoices.push({ ...invoice, _id: id(111), amountPaise: 425_025 })

  await submit.click()
  await expect(dialog.getByRole('alert')).toHaveText('The fee structure changed. Review the updated details before issuing.')
  await expect(dialog.getByRole('region', { name: 'Invoice preview' })).toContainText('₹4,250.25')
  await expect(repeat).toHaveCount(0)
  expect(state.calls.filter(({ method }) => method === 'POST')).toHaveLength(0)

  await submit.click()
  await expect(dialog.getByText(new RegExp(id(111)))).toBeVisible()
  await expect(repeat).not.toBeChecked()
  expect(state.calls.filter(({ method }) => method === 'POST')).toHaveLength(0)
  await repeat.check()
  await submit.click()
  await expect(page.getByText('Invoice issued for ₹4,250.25.')).toBeVisible()
  expect(state.calls.filter(({ method }) => method === 'POST').map(({ body }) => body))
    .toEqual([{ studentId, feeId, dueDate }])
})

for (const mode of ['create', 'edit', 'archive']) {
  test('uncertain fee ' + mode + ' restores after reload and requires reviewed resolution', async ({ page, mock }) => {
    expect(mock).toBeDefined()
    const state = await setup(page, { loseFeeReply: true })
    const label = { create: 'Create fee structure', edit: 'Edit fee structure', archive: 'Archive fee structure' }[mode]
    await page.getByRole('button', { name: mode === 'create' ? label : label + ' for Tuition', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: label })
    if (mode === 'create') {
      await choose(dialog, 'Academic session', '2024 Session')
      await choose(dialog, 'Class', 'Class A')
      await dialog.getByLabel('Fee head').fill('Recovery fee')
    }
    if (mode === 'archive') await dialog.getByLabel('Archive reason').fill('Replace fee')
    else await dialog.getByLabel('Amount (INR)').fill('20.01')
    await dialog.getByRole('button', { name: mode === 'edit' ? 'Save fee changes' : label }).click()
    await expect(page.getByRole('button', { name: 'Check fee records' })).toBeVisible()
    await page.reload()
    const review = page.getByRole('region', { name: 'Unresolved finance submission' })
    await expect(review).toContainText(label)
    await review.getByRole('button', { name: 'Check fee records' }).click()
    await expect(review).toContainText('The requested fee state is visible.')
    const resolve = review.getByRole('button', { name: 'Resolve local review' })
    await expect(resolve).toBeDisabled()
    await review.getByLabel('Review reason').fill('Compared fee records')
    await review.getByRole('checkbox').check()
    await resolve.click()
    await expect(page.getByText(/Local review resolved/)).toBeVisible()
    expect(state.calls.filter(({ method }) => method !== 'GET')).toHaveLength(1)
  })
}

test('malformed recovery is blocked until the administrator explicitly resolves the local review', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await setup(page)
  await page.evaluate(() => globalThis.sessionStorage.setItem('schoolhub.finance.invoice-review.mock-admin', 'invalid'))
  await page.getByRole('link', { name: 'Invoices', exact: true }).click()
  await page.reload()
  const review = page.getByRole('region', { name: 'Unresolved finance submission' })
  await expect(review).toContainText('Stored review evidence is unavailable or invalid.')
  await expect(page.getByRole('button', { name: 'Issue invoice' })).toBeDisabled()
  await expect(review.getByRole('button', { name: 'Check invoice records' })).toHaveCount(0)
  await review.getByRole('button', { name: 'Refresh records' }).click()
  await expect(review).toBeVisible()
  await review.getByLabel('Review reason').fill('Reviewed invoice list')
  await review.getByRole('checkbox').check()
  await review.getByRole('button', { name: 'Resolve local review' }).click()
  await expect(page.getByRole('button', { name: 'Issue invoice' })).toBeEnabled()
  expect(state.calls.every(({ method }) => method === 'GET')).toBe(true)
})

const invoiceReviewKey = 'schoolhub.finance.invoice-review.mock-admin'

test('reload during an in-flight invoice preserves minimal evidence written before dispatch', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const release = Promise.withResolvers()
  const started = Promise.withResolvers()
  const state = await setup(page, { loseInvoiceReply: true, beforeInvoice: () => {
    started.resolve()
    return release.promise
  } })
  try {
    const dialog = await openInvoice(page)
    await dialog.getByRole('button', { name: 'Issue invoice' }).click()
    await started.promise
    const record = await page.evaluate((key) => JSON.parse(globalThis.sessionStorage.getItem(key)), invoiceReviewKey)
    expect(record).toEqual({
      version: 2, mode: 'invoice', startedAt: expect.any(Number), knownIds: [],
      issuanceKey: expect.stringMatching(/^[a-f0-9]{64}$/),
      body: { studentId, feeId, dueDate }, fee: { head: fee.head, amountPaise: fee.amountPaise },
    })
    expect(state.invoices).toHaveLength(0)
    await page.reload()
    await expect(page.getByRole('region', { name: 'Unresolved finance submission' })).toContainText('outcome is uncertain')
    await expect(page.getByRole('button', { name: 'Issue invoice' })).toBeDisabled()
    expect(state.calls.filter(({ method }) => method === 'POST')).toHaveLength(1)
    release.resolve()
    await expect.poll(() => state.invoices.length).toBe(1)
    await page.getByRole('button', { name: 'Check invoice records' }).click()
    await expect(page.getByText(/server confirmed this invoice issuance/)).toBeVisible()
    expect(state.calls.filter(({ method }) => method === 'POST')).toHaveLength(1)
  } finally { release.resolve() }
})

test('storage write failure blocks invoice dispatch', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await setup(page)
  const dialog = await openInvoice(page)
  await page.evaluate((key) => {
    const set = globalThis.Storage.prototype.setItem
    globalThis.Storage.prototype.setItem = function (name, value) {
      if (this === globalThis.sessionStorage && name === key) throw new globalThis.DOMException('Test storage failure', 'QuotaExceededError')
      return set.call(this, name, value)
    }
  }, invoiceReviewKey)
  await dialog.getByRole('button', { name: 'Issue invoice' }).click()
  await expect(dialog.getByText(/cannot retain review evidence/)).toBeVisible()
  expect(state.calls.every(({ method }) => method === 'GET')).toBe(true)
  expect(await page.evaluate((key) => globalThis.sessionStorage.getItem(key), invoiceReviewKey)).toBeNull()
})

test('legacy invoice marker survives reload and failed removal until explicit review', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await setup(page)
  await page.evaluate((key) => globalThis.sessionStorage.setItem(key, '1'), invoiceReviewKey)
  await page.getByRole('link', { name: 'Invoices', exact: true }).click()
  await page.reload()
  const review = page.getByRole('region', { name: 'Unresolved finance submission' })
  const issue = page.getByRole('button', { name: 'Issue invoice' })
  const resolve = review.getByRole('button', { name: 'Resolve local review' })
  await expect(review).toContainText('An earlier invoice submission still needs review.')
  await expect(issue).toBeDisabled()
  await expect(review.getByRole('button', { name: 'Check invoice records' })).toHaveCount(0)
  await review.getByRole('button', { name: 'Refresh records' }).click()
  await expect(review).toBeVisible()
  const reason = review.getByLabel('Review reason')
  const acknowledgement = review.getByRole('checkbox')
  await acknowledgement.check()
  await reason.fill('   ')
  await expect(resolve).toBeDisabled()
  await acknowledgement.uncheck()
  await reason.fill('Reviewed existing invoice history')
  await expect(resolve).toBeDisabled()
  await acknowledgement.check()
  await page.evaluate((key) => {
    const remove = globalThis.Storage.prototype.removeItem
    globalThis.Storage.prototype.removeItem = function (name) {
      if (this === globalThis.sessionStorage && name === key) throw new globalThis.DOMException('Test storage failure', 'SecurityError')
      return remove.call(this, name)
    }
  }, invoiceReviewKey)
  await resolve.click()
  await expect(review.getByRole('alert')).toContainText('Review storage is unavailable')
  await expect(issue).toBeDisabled()
  expect(await page.evaluate((key) => globalThis.sessionStorage.getItem(key), invoiceReviewKey)).toBe('1')
  await page.reload()
  await expect(review).toContainText('An earlier invoice submission still needs review.')
  await reason.fill('Reviewed existing invoice history')
  await acknowledgement.check()
  await resolve.click()
  await expect(issue).toBeEnabled()
  expect(await page.evaluate((key) => globalThis.sessionStorage.getItem(key), invoiceReviewKey)).toBeNull()
  expect(state.calls.every(({ method }) => method === 'GET')).toBe(true)
})

test('fee archive persists only necessary evidence before dispatch', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const release = Promise.withResolvers()
  const arrived = Promise.withResolvers()
  const state = await setup(page, { beforeFee: () => {
    arrived.resolve()
    return release.promise
  } })
  try {
    await page.getByRole('row', { name: /Tuition/ }).getByRole('button', { name: 'Archive fee structure' }).click()
    const dialog = page.getByRole('dialog', { name: 'Archive fee structure' })
    await dialog.getByLabel('Archive reason').fill('Synthetic private review note')
    await dialog.getByRole('button', { name: 'Archive fee structure' }).click()
    await arrived.promise
    const record = await page.evaluate(() => JSON.parse(globalThis.sessionStorage.getItem('schoolhub.finance.fee-review.mock-admin')))
    expect(record).toEqual({
      version: 1, mode: 'archive', startedAt: expect.any(Number), knownIds: [],
      record: { _id: feeId, head: fee.head, amountPaise: fee.amountPaise, classId, sessionId },
    })
    expect(state['fee-structures'][0].archived).toBe(false)
    release.resolve()
    await expect(page.getByText('Fee structure archived.', { exact: true })).toBeVisible()
    expect(await page.evaluate(() => globalThis.sessionStorage.getItem('schoolhub.finance.fee-review.mock-admin'))).toBeNull()
  } finally { release.resolve() }
})
