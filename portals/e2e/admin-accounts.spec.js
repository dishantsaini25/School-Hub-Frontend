import { expect, mockFailure, mockPassword, mockSuccess, test } from './fixtures/mock-api.js'
import { apiBase, dashboardHeading, logIn, signInButton } from './helpers/portal.js'

const users = '/admin/users'
const id = (index) => String(index).padStart(24, '0')
const row = (page, name) => page.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) })
const form = (page) => page.getByRole('dialog')
const scope = (page) => page.getByLabel('Account collection')
const password = 'synthetic-pass-12'

async function openAccounts(page) {
  await page.goto('/login')
  await expect(signInButton(page)).toBeEnabled()
  await logIn(page, 'admin@school.test', mockPassword)
  await expect(dashboardHeading(page, 'admin')).toBeVisible()
  const mobileNavigation = page.getByRole('button', { name: 'Open navigation' })
  if (await mobileNavigation.isVisible()) await mobileNavigation.click()
  await page.getByRole('link', { name: 'Accounts', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Accounts', exact: true })).toBeVisible()
}

async function fillCreate(page, name = 'New account', email = 'new@school.test') {
  await page.getByRole('button', { name: 'Add account' }).click()
  const dialog = form(page)
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByLabel('Email').fill(email)
  await dialog.getByLabel('Password').fill(password)
  return dialog
}

function requestFor(page, method, path) {
  return page.waitForRequest((request) => request.method() === method && request.url() === apiBase + path)
}

function called(mock, method, path) {
  return mock.accountCalls.filter((call) => call.method === method && call.path === path).length
}

test('navigates as admin, paginates on the server and uses each scoped collection', async ({ page, mock }) => {
  await openAccounts(page)
  await expect(page.getByRole('link', { name: 'Accounts' })).toHaveAttribute('aria-current', 'page')
  await expect(row(page, 'Account 04')).toBeVisible()
  await page.getByLabel('Rows per page').selectOption('10')
  await expect(page.getByRole('navigation', { name: 'Account pages' })).toContainText('Page 1 of 2')
  await expect(row(page, 'Account 11')).toHaveCount(0)
  const next = page.waitForRequest((request) => request.url() === apiBase + users + '?page=2&limit=10')
  await page.getByRole('button', { name: 'Next page' }).click()
  await next
  await expect(row(page, 'Account 11')).toBeVisible()
  await expect(row(page, 'Account 01')).toHaveCount(0)
  for (const [collection, name, route] of [
    ['students', 'Account 01', '/admin/students'],
    ['teachers', 'Account 03', '/admin/teachers'],
    ['parents', 'Account 02', '/admin/parents'],
    ['users', 'Account 04', users],
  ]) {
    const first = page.waitForRequest((request) => request.url() === apiBase + route + '?page=1&limit=10')
    await scope(page).selectOption(collection)
    await first
    await expect(row(page, name)).toBeVisible()
    expect(called(mock, 'GET', route)).toBeGreaterThan(0)
  }
})

test('rejects non-admin access without reading account data', async ({ page, mock }) => {
  await page.goto('/login')
  await logIn(page, 'teacher@school.test', mockPassword)
  await expect(dashboardHeading(page, 'teacher')).toBeVisible()
  await page.goto(users)
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  expect(mock.accountCalls).toEqual([])
})

test('ignores a delayed scope response and handles an empty list', async ({ page, mock }) => {
  await openAccounts(page)
  await expect(row(page, 'Account 01')).toBeVisible()
  const old = mock.nextAccount('GET', '/admin/students', undefined, { pause: true })
  await scope(page).selectOption('students')
  await old.started
  await expect(page.getByText('Loading rows')).toBeVisible()
  mock.nextAccount('GET', '/admin/parents', {
    status: 200, body: { success: true, data: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 0 } },
  })
  await scope(page).selectOption('parents')
  await expect(page.getByRole('heading', { name: 'No active accounts' })).toBeVisible()
  old.release()
  await old.settled
  await expect(page.getByRole('heading', { name: 'No active accounts' })).toBeVisible()
  await expect(row(page, 'Account 01')).toHaveCount(0)
})

test('retries a malformed list and loads actual detail with a not-found state', async ({ page, mock }) => {
  mock.nextAccount('GET', users, mockSuccess([]))
  await openAccounts(page)
  await expect(page.getByRole('alert')).toContainText('unexpected response')
  await page.getByRole('button', { name: 'Try again' }).click()
  const path = users + '/' + id(1)
  const missing = mock.nextAccount('GET', path, mockFailure(404, 'NOT_FOUND'), { pause: true })
  const action = page.getByRole('button', { name: 'View details for Account 01' })
  await action.focus()
  await page.keyboard.press('Enter')
  await missing.started
  await expect(form(page).getByText('Loading account details')).toBeVisible()
  missing.release()
  await expect(form(page).getByRole('heading', { name: 'Account unavailable' })).toBeVisible()
  await form(page).getByRole('button', { name: 'Try again' }).click()
  await expect(form(page).getByText('account01@school.test', { exact: true })).toBeVisible()
  expect(called(mock, 'GET', path)).toBe(2)
  await page.keyboard.press('Escape')
  await expect(form(page)).toHaveCount(0)
  await expect(action).toBeFocused()
})

test('creates generic and role-scoped accounts with the appropriate payload shape', async ({ page, mock }) => {
  await openAccounts(page)
  let dialog = await fillCreate(page)
  await dialog.getByRole('combobox', { name: /^Role/ }).selectOption('admin')
  const generic = requestFor(page, 'POST', users)
  await dialog.getByRole('button', { name: 'Create account' }).click()
  const genericBody = (await generic).postDataJSON()
  expect(Object.keys(genericBody).sort()).toEqual(['email', 'name', 'password', 'role'])
  expect(genericBody.role).toBe('admin')
  await expect(row(page, 'New account')).toBeVisible()
  await expect(dialog).toHaveCount(0)

  await scope(page).selectOption('students')
  dialog = await fillCreate(page, 'New student', 'fresh-student@school.test')
  await expect(dialog.getByText('Role: student')).toBeVisible()
  await expect(dialog.getByRole('combobox', { name: /^Role/ })).toHaveCount(0)
  const scoped = requestFor(page, 'POST', '/admin/students')
  await dialog.getByRole('button', { name: 'Create account' }).click()
  expect(Object.keys((await scoped).postDataJSON()).sort()).toEqual(['email', 'name', 'password'])
  await expect(row(page, 'New student')).toBeVisible()
  expect(called(mock, 'POST', '/admin/students')).toBe(1)
})

test('preserves inputs on field errors and separate email and code conflicts', async ({ page, mock }) => {
  await openAccounts(page)
  await scope(page).selectOption('students')
  const dialog = await fillCreate(page, 'Conflicting account', 'not-an-email')
  const submit = dialog.getByRole('button', { name: 'Create account' })
  await submit.click()
  await expect(dialog.getByLabel('Email')).toHaveAttribute('aria-invalid', 'true')
  expect(called(mock, 'POST', '/admin/students')).toBe(0)

  mock.nextAccount('POST', '/admin/students', {
    status: 400, body: { success: false, code: 'INVALID', message: 'Invalid', fieldErrors: { 'body.email': 'Synthetic backend email error' } },
  })
  await dialog.getByLabel('Email').fill('new@school.test')
  await submit.click()
  await expect(dialog.getByText('Synthetic backend email error')).toBeVisible()
  await expect(dialog.getByLabel('Name')).toHaveValue('Conflicting account')

  await dialog.getByLabel('Email').fill('account01@school.test')
  await dialog.getByLabel('Password').fill(password)
  await submit.click()
  await expect(dialog.getByRole('alert')).toContainText('conflicts with an existing account')
  await expect(dialog.getByLabel('Email')).toHaveValue('account01@school.test')
  await dialog.getByLabel('Email').fill('unique@school.test')
  await dialog.getByLabel('Code').fill('CODE-01')
  await dialog.getByLabel('Password').fill(password)
  await submit.click()
  await expect(dialog.getByRole('alert')).toContainText('conflicts with an existing account')
  await expect(dialog.getByLabel('Code')).toHaveValue('CODE-01')
  expect(called(mock, 'POST', '/admin/students')).toBe(3)
})

test('edits only changed fields and blocks empty edits and clearing', async ({ page, mock }) => {
  await openAccounts(page)
  await page.getByRole('button', { name: 'Edit Account 01', exact: true }).click()
  const dialog = form(page)
  await expect(dialog.getByLabel('Name')).toBeFocused()
  await expect(dialog.getByLabel('Password')).toHaveCount(0)
  await expect(dialog.getByRole('combobox', { name: /^Role/ })).toHaveCount(0)
  const save = dialog.getByRole('button', { name: 'Save changes' })
  const path = users + '/' + id(1)
  await save.click()
  await expect(dialog.getByRole('alert')).toContainText('Change at least one')
  await dialog.getByLabel('Code').clear()
  await save.click()
  await expect(dialog.getByText('Clearing this value is not supported.', { exact: true }).last()).toBeVisible()
  expect(called(mock, 'PATCH', path)).toBe(0)
  await dialog.getByLabel('Code').fill('CODE-01')
  await dialog.getByLabel('Name').fill('Edited Account')
  const patch = requestFor(page, 'PATCH', path)
  await save.click()
  expect((await patch).postDataJSON()).toEqual({ name: 'Edited Account' })
  await expect(row(page, 'Edited Account')).toBeVisible()
})

test('preserves an archive dependency conflict and recovers after archiving the last row', async ({ page, mock }) => {
  await openAccounts(page)
  await page.getByRole('button', { name: 'Archive Account 01' }).click()
  let dialog = form(page)
  await expect(dialog.getByText(/removes this account from active workflows/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Archive account', exact: true }).click()
  await expect(dialog.getByLabel('Archive reason')).toHaveAttribute('aria-invalid', 'true')
  expect(called(mock, 'DELETE', users + '/' + id(1))).toBe(0)
  await dialog.getByLabel('Archive reason').fill('Dependency check')
  await dialog.getByRole('button', { name: 'Archive account', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('active dependencies')
  await expect(dialog.getByLabel('Archive reason')).toHaveValue('Dependency check')
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  await page.getByLabel('Rows per page').selectOption('10')
  await page.getByRole('button', { name: 'Next page' }).click()
  await page.getByRole('button', { name: 'Archive Account 11' }).click()
  dialog = form(page)
  await dialog.getByLabel('Archive reason').fill(' End of term ')
  const remove = requestFor(page, 'DELETE', users + '/' + id(11))
  await dialog.getByRole('button', { name: 'Archive account', exact: true }).click()
  expect((await remove).postDataJSON()).toEqual({ reason: 'End of term' })
  await expect(row(page, 'Account 01')).toBeVisible()
  await expect(row(page, 'Account 11')).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: 'Account pages' })).toContainText('Page 1 of 1')
  expect(called(mock, 'DELETE', users + '/' + id(11))).toBe(1)
})

test('reconciles a committed create after disconnect and blocks duplicate submission', async ({ page, mock }) => {
  await openAccounts(page)
  const pending = mock.nextAccount('POST', users, { commit: true, disconnect: true }, { pause: true })
  const dialog = await fillCreate(page, 'Possibly created', 'uncertain@school.test')
  await dialog.getByRole('combobox', { name: /^Role/ }).selectOption('parent')
  const submit = dialog.getByRole('button', { name: 'Create account' })
  await submit.click()
  await pending.started
  await expect(submit).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  expect(called(mock, 'POST', users)).toBe(1)
  pending.release()
  await expect(dialog.getByRole('alert')).toContainText('Outcome unconfirmed')
  await expect(dialog.getByText(/with the submitted email was found/)).toBeVisible()
  await expect(dialog.getByLabel('Password')).toHaveValue('')
  await expect(dialog.getByLabel('Email')).toHaveValue('uncertain@school.test')
  await expect(submit).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Close and review accounts' }).click()
  await expect(row(page, 'Possibly created')).toBeVisible()
  expect(called(mock, 'POST', users)).toBe(1)
})

test('reconciles committed edit and archive responses without repeating the writes', async ({ page, mock }) => {
  await openAccounts(page)
  const path = users + '/' + id(2)
  mock.nextAccount('PATCH', path, { commit: true, disconnect: true })
  await page.getByRole('button', { name: 'Edit Account 02' }).click()
  const dialog = form(page)
  await dialog.getByLabel('Name').fill('Updated through reconnect')
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  await expect(dialog.getByText(/matches the submitted changes/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Close and review accounts' }).click()
  await expect(row(page, 'Updated through reconnect')).toBeVisible()
  expect(called(mock, 'PATCH', path)).toBe(1)

  mock.nextAccount('DELETE', path, { commit: true, disconnect: true })
  await page.getByRole('button', { name: 'Archive Updated through reconnect' }).click()
  await dialog.getByLabel('Archive reason').fill('Completed')
  await expect(dialog.getByRole('button', { name: 'Archive account', exact: true })).toBeDisabled()
  await dialog.getByRole('checkbox', { name: /I acknowledge/ }).check()
  await dialog.getByRole('button', { name: 'Archive account', exact: true }).click()
  await expect(dialog.getByText(/unavailable in active details and absent from the checked list page/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Close and review accounts' }).click()
  await expect(row(page, 'Updated through reconnect')).toHaveCount(0)
  expect(called(mock, 'DELETE', path)).toBe(1)
})

test('keeps an inconclusive malformed mutation response locked to read-only checks', async ({ page, mock }) => {
  await openAccounts(page)
  mock.nextAccount('POST', users, mockSuccess({ name: 'Missing response fields' }))
  const dialog = await fillCreate(page, 'Unconfirmed account', 'unconfirmed@school.test')
  await dialog.getByRole('combobox', { name: /^Role/ }).selectOption('parent')
  await dialog.getByRole('button', { name: 'Create account' }).click()
  await expect(dialog.getByText(/outcome remains unconfirmed/i)).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Create account' })).toHaveCount(0)
  await expect(dialog.getByLabel('Password')).toHaveValue('')
  const reads = called(mock, 'GET', users)
  await dialog.getByRole('button', { name: 'Check outcome again' }).click()
  await expect.poll(() => called(mock, 'GET', users)).toBe(reads + 1)
  await expect(dialog.getByText(/outcome remains unconfirmed/i)).toBeVisible()
  expect(called(mock, 'POST', users)).toBe(1)

  await dialog.getByRole('button', { name: 'Close and review accounts' }).click()
  await expect(page.getByText(/Some account changes remain unconfirmed/)).toBeVisible()
  await scope(page).selectOption('parents')
  await page.getByRole('button', { name: 'Add account' }).click()
  await expect(dialog.getByLabel('Password')).toHaveValue('')
  await dialog.getByLabel('Name').fill('Second attempt')
  await dialog.getByLabel('Email').fill('UNCONFIRMED@school.test')
  await expect(dialog.getByRole('alert')).toContainText('A previous change')
  const submit = dialog.getByRole('button', { name: 'Create account' })
  await expect(submit).toBeDisabled()
  const originalReads = called(mock, 'GET', users)
  await dialog.getByRole('button', { name: 'Check previous outcome' }).click()
  await expect(dialog.getByText(/outcome remains unconfirmed/i)).toBeVisible()
  expect(called(mock, 'GET', users)).toBe(originalReads + 1)
  expect(called(mock, 'POST', users)).toBe(1)
  expect(called(mock, 'POST', '/admin/parents')).toBe(0)
  await dialog.getByLabel('Password').fill(password)
  await expect(submit).toBeDisabled()
  await dialog.getByRole('checkbox', { name: /I acknowledge/ }).check()
  await expect(submit).toBeEnabled()
  await submit.click()
  await expect(row(page, 'Second attempt')).toBeVisible()
  expect(called(mock, 'POST', '/admin/parents')).toBe(1)
})

test('rejects inconsistent update and archive successes and remembers the account across scopes', async ({ page, mock }) => {
  await openAccounts(page)
  const path = users + '/' + id(2)
  const account = {
    _id: id(2), name: 'Account 02', email: 'account02@school.test', role: 'parent', archived: false,
    createdAt: '2026-12-15T10:00:00.000Z', updatedAt: '2026-12-15T10:00:00.000Z',
  }
  mock.nextAccount('PATCH', path, mockSuccess(account))
  await page.getByRole('button', { name: 'Edit Account 02' }).click()
  const dialog = form(page)
  await dialog.getByLabel('Name').fill('Change not reflected')
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Outcome unconfirmed')
  await expect(dialog.getByText(/active records did not confirm/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Close and review accounts' }).click()

  await scope(page).selectOption('parents')
  const scopedPath = '/admin/parents/' + id(2)
  mock.nextAccount('DELETE', scopedPath, mockSuccess({ ...account, archived: true, archiveReason: 'Other reason' }))
  await page.getByRole('button', { name: 'Archive Account 02' }).click()
  await dialog.getByLabel('Archive reason').fill('Requested reason')
  const archive = dialog.getByRole('button', { name: 'Archive account', exact: true })
  await expect(dialog.getByRole('alert')).toContainText('A previous change')
  await expect(archive).toBeDisabled()
  const originalReads = called(mock, 'GET', path)
  await dialog.getByRole('button', { name: 'Check previous outcome' }).click()
  await expect(dialog.getByText(/active records did not confirm/)).toBeVisible()
  expect(called(mock, 'GET', path)).toBe(originalReads + 1)
  expect(called(mock, 'DELETE', scopedPath)).toBe(0)
  await dialog.getByRole('checkbox', { name: /I acknowledge/ }).check()
  await archive.click()
  await expect(dialog.getByRole('alert')).toContainText('Outcome unconfirmed')
  await expect(dialog.getByText(/active records did not confirm/)).toBeVisible()
  await expect(archive).toHaveCount(0)
  expect(called(mock, 'PATCH', path)).toBe(1)
  expect(called(mock, 'DELETE', scopedPath)).toBe(1)
})

test('disposes a pending write on tab takeover without surfacing its result in the new tab', async ({ page, context, mock }) => {
  await openAccounts(page)
  const pending = mock.nextAccount('POST', users, mockFailure(409, 'CONFLICT'), { pause: true })
  const dialog = await fillCreate(page, 'Old session submission')
  await dialog.getByRole('combobox', { name: /^Role/ }).selectOption('parent')
  const failed = page.waitForEvent('requestfailed', {
    predicate: (request) => request.method() === 'POST' && request.url() === apiBase + users,
  })
  await dialog.getByRole('button', { name: 'Create account' }).click()
  await pending.started
  const second = await context.newPage()
  await second.goto('/login')
  await second.getByRole('button', { name: 'Use this tab' }).click()
  await failed
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Use this tab' })).toBeVisible()
  await second.getByRole('link', { name: 'Accounts', exact: true }).click()
  await expect(row(second, 'Account 01')).toBeVisible()
  pending.release()
  await pending.settled
  await expect(second.getByRole('alert')).toHaveCount(0)
  await expect(row(second, 'Old session submission')).toHaveCount(0)
  expect(called(mock, 'POST', users)).toBe(1)
})

test('keeps the table and keyboard-accessible account dialog usable at phone width', async ({ page, mock }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await openAccounts(page)
  const table = page.getByRole('region', { name: 'Active accounts' })
  await expect(row(page, 'Account 01')).toBeVisible()
  expect(called(mock, 'GET', users)).toBe(1)
  await table.focus()
  await expect(table).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  const add = page.getByRole('button', { name: 'Add account' })
  await add.focus()
  await page.keyboard.press('Enter')
  await expect(form(page).getByLabel('Name')).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await page.keyboard.press('Escape')
  await expect(add).toBeFocused()
})
