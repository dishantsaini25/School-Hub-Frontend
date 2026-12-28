import { apiBase, logIn, portalOrigin } from '../../../../e2e/helpers/portal.js'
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
    invoices: [], ...options,
  }
  await page.route((url) => url.href.startsWith(apiBase + '/admin/'), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const [, resource, recordId] = url.pathname.slice('/api/v1/'.length).split('/')
    if (!Object.hasOwn(state, resource) || resource === 'calls') return route.fallback()
    const method = request.method()
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: {
      'Access-Control-Allow-Origin': portalOrigin,
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Portal',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    } })
    expect(request.headers().authorization).toMatch(/^Bearer /)
    const respond = (data, status = 200) => route.fulfill({ status, json: data })
    const reject = ({ status, code, fieldErrors = {} }) => respond({ success: false, message: code, code, fieldErrors }, status)
    const body = method === 'GET' ? undefined : request.postDataJSON()
    state.calls.push({ resource, recordId, method, body, query: Object.fromEntries(url.searchParams) })
    if (method === 'GET') {
      if (resource === 'sections') return respond(success(state.sections))
      if (resource === 'invoices' && state.invoiceReadError) return reject(state.invoiceReadError)
      const { searchParams: params } = url
      const status = params.get('status') ?? (resource === 'invoices' ? 'all' : 'active')
      const rows = state[resource].filter((row) =>
        (status === 'all' || row.archived === (status === 'archived')) &&
        (!params.get('id') || row._id === params.get('id')) &&
        ['studentId', 'sessionId', 'classId'].every((field) => !params.get(field) || row[field] === params.get(field)) &&
        (!params.get('stage') || row.status === params.get('stage')) &&
        (!params.get('paid') || row.paid === (params.get('paid') === 'true')) &&
        (!params.get('dueFrom') || row.dueDate >= params.get('dueFrom')) &&
        (!params.get('dueTo') || row.dueDate <= params.get('dueTo')) &&
        (!params.get('q') || row.head?.toLowerCase().startsWith(params.get('q').toLowerCase())))
      return respond(paginated(rows, params))
    }
    if (state.mutationError) return reject(state.mutationError)
    if (resource === 'invoices') {
      await state.beforeInvoice?.()
      state.invoices.push({ ...invoice, _id: id(1000 + state.invoices.length), dueDate: body.dueDate,
        amountPaise: state.authoritativeAmount ?? fee.amountPaise })
      return state.loseInvoiceReply ? route.abort('failed') : respond(success(state.invoices.at(-1)), 201)
    }
    if (method === 'POST') {
      state[resource].push({ ...body, _id: id(20), archived: false })
      return respond(success(state[resource].at(-1)), 201)
    }
    const row = state[resource].find((entry) => entry._id === recordId)
    if (method === 'DELETE') Object.assign(row, { archived: true, archiveReason: body.reason })
    else Object.assign(row, body)
    return respond(success(row))
  })
  await page.goto('/login')
  await logIn(page, 'admin@school.test', mockPassword)
  await page.getByRole('link', { name: 'Fees and admissions' }).click()
  return state
}

async function openInvoice(page) {
  await page.getByRole('link', { name: 'Invoices', exact: true }).click()
  await page.getByRole('button', { name: 'Issue invoice', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Issue invoice' })
  await dialog.getByLabel('Student', { exact: false }).selectOption(studentId)
  await dialog.getByLabel('Fee structure', { exact: false }).selectOption(feeId)
  await dialog.getByLabel('Due date', { exact: false }).fill(dueDate)
  return dialog
}

test('creates, edits and archives fees while retaining filters and excluding archived actions', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await setup(page)
  await page.getByLabel('Search fee head').fill('Lunch')
  await page.getByRole('button', { name: 'Create fee structure', exact: true }).click()
  const create = page.getByRole('dialog', { name: 'Create fee structure' })
  await create.getByLabel('Academic session').selectOption(sessionId)
  await create.getByLabel('Class').selectOption(classId)
  await create.getByLabel('Fee head').fill(' Lunch ')
  await create.getByLabel('Amount (INR)').fill('20.001')
  await create.getByRole('button', { name: 'Create fee structure', exact: true }).click()
  await expect(create.getByText(/up to two decimal places/)).toBeVisible()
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

test('lost invoice reply survives navigation and reload with a blocked, paginated reconciliation', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const invoices = Array.from({ length: 101 }, (_, index) => ({ ...invoice, _id: id(100 + index) }))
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
  await expect(page.getByText(/No new matching invoice was found/)).toBeVisible()
  await expect(issue).toBeDisabled()
  state.invoices.push(committed)
  await check.click()
  await expect(page.getByText(/One new matching invoice was found/)).toBeVisible()
  state.invoiceReadError = { status: 500, code: 'INTERNAL' }
  await check.click()
  await expect(page.getByText(/history check failed/)).toBeVisible()
  delete state.invoiceReadError
  state.invoices.push({ ...invoice, _id: id(1005) })
  await check.click()
  await expect(page.getByText(/Multiple new matching invoices/)).toBeVisible()
  await expect(issue).toBeDisabled()
  expect(state.calls.some(({ resource, query }) => resource === 'invoices' && query.page === '2' && query.dueFrom === dueDate)).toBe(true)

  await page.reload()
  await expect(page.getByText(/This tab retained the review marker only/)).toBeVisible()
  await expect(issue).toBeDisabled()
  expect(state.calls.filter(({ method }) => method === 'POST')).toHaveLength(1)
})

test('definitive 400, 404 and 409 fee failures allow a deliberate correction without auto-retry', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await setup(page)
  await page.getByRole('button', { name: 'Create fee structure', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Create fee structure' })
  await dialog.getByLabel('Academic session').selectOption(sessionId)
  await dialog.getByLabel('Class').selectOption(classId)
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
  await expect(page.getByRole('columnheader', { name: 'Actions' })).toHaveCount(0)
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

  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await logIn(page, email, password)
  await page.getByRole('link', { name: 'Fees and admissions' }).click()
  await page.getByRole('link', { name: 'Invoices', exact: true }).click()
  await expect(issue).toBeEnabled()
  await expect(page.getByRole('region', { name: 'Unresolved finance submission' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Check invoice records' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await logIn(page, 'admin@school.test', mockPassword)
  await page.getByRole('link', { name: 'Fees and admissions' }).click()
  await page.getByRole('link', { name: 'Invoices', exact: true }).click()
  await expect(page.getByText(/This tab retained the review marker only/)).toBeVisible()
  await expect(issue).toBeDisabled()
  expect(state.calls.filter(({ method }) => method === 'POST')).toHaveLength(1)
})
