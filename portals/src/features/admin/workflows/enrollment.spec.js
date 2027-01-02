import { apiBase, logIn } from '../../../../e2e/helpers/portal.js'
import { adminDashboard, expect, mockPassword, test } from '../../../../e2e/fixtures/mock-api.js'

const id = (n) => String(n).padStart(24, '0')
const applicant = { _id: id(1), studentName: 'Synthetic applicant', guardianName: 'Synthetic guardian',
  sessionId: id(2), classId: id(3), archived: false, status: 'approved' }
const section = { _id: id(4), sessionId: id(2), classId: id(3), classTeacherId: id(5), name: 'Section East', capacity: 20, archived: false }
const invoice = { _id: id(6), applicationId: id(1), head: 'Admission', amountPaise: 100000, archived: false, paid: true }
const placement = { _id: id(7), studentId: id(8), sessionId: id(2), sectionId: id(4), rollNo: 'R-1', archived: false }
const ok = (data) => ({ success: true, message: 'OK', data })
const password = 'synthetic-enrollment-only'
const key = 'schoolhub.enrollment-review.mock-admin'

async function setup(page, overrides = {}) {
  const state = { application: { ...applicant }, invoices: [invoice], section, writes: 0, enrollment: [], ...overrides }
  await page.route((url) => url.href.startsWith(apiBase + '/admin/') &&
    /^\/admin\/(applications|fee-structures|invoices|sessions|classes|sections|enrollments)(?:\/|$)/.test(url.pathname.slice(7)), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const [, , resource, record] = url.pathname.slice(7).split('/')
    expect(request.headers().authorization).toMatch(/^Bearer /)
    if (request.method() === 'POST') {
      expect(url.pathname).toBe('/api/v1/admin/applications/' + applicant._id + '/enroll')
      const body = request.postDataJSON()
      if (state.application.enrollmentProvisioning === 'invite') {
        expect(Object.keys(body).sort()).toEqual(['expectedAssociationVersion', 'guardianMode', 'rollNo', 'sectionId', 'studentEmail'])
        expect(body.guardianMode).toBe('existing')
        expect(body.expectedAssociationVersion).toBe(state.application.guardianAssociationVersion)
      } else {
        expect(Object.keys(body).sort()).toEqual(['parentPassword', 'rollNo', 'sectionId', 'studentEmail', 'studentPassword'])
      }
      expect(body.rollNo).toBe(placement.rollNo)
      expect(body.sectionId).toBe(section._id)
      state.writes += 1
      await state.beforeWrite?.()
      if (state.conflict) return route.fulfill({
        status: 409, json: { success: false, code: 'CONFLICT', message: state.conflict, fieldErrors: {} },
      })
      state.application = { ...state.application, status: 'enrolled', studentId: placement.studentId }
      state.enrollment = [placement]
      return state.lost ? route.abort('failed') : route.fulfill({ status: 201, json: ok(placement) })
    }
    if (resource === 'sections' && record) return route.fulfill({ json: ok(state.section) })
    if (resource === 'enrollments') expect(url.searchParams.get('studentId')).toBe(placement.studentId)
    const rows = {
      'fee-structures': [],
      applications: [state.application],
      invoices: state.invoices,
      sessions: [{ _id: id(2), name: 'Academic Year', startDate: '2026-04-01', endDate: '2027-03-31', isCurrent: true, archived: false }],
      classes: [{ _id: id(3), name: 'Grade Eight', archived: false }],
      sections: [section, { ...section, _id: id(11), name: 'Archived section', archived: true },
        { ...section, _id: id(12), name: 'Wrong class', classId: id(12) }],
      enrollments: state.enrollment,
    }[resource]
    if (resource === 'sections') {
      expect(url.searchParams.get('sessionId')).toBe(applicant.sessionId)
      expect(url.searchParams.get('classId')).toBe(applicant.classId)
      expect(url.searchParams.get('status')).toBe('active')
      await state.beforeSections?.()
    }
    const limit = Number(url.searchParams.get('limit') ?? 25)
    return route.fulfill({ json: { ...ok(rows), pagination: { page: 1, limit, total: rows.length,
      totalPages: rows.length ? 1 : 0 } } })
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

async function fill(dialog, legacy = true) {
  await dialog.getByRole('button', { name: 'Enroll applicant' }).click()
  await expect(dialog.getByText(/Academic Year · Class: Grade Eight/)).toBeVisible()
  await dialog.getByRole('combobox', { name: 'Enrollment section' }).click()
  await expect(dialog.getByRole('option')).toHaveCount(1)
  await dialog.getByRole('option', { name: 'Section East' }).click()
  await dialog.getByLabel('Roll number').fill(' R-1 ')
  await dialog.getByLabel('Student email').fill('student@school.test')
  if (legacy) {
    await dialog.getByLabel('Student initial password').fill(password)
    await dialog.getByLabel('Parent initial password').fill(password)
  }
  await dialog.getByRole('checkbox', { name: /confirm this applicant/ }).check()
}

test('existing guardian enrollment sends the verified version and never asks for account passwords', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const verifiedAt = new Date()
  const state = await setup(page, { application: {
    ...applicant, guardianAssociationVersion: 7, enrollmentProvisioning: 'invite',
    guardianDecision: { mode: 'existing', version: 7, parentId: id(90),
      verifiedAt: verifiedAt.toISOString(), validUntil: new Date(+verifiedAt + 86_400_000).toISOString() },
  } })
  const dialog = await details(page)
  await fill(dialog, false)
  await expect(dialog.getByText(/Their account remains unchanged/)).toBeVisible()
  await expect(dialog.getByLabel(/initial password/)).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Confirm enrollment' }).click()
  await expect(page.getByText('Applicant enrolled.', { exact: true })).toBeVisible()
  expect(state.writes).toBe(1)
})

test('enrollment fields and confirmation are reachable by keyboard at all four target widths', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await setup(page)
  for (const width of [320, 375, 768, 1440]) {
    await page.setViewportSize({ width, height: 500 })
    const dialog = await details(page)
    await dialog.getByRole('button', { name: 'Enroll applicant' }).click()
    const select = dialog.getByRole('combobox', { name: 'Enrollment section' })
    await select.focus()
    await select.press('ArrowDown')
    await expect(dialog.getByRole('option', { name: 'Section East' })).toBeVisible()
    await select.press('Enter')
    await expect(dialog.getByText('Selected: Section East', { exact: true })).toBeVisible()
    await expect(dialog.getByText(/server checks available seats/)).toBeVisible()
    await expect(dialog.getByRole('group', { name: 'Academic placement' }).getByLabel('Roll number')).toBeVisible()
    const accounts = dialog.getByRole('group', { name: 'New accounts' })
    await expect(accounts.getByLabel('Student email')).toBeVisible()
    for (const label of ['Student initial password', 'Parent initial password']) {
      await expect(accounts.getByLabel(label)).toHaveAttribute('type', 'password')
    }
    const confirmation = dialog.getByRole('checkbox', { name: /confirm this applicant/ })
    await confirmation.focus()
    await expect(confirmation).toBeFocused()
    await expect(confirmation).toBeInViewport()
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
    await dialog.getByRole('button', { name: 'Close dialog' }).click()
    await expect(page.getByRole('button', { name: 'View details for Synthetic applicant' })).toBeFocused()
  }
  expect(state.writes).toBe(0)
})

test('paid enrollment verifies placement, prevents duplicate submission and keeps credentials out of recovery', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const arrived = Promise.withResolvers()
  const release = Promise.withResolvers()
  const state = await setup(page, { beforeWrite() { arrived.resolve(); return release.promise } })
  try {
    const dialog = await details(page)
    await fill(dialog)
    await dialog.locator('form').evaluate((form) => { form.requestSubmit(); form.requestSubmit() })
    await arrived.promise
    expect(await page.evaluate((key) => JSON.parse(globalThis.sessionStorage.getItem(key)), key)).toEqual({
      version: 1, applicationId: applicant._id, sessionId: applicant.sessionId, classId: applicant.classId, sectionId: section._id,
    })
    release.resolve()
    await expect(dialog.getByRole('region', { name: 'Verified enrollment' })).toContainText('R-1')
    await expect(dialog.getByRole('button', { name: 'Enroll applicant' })).toHaveCount(0)
    await expect(dialog.getByLabel('Student initial password')).toHaveCount(0)
    expect(state.writes).toBe(1)
  } finally { release.resolve() }
})

for (const [label, overrides] of [
  ['unpaid', { invoices: [{ ...invoice, paid: false }] }],
  ['archived invoice', { invoices: [{ ...invoice, archived: true }] }],
  ['conflicting invoices', { invoices: [invoice, { ...invoice, _id: id(15) }] }],
  ['submitted', { application: { ...applicant, status: 'submitted' } }],
  ['rejected', { application: { ...applicant, status: 'rejected' } }],
  ['archived application', { application: { ...applicant, archived: true } }],
]) {
  test(label + ' cannot enter enrollment', async ({ page, mock }) => {
    expect(mock).toBeDefined()
    const state = await setup(page, overrides)
    const dialog = await details(page)
    await expect(dialog.getByText('Synthetic guardian')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Enroll applicant' })).toHaveCount(0)
    expect(state.writes).toBe(0)
  })
}

test('changed section context blocks dispatch and clears selection', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await setup(page)
  const dialog = await details(page)
  await fill(dialog)
  state.section = { ...section, sessionId: id(20) }
  await dialog.getByRole('button', { name: 'Confirm enrollment' }).click()
  await expect(dialog.getByRole('alert')).toContainText('No enrollment was sent')
  await expect(dialog.getByRole('combobox', { name: 'Enrollment section' })).toHaveValue('')
  await expect(dialog.getByLabel('Parent initial password')).toHaveValue('')
  expect(state.writes).toBe(0)
})

for (const conflict of ['Section is full', 'Student email duplicate', 'Parent email duplicate', 'Roll number duplicate']) {
  test('backend conflict clears passwords: ' + conflict, async ({ page, mock }) => {
    expect(mock).toBeDefined()
    const state = await setup(page, { conflict })
    const dialog = await details(page)
    await fill(dialog)
    await dialog.getByRole('button', { name: 'Confirm enrollment' }).click()
    await expect(dialog.getByRole('alert')).toContainText('Enrollment conflict')
    await expect(dialog.getByLabel('Student initial password')).toHaveValue('')
    await expect(dialog.getByLabel('Parent initial password')).toHaveValue('')
    expect(state.writes).toBe(1)
  })
}

test('lost enrollment response restores read-only recovery on reload without replay', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await setup(page, { lost: true })
  const dialog = await details(page)
  await fill(dialog)
  await dialog.getByRole('button', { name: 'Confirm enrollment' }).click()
  await expect(page.getByRole('region', { name: 'Unresolved enrollment' })).toBeVisible()
  await page.reload()
  const recovery = page.getByRole('region', { name: 'Unresolved enrollment' })
  await recovery.getByRole('button', { name: 'Check enrollment records' }).click()
  await expect(recovery).toContainText('Matching enrollment placement')
  await recovery.getByLabel('Enrollment review reason').fill('Verified the placement')
  const resolve = recovery.getByRole('button', { name: 'Resolve local enrollment review' })
  await expect(resolve).toBeDisabled()
  await recovery.getByRole('checkbox').check()
  await resolve.click()
  await expect(recovery).toHaveCount(0)
  expect(state.writes).toBe(1)
})

test('storage write failure stops enrollment and clears credentials', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await setup(page)
  const dialog = await details(page)
  await fill(dialog)
  await page.evaluate((key) => {
    const set = globalThis.Storage.prototype.setItem
    globalThis.Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new globalThis.DOMException('Synthetic storage failure')
      return set.call(this, name, value)
    }
  }, key)
  await dialog.getByRole('button', { name: 'Confirm enrollment' }).click()
  await expect(dialog.getByRole('alert')).toContainText('No enrollment was sent')
  await expect(dialog.getByLabel('Student initial password')).toHaveValue('')
  expect(state.writes).toBe(0)
})

test('an abandoned academic lookup cannot populate a later enrollment dialog', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  const state = await setup(page, { beforeSections() { entered.resolve(); return release.promise } })
  try {
    const dialog = await details(page)
    await dialog.getByRole('button', { name: 'Enroll applicant' }).click()
    await entered.promise
    await dialog.getByRole('button', { name: 'Cancel enrollment' }).click()
    release.resolve()
    await expect(dialog.getByRole('combobox', { name: 'Enrollment section' })).toHaveCount(0)
    await fill(dialog)
    expect(state.writes).toBe(0)
  } finally { release.resolve() }
})

test('enrollment recovery follows the signed-in admin across account changes', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const state = await setup(page)
  const other = { _id: id(2000), name: 'Second synthetic admin', role: 'admin' }
  const email = 'enrollment-reviewer@school.test'
  const bearer = 'synthetic-enrollment-bearer'
  let otherSignedIn = false
  const paths = ['/auth/login', '/auth/me', '/auth/logout', '/admin/dashboard']
  await page.route((url) => paths.some((path) => url.href === apiBase + path), async (route) => {
    const request = route.request()
    const endpoint = request.url().slice(apiBase.length)
    if (endpoint === '/auth/login' && request.method() === 'POST' && request.postDataJSON().email === email) {
      otherSignedIn = true
      return route.fulfill({ json: ok({ user: other, accessToken: bearer }) })
    }
    if (!otherSignedIn || endpoint === '/auth/login' || request.method() === 'OPTIONS') return route.fallback()
    if (endpoint === '/auth/logout') {
      otherSignedIn = false
      return route.fulfill({ json: ok(null) })
    }
    return route.fulfill({ json: ok(endpoint === '/auth/me' ? other : adminDashboard) })
  })
  await page.evaluate((owner) => globalThis.sessionStorage.setItem('schoolhub.enrollment-review.' + owner, 'invalid'), other._id)
  await page.reload()
  await expect(page.getByRole('region', { name: 'Unresolved enrollment' })).toHaveCount(0)
  const dialog = await details(page)
  await expect(dialog.getByRole('button', { name: 'Enroll applicant' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Close dialog' }).click()
  async function switchTo(address) {
    await page.getByRole('button', { name: /Account options/ }).click()
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    await expect(page).toHaveURL(/\/login$/)
    await logIn(page, address, mockPassword)
    await page.getByRole('link', { name: 'Fees and admissions' }).click()
    await page.getByRole('link', { name: 'Applications', exact: true }).click()
  }
  await switchTo(email)
  await expect(page.getByRole('region', { name: 'Unresolved enrollment' })).toContainText('malformed')
  await switchTo('admin@school.test')
  await expect(page.getByRole('region', { name: 'Unresolved enrollment' })).toHaveCount(0)
  expect(state.writes).toBe(0)
})
