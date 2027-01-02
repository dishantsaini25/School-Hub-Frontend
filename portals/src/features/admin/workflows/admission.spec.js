import { apiBase, logIn } from '../../../../e2e/helpers/portal.js'
import { expect, mockPassword, test } from '../../../../e2e/fixtures/mock-api.js'

const id = '1'.repeat(24)
const invoiceId = '2'.repeat(24)
const decisionNote = 'Synthetic decision note'
const reviewKey = 'schoolhub.admission-review.mock-admin'
const ok = (data) => ({ success: true, message: 'OK', data })

async function fixture(page, options = {}) {
  const state = {
    row: { _id: id, studentName: 'Synthetic applicant', guardianName: 'Synthetic guardian',
      classId: '3'.repeat(24), sessionId: '4'.repeat(24), status: 'submitted', archived: false },
    invoices: [], writes: [], reads: [], ...options,
  }
  await page.route((url) => url.href.startsWith(apiBase + '/admin/applications') ||
    url.href.startsWith(apiBase + '/admin/invoices') || url.href.startsWith(apiBase + '/admin/fee-structures'), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    expect(request.headers().authorization).toMatch(/^Bearer /)
    if (request.method() === 'GET') {
      state.reads.push(url.href)
      if (state.readError && url.searchParams.has('id')) {
        return route.fulfill({ status: 500, json: { success: false, code: 'INTERNAL', message: 'Unavailable' } })
      }
      if (url.pathname.endsWith('/fee-structures')) return route.fulfill({ json: {
        ...ok([]), pagination: { page: 1, limit: 25, total: 0, totalPages: 0 },
      } })
      const invoice = url.pathname.endsWith('/invoices')
      const stage = url.searchParams.get('stage')
      const rows = invoice ? state.invoices : stage && stage !== state.row.status ? [] :
        [{ ...state.row, ...(state.wrongIdentity && url.searchParams.has('id') && { _id: invoiceId }) }]
      const limit = Number(url.searchParams.get('limit') ?? 25)
      return route.fulfill({ json: { ...ok(rows), pagination: { page: 1, limit, total: rows.length,
        totalPages: rows.length ? 1 : 0 } } })
    }
    if (request.method() === 'PUT') {
      expect(url.pathname).toBe('/api/v1/admin/applications/' + id + '/guardian-association')
      const { mode, parentId, expectedVersion, ...details } = request.postDataJSON()
      state.writes.push({ mode, expectedVersion, ...(parentId && { parentId }), ...details })
      const now = new Date()
      const decision = { mode, version: expectedVersion + 1, ...(parentId && { parentId }),
        verifiedAt: now.toISOString(), validUntil: new Date(+now + 86_400_000).toISOString() }
      Object.assign(state.row, { guardianAssociationVersion: decision.version, guardianDecision: decision })
      return route.fulfill({ json: ok(decision) })
    }
    expect(request.method()).toBe('PATCH')
    expect(url.pathname).toBe('/api/v1/admin/applications/' + id + '/status')
    const body = request.postDataJSON()
    state.writes.push(body)
    await state.beforeDecision?.()
    if (state.missingFee) return route.fulfill({ status: 404, json: {
      success: false, code: 'NOT_FOUND', message: 'Record unavailable',
    } })
    Object.assign(state.row, body)
    if (body.status === 'approved') state.invoices.push({
      _id: invoiceId, applicationId: id, head: 'Admission', amountPaise: 500_000, paid: false, archived: false,
    })
    if (state.loseReply) return route.abort('failed')
    return route.fulfill({ json: ok(state.row) })
  })
  await page.goto('/login')
  await logIn(page, 'admin@school.test', mockPassword)
  await page.getByRole('link', { name: 'Fees and admissions' }).click()
  await page.getByRole('link', { name: 'Applications', exact: true }).click()
  return state
}

async function details(page) {
  await page.getByRole('button', { name: 'View details for Synthetic applicant' }).click()
  return page.getByRole('dialog', { name: 'Application details' })
}

async function confirm(dialog, label) {
  await dialog.getByRole('button', { name: label, exact: true }).click()
  await dialog.getByLabel('Decision note').fill(' ' + decisionNote + ' ')
  await dialog.getByRole('checkbox').check()
  return dialog.getByRole('button', { name: 'Submit decision' })
}

test('application approval validates notes, locks repeat clicks and presents the automatic unpaid invoice', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const release = Promise.withResolvers()
  const arrived = Promise.withResolvers()
  const state = await fixture(page, { beforeDecision() { arrived.resolve(); return release.promise } })
  try {
    const dialog = await details(page)
    await expect(dialog.getByText('Synthetic guardian')).toBeVisible()
    expect(state.reads.some((value) => value.includes('id=' + id) && value.includes('limit=1'))).toBe(true)
    await dialog.getByRole('button', { name: 'Approve', exact: true }).click()
    const submit = dialog.getByRole('button', { name: 'Submit decision' })
    await expect(submit).toBeDisabled()
    await dialog.getByRole('checkbox').check()
    await submit.click()
    await expect(dialog.getByRole('alert')).toContainText('decision note')
    await dialog.getByLabel('Decision note').fill(' ' + decisionNote + ' ')
    await expect(submit).toBeDisabled()
    await dialog.getByRole('checkbox').check()
    await submit.click()
    await arrived.promise
    expect(await page.evaluate((key) => JSON.parse(globalThis.sessionStorage.getItem(key)), reviewKey))
      .toEqual({ version: 1, id, status: 'approved' })
    await dialog.locator('form').evaluate((form) => form.requestSubmit())
    release.resolve()
    await expect(page.getByText(/Application approved/)).toBeVisible()
    expect(state.writes).toEqual([{ status: 'approved', note: decisionNote }])
    const reviewed = await details(page)
    await expect(reviewed.getByText(/Unpaid admission invoice.*₹5,000.00/)).toBeVisible()
    await expect(reviewed.getByRole('button', { name: 'Approve' })).toHaveCount(0)
  } finally { release.resolve() }
})

test('guardian verification uses the approved versioned requests for both modes', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await fixture(page, { row: {
    _id: id, studentName: 'Synthetic applicant', guardianName: 'Synthetic guardian', classId: '3'.repeat(24),
    sessionId: '4'.repeat(24), status: 'submitted', archived: false,
    guardianAssociationVersion: 0, guardianDecision: null, enrollmentProvisioning: 'invite',
  } })
  const dialog = await details(page)
  const controls = dialog.getByRole('region', { name: 'Guardian verification' })
  await controls.getByLabel('Guardian mode').selectOption('existing')
  await controls.getByLabel('Verified Parent ID').fill('9'.repeat(24))
  await controls.getByLabel('Verification method').selectOption('school-record')
  await controls.getByLabel('School evidence reference').fill('SCH-CASE-17')
  await controls.getByRole('button', { name: 'Save guardian verification' }).click()
  await expect(controls.getByText(/Recorded guardian: existing/)).toBeVisible()
  await controls.getByLabel('Guardian mode').selectOption('new')
  await controls.getByLabel('New guardian authorization reason').fill('Staff reviewed the corrected guardian decision')
  await controls.getByRole('button', { name: 'Save guardian verification' }).click()
  await expect(controls.getByText(/Recorded guardian: new/)).toBeVisible()
  expect(state.writes).toEqual([
    { mode: 'existing', expectedVersion: 0, parentId: '9'.repeat(24), verification: {
      method: 'school-record', evidenceRef: 'SCH-CASE-17',
    } },
    { mode: 'new', expectedVersion: 1, reason: 'Staff reviewed the corrected guardian decision' },
  ])
})

test('returning-family verification and enrollment respect provisioning availability', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const now = new Date()
  const state = await fixture(page, {
    row: {
      _id: id, studentName: 'Synthetic applicant', guardianName: 'Synthetic guardian', classId: '3'.repeat(24),
      sessionId: '4'.repeat(24), status: 'approved', archived: false, guardianAssociationVersion: 1,
      guardianDecision: { mode: 'existing', version: 1, parentId: '9'.repeat(24),
        verifiedAt: now.toISOString(), validUntil: new Date(+now + 86_400_000).toISOString() },
      enrollmentProvisioning: 'legacy',
    },
    invoices: [{ _id: invoiceId, applicationId: id, head: 'Admission', amountPaise: 500_000, paid: true, archived: false }],
  })
  for (const [mode, eligible] of [['legacy', false], ['unavailable', false], ['invite', true]]) {
    state.row.enrollmentProvisioning = mode
    const dialog = await details(page)
    const controls = dialog.getByRole('region', { name: 'Guardian verification' })
    const options = controls.getByLabel('Guardian mode')
    await expect(controls.getByText(/Recorded guardian: existing/)).toBeVisible()
    await expect(dialog.getByText(/Confirmed paid admission invoice/)).toBeVisible()
    await expect(options.locator('option[value="existing"]')).toHaveJSProperty('disabled', !eligible)
    await expect(options.locator('option[value="new"]')).toHaveJSProperty('disabled', mode === 'unavailable')
    await expect(dialog.getByRole('button', { name: 'Enroll applicant' })).toHaveCount(eligible ? 1 : 0)
    if (!eligible) await expect(controls.getByText(/provisioning.*unavailable/i)).toBeVisible()
    await dialog.getByRole('button', { name: 'Close dialog' }).click()
  }
  expect(state.writes).toEqual([])
})

test('missing Admission fee leaves review available and rejection creates no invoice', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await fixture(page, { missingFee: true })
  const dialog = await details(page)
  await (await confirm(dialog, 'Approve')).click()
  await expect(dialog.getByRole('alert')).toContainText('required Admission fee is unavailable')
  expect(state.row.status).toBe('submitted')
  state.missingFee = false
  await dialog.getByRole('button', { name: 'Cancel decision' }).click()
  await (await confirm(dialog, 'Reject')).click()
  await expect(page.getByText('Application rejected.', { exact: true })).toBeVisible()
  expect(state.writes.at(-1)).toEqual({ status: 'rejected', note: decisionNote })
  expect(state.invoices).toHaveLength(0)
})

test('mismatched details fail closed and archived applications cannot be reviewed', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await fixture(page, { wrongIdentity: true })
  const dialog = await details(page)
  await expect(dialog.getByRole('heading', { name: 'Application details unavailable' })).toBeVisible()
  await expect(dialog.getByText('Synthetic guardian')).toHaveCount(0)
  state.wrongIdentity = false
  state.row.archived = true
  await dialog.getByRole('button', { name: 'Try again' }).click()
  const information = dialog.getByRole('region', { name: 'Applicant information' })
  await expect(information.getByText('submitted', { exact: true })).toBeVisible()
  await expect(information.getByText('Archived', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Approve' })).toHaveCount(0)
  expect(state.writes).toHaveLength(0)
})

test('lost decision reloads into read-only reconciliation and requires explicit local resolution', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await fixture(page, { loseReply: true })
  await (await confirm(await details(page), 'Approve')).click()
  const review = page.getByRole('region', { name: 'Unresolved admission decision' })
  await expect(review).toBeVisible()
  await page.reload()
  const check = review.getByRole('button', { name: 'Check decision records' })
  await check.click()
  await expect(review).toContainText('Matching backend state')
  state.row.status = 'rejected'
  await check.click()
  await expect(review).toContainText('Conflicting evidence')
  state.readError = true
  await check.click()
  await expect(review).toContainText('evidence is unavailable')
  const resolve = review.getByRole('button', { name: 'Resolve local review' })
  await expect(resolve).toBeDisabled()
  await review.getByLabel('Review reason').fill('Reviewed available evidence')
  await expect(resolve).toBeDisabled()
  await review.getByRole('checkbox').check()
  await resolve.click()
  await expect(review).toHaveCount(0)
  expect(state.writes).toHaveLength(1)
})

test('stored decision evidence is isolated by signed-in account', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  await fixture(page)
  await page.evaluate(({ applicationId }) => globalThis.sessionStorage.setItem('schoolhub.admission-review.another-admin',
    JSON.stringify({ version: 1, id: applicationId, status: 'approved' })), { applicationId: id })
  await page.reload()
  await expect(page.getByRole('region', { name: 'Unresolved admission decision' })).toHaveCount(0)
  await expect((await details(page)).getByRole('button', { name: 'Approve' })).toBeVisible()
})
