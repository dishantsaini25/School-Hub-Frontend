import { join } from 'node:path'
import process from 'node:process'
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

function accountFixture(index, fields = {}) {
  return {
    _id: id(index), name: 'Fixture ' + index, email: `fixture${index}@school.test`,
    role: 'student', archived: false, createdAt: '2026-12-15T10:00:00.000Z',
    updatedAt: '2026-12-15T10:00:00.000Z', ...fields,
  }
}

test('navigates as admin, paginates on the server and uses each scoped collection', async ({ page, mock }) => {
  await openAccounts(page)
  await expect(page.getByRole('navigation', { name: 'Account management' }).getByRole('link', { name: 'Accounts' })).toHaveAttribute('aria-current', 'page')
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

test('debounces trimmed search, resets pages and rejects oversized queries without navigating', async ({ page, mock }) => {
  await openAccounts(page)
  await page.getByLabel('Rows per page').selectOption('10')
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(row(page, 'Account 11')).toBeVisible()
  await page.clock.install({ time: new Date('2026-12-24T10:00:00Z') })
  await page.clock.pauseAt('2026-12-24T10:00:01Z')
  const search = page.getByRole('searchbox', { name: 'Search accounts' })
  const baseline = called(mock, 'GET', users)
  await search.fill('A')
  await expect(page.getByText('Loading rows')).toBeVisible()
  await page.clock.runFor(200)
  await search.fill('  aCcOuNt 0  ')
  await page.clock.runFor(299)
  expect(called(mock, 'GET', users)).toBe(baseline)
  const query = requestFor(page, 'GET', users + '?page=1&limit=10&q=aCcOuNt+0')
  await page.clock.runFor(1)
  await query
  await expect(page.getByRole('navigation', { name: 'Account pages' })).toContainText('9 items · Page 1 of 1')
  expect(called(mock, 'GET', users)).toBe(baseline + 1)

  await search.fill('a'.repeat(181))
  await expect(page.getByText('Enter at most 180 characters.')).toBeVisible()
  await page.clock.runFor(600)
  expect(called(mock, 'GET', users)).toBe(baseline + 1)
  const cleared = requestFor(page, 'GET', users + '?page=1&limit=10')
  await search.fill('  ')
  await page.clock.runFor(300)
  await cleared
  await expect(page.getByRole('navigation', { name: 'Account pages' })).toContainText('11 items · Page 1 of 2')
  expect(new URL(page.url()).search).toBe('')
  await page.clock.resume()
})

test('cancels an obsolete search and ignores its delayed error', async ({ page, mock }) => {
  await openAccounts(page)
  await expect(row(page, 'Account 01')).toBeVisible()
  const delayed = mock.nextAccount('GET', users, mockFailure(500, 'INTERNAL'), { pause: true })
  const search = page.getByRole('searchbox', { name: 'Search accounts' })
  await search.fill('Account 01')
  await delayed.started
  const cancelled = page.waitForEvent('requestfailed', {
    predicate: (request) => new URL(request.url()).searchParams.get('q') === 'Account 01',
  })
  await search.fill('CODE-03')
  await cancelled
  await expect(row(page, 'Account 03')).toBeVisible()
  delayed.release()
  await delayed.settled
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(row(page, 'Account 01')).toHaveCount(0)
})

test('shows archived and all visibility, filters by role only in users and checks archived detail', async ({ page, mock }) => {
  mock.addLinkOptions([accountFixture(30, { archived: true, archiveReason: 'End of term' })])
  await page.route(`${apiBase}/admin/parent-links/browse**`, async (route) => {
    expect(route.request().method()).toBe('GET')
    await route.fulfill({ json: {
      success: true, data: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 0 },
    } })
  })
  await openAccounts(page)
  await expect(row(page, 'Account 01')).toBeVisible()
  await expect(row(page, 'Fixture 30')).toHaveCount(0)
  const status = page.getByLabel('Account status')
  await status.selectOption('all')
  await expect(row(page, 'Fixture 30')).toContainText('Archived')
  await expect(row(page, 'Account 01')).toContainText('Active')
  await page.getByLabel('Filter by role').selectOption('parent')
  await expect(row(page, 'Account 02')).toBeVisible()
  await expect(row(page, 'Fixture 30')).toHaveCount(0)
  await scope(page).selectOption('students')
  await expect(page.getByLabel('Filter by role')).toHaveCount(0)
  await expect(row(page, 'Fixture 30')).toBeVisible()
  await status.selectOption('archived')
  await expect(row(page, 'Account 01')).toHaveCount(0)
  await expect(row(page, 'Fixture 30').getByRole('button', { name: /Edit|Archive/ })).toHaveCount(0)
  const detail = requestFor(page, 'GET', '/admin/students/' + id(30) + '?status=archived')
  await page.getByRole('button', { name: 'View details for Fixture 30' }).click()
  await detail
  await expect(form(page).getByText('End of term')).toBeVisible()
  await page.keyboard.press('Escape')
  const options = requestFor(page, 'GET', '/admin/students?page=1&limit=15')
  await page.getByRole('navigation', { name: 'Account management' }).getByRole('link', { name: 'Parent links', exact: true }).click()
  await options
  await page.getByRole('button', { name: 'Add link' }).click()
  const student = form(page).getByRole('combobox', { name: /^Student/ })
  await student.fill('account01@school.test')
  await expect(form(page).getByRole('option', { name: /Account 01/ })).toBeVisible()
  await student.fill('Fixture 30')
  await expect(form(page).getByText('No matching active accounts')).toBeVisible()
})

test('requests each sort and displays the server ID tie-breaker', async ({ page, mock }) => {
  mock.addLinkOptions([
    accountFixture(30, { name: 'Sort Zulu' }),
    accountFixture(31, { name: 'Sort Alpha' }),
    accountFixture(32, { name: 'Sort Alpha' }),
  ])
  await openAccounts(page)
  await page.getByRole('searchbox', { name: 'Search accounts' }).fill('Sort ')
  const searchRows = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: /^Sort/ }) })
  const emails = searchRows.getByRole('cell').filter({ hasText: /^fixture\d+@school\.test$/ })
  const expectOrder = (order) => expect(emails).toHaveText(order.map((index) => `fixture${index}@school.test`))
  await expectOrder([32, 31, 30])
  for (const [sort, order] of [
    ['oldest', [30, 31, 32]], ['nameAsc', [31, 32, 30]], ['nameDesc', [30, 32, 31]], ['newest', [32, 31, 30]],
  ]) {
    const next = requestFor(page, 'GET', users + '?page=1&limit=25' + (sort === 'newest' ? '' : '&sort=' + sort) + '&q=Sort')
    await page.getByLabel('Sort accounts').selectOption(sort)
    await next
    await expectOrder(order)
  }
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
  await page.getByRole('button', { name: 'More actions for Account 01', exact: true }).click()
  await page.getByRole('button', { name: 'Archive Account 01', exact: true }).click()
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
  await page.getByRole('button', { name: 'More actions for Account 11', exact: true }).click()
  await page.getByRole('button', { name: 'Archive Account 11', exact: true }).click()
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

test('validates a restore reason, submits once to the generic route and refreshes the archived view', async ({ page, mock }) => {
  mock.addLinkOptions([accountFixture(30, { archived: true })])
  await openAccounts(page)
  await scope(page).selectOption('students')
  const status = page.getByLabel('Account status')
  await status.selectOption('archived')
  await page.getByRole('button', { name: 'Restore Fixture 30' }).click()
  const dialog = form(page)
  await expect(dialog.getByText(/Previous sessions and related archived records stay inactive/)).toBeVisible()
  const reason = dialog.getByLabel('Restore reason')
  const submit = dialog.getByRole('button', { name: 'Restore account', exact: true })
  const path = users + '/' + id(30) + '/restore'
  await submit.click()
  await expect(reason).toHaveAttribute('aria-invalid', 'true')
  await reason.fill('x'.repeat(181))
  await submit.click()
  await expect(reason).toHaveAttribute('aria-invalid', 'true')
  expect(called(mock, 'POST', path)).toBe(0)

  await reason.fill('  Reviewed and approved  ')
  const held = mock.nextAccount('POST', path, undefined, { pause: true })
  const posted = requestFor(page, 'POST', path)
  await submit.click()
  await held.started
  expect((await posted).postDataJSON()).toEqual({ reason: 'Reviewed and approved' })
  await expect(submit).toBeDisabled()
  await expect(row(page, 'Fixture 30')).toContainText('Archived')
  await dialog.locator('form').evaluate((element) => element.requestSubmit())
  expect(called(mock, 'POST', path)).toBe(1)
  held.release()
  await expect(dialog).toHaveCount(0)
  await expect(status).toHaveValue('archived')
  await expect(page.getByRole('heading', { name: 'No archived accounts' })).toBeVisible()
  await status.selectOption('active')
  await expect(row(page, 'Fixture 30')).toContainText('Active')
  await expect(row(page, 'Fixture 30').getByRole('button', { name: 'Edit Fixture 30' })).toBeVisible()
  expect(called(mock, 'POST', path)).toBe(1)
})

test('shows restore conflicts and unavailable accounts without changing the row', async ({ page, mock }) => {
  mock.addLinkOptions([accountFixture(30, { archived: true })])
  await openAccounts(page)
  await page.getByLabel('Account status').selectOption('archived')
  await page.getByRole('button', { name: 'Restore Fixture 30' }).click()
  const dialog = form(page)
  const reason = dialog.getByLabel('Restore reason')
  const submit = dialog.getByRole('button', { name: 'Restore account', exact: true })
  const path = users + '/' + id(30) + '/restore'
  await reason.fill('Review complete')
  mock.nextAccount('POST', path, mockFailure(409, 'CONFLICT'))
  await submit.click()
  await expect(dialog.getByRole('alert')).toContainText('Restore blocked')
  await expect(reason).toHaveValue('Review complete')
  mock.nextAccount('POST', path, mockFailure(404, 'NOT_FOUND'))
  await submit.click()
  await expect(dialog.getByRole('alert')).toContainText('not found')
  await expect(row(page, 'Fixture 30')).toContainText('Archived')
  expect(called(mock, 'POST', path)).toBe(2)
})

test('reconciles uncertain restore with all-status details and requires acknowledgement for another attempt', async ({ page, mock }) => {
  const archived = accountFixture(30, { archived: true, archiveReason: 'Earlier archive' })
  mock.addLinkOptions([archived])
  await openAccounts(page)
  await scope(page).selectOption('students')
  const status = page.getByLabel('Account status')
  await status.selectOption('archived')
  const path = users + '/' + id(30) + '/restore'
  const details = '/admin/students/' + id(30) + '?status=all'
  const action = page.getByRole('button', { name: 'Restore Fixture 30' })
  mock.nextAccount('POST', path, mockSuccess({ ...archived, role: 'teacher', archived: false }))
  await action.click()
  const dialog = form(page)
  const reason = dialog.getByLabel('Restore reason')
  const submit = dialog.getByRole('button', { name: 'Restore account', exact: true })
  await reason.fill('Review complete')
  const first = requestFor(page, 'GET', details)
  await submit.click()
  await first
  await expect(dialog.getByText(/still archived.*outcome remains unconfirmed/)).toBeVisible()
  await expect(submit).toHaveCount(0)
  expect(called(mock, 'POST', path)).toBe(1)
  await dialog.getByRole('button', { name: 'Close and review accounts' }).click()
  await action.click()
  await reason.fill('Review confirmed')
  await expect(submit).toBeDisabled()
  await dialog.getByRole('checkbox', { name: /I acknowledge/ }).check()
  mock.nextAccount('POST', path, { commit: true, disconnect: true })
  const second = requestFor(page, 'GET', details)
  await submit.click()
  await second
  await expect(dialog.getByText(/currently active.*original restore outcome remains unconfirmed/)).toBeVisible()
  await expect(submit).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Close and review accounts' }).click()
  await expect(page.getByRole('heading', { name: 'No archived accounts' })).toBeVisible()
  await expect(status).toHaveValue('archived')
  expect(called(mock, 'POST', path)).toBe(2)
})

test('reconciles a committed create after disconnect and blocks duplicate submission', async ({ page, mock }) => {
  mock.addLinkOptions([accountFixture(30, {
    name: 'uncertain@school.test namesake', role: 'parent', createdAt: '2026-12-16T10:00:00.000Z',
  })])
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
  const search = requestFor(page, 'GET', users + '?page=1&limit=100&status=all&q=uncertain%40school.test&role=parent')
  pending.release()
  await search
  await expect(dialog.getByRole('alert')).toContainText('Outcome unconfirmed')
  await expect(dialog.getByText(/with the submitted email was found/)).toBeVisible()
  await expect(dialog.getByLabel('Password')).toHaveValue('')
  await expect(dialog.getByLabel('Email')).toHaveValue('uncertain@school.test')
  await expect(submit).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Close and review accounts' }).click()
  await expect(row(page, 'Possibly created')).toBeVisible()
  expect(called(mock, 'POST', users)).toBe(1)
})

test('does not infer creation from an exact email with different submitted fields', async ({ page, mock }) => {
  mock.addLinkOptions([
    accountFixture(30, { role: 'parent', email: 'existing@school.test', name: 'Different person' }),
    accountFixture(31, { role: 'parent', code: 'existing@school.test', name: 'Proposed account' }),
  ])
  await openAccounts(page)
  mock.nextAccount('POST', users, mockSuccess({ name: 'Malformed success' }))
  const dialog = await fillCreate(page, 'Proposed account', 'EXISTING@school.test')
  await dialog.getByRole('combobox', { name: /^Role/ }).selectOption('parent')
  await dialog.getByRole('button', { name: 'Create account' }).click()
  await expect(dialog.getByText(/search did not establish a matching account/)).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Create account' })).toHaveCount(0)
  expect(called(mock, 'POST', users)).toBe(1)
})

test('reconciles committed edit and archive responses without repeating the writes', async ({ page, mock }) => {
  await openAccounts(page)
  const path = users + '/' + id(10)
  mock.nextAccount('PATCH', path, { commit: true, disconnect: true })
  await page.getByRole('button', { name: 'Edit Account 10' }).click()
  const dialog = form(page)
  await dialog.getByLabel('Name').fill('Updated through reconnect')
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  await expect(dialog.getByText(/matches the submitted changes/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Close and review accounts' }).click()
  await expect(row(page, 'Updated through reconnect')).toBeVisible()
  expect(called(mock, 'PATCH', path)).toBe(1)

  mock.nextAccount('DELETE', path, { commit: true, disconnect: true })
  await page.getByRole('button', { name: 'More actions for Updated through reconnect', exact: true }).click()
  await page.getByRole('button', { name: 'Archive Updated through reconnect', exact: true }).click()
  await dialog.getByLabel('Archive reason').fill('Completed')
  await expect(dialog.getByRole('button', { name: 'Archive account', exact: true })).toBeDisabled()
  await dialog.getByRole('checkbox', { name: /I acknowledge/ }).check()
  const details = requestFor(page, 'GET', path + '?status=all')
  await dialog.getByRole('button', { name: 'Archive account', exact: true }).click()
  await details
  await expect(dialog.getByText(/currently archived.*original archive outcome remains unconfirmed/)).toBeVisible()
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
  await page.getByRole('button', { name: 'More actions for Account 02', exact: true }).click()
  await page.getByRole('button', { name: 'Archive Account 02', exact: true }).click()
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
  await expect(dialog.getByText(/still active.*outcome remains unconfirmed/)).toBeVisible()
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

const newAccountPassword = 'synthetic-reset-password'
const resetPath = (index) => users + '/' + id(index) + '/password'

async function fillReset(dialog, reason = 'Approved reset') {
  await dialog.getByLabel(/^New password/).fill(newAccountPassword)
  await dialog.getByLabel(/^Confirm new password/).fill(newAccountPassword)
  await dialog.getByLabel(/^Reset reason/).fill(reason)
}

test('limits resets to active non-admins and submits once from a scoped view', async ({ page, mock }) => {
  mock.addLinkOptions([accountFixture(30, { archived: true })])
  await openAccounts(page)
  await page.getByLabel('Account status').selectOption('all')
  for (const name of ['Account 01', 'Account 02', 'Account 03']) {
    await expect(row(page, name).getByRole('button', { name: 'Reset password for ' + name })).toBeVisible()
  }
  for (const name of ['Account 04', 'Fixture 30']) {
    await expect(row(page, name)).toBeVisible()
    await expect(row(page, name).getByRole('button', { name: /Reset password/ })).toHaveCount(0)
  }
  await scope(page).selectOption('students')
  await page.getByRole('button', { name: 'Reset password for Account 01' }).click()
  const dialog = form(page)
  const submit = dialog.getByRole('button', { name: 'Reset password', exact: true })
  const reason = dialog.getByLabel(/^Reset reason/)
  await expect(dialog).toContainText('Account 01 (account01@school.test)')
  await expect(dialog).toContainText('revokes the account’s existing sessions')
  await fillReset(dialog, 'x'.repeat(181))
  await dialog.getByLabel(/^Confirm new password/).fill('mismatched-password')
  await submit.click()
  await expect(reason).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.getByText('New passwords must match.')).toBeVisible()
  expect(called(mock, 'PATCH', resetPath(1))).toBe(0)

  await fillReset(dialog, '  Review complete  ')
  const held = mock.nextAccount('PATCH', resetPath(1), undefined, { pause: true })
  const posted = requestFor(page, 'PATCH', resetPath(1))
  await submit.click()
  await held.started
  const body = (await posted).postDataJSON()
  expect(Object.keys(body).sort()).toEqual(['newPassword', 'reason'])
  expect(body.newPassword === newAccountPassword).toBe(true)
  expect(body.reason).toBe('Review complete')
  await expect(submit).toBeDisabled()
  await dialog.locator('form').evaluate((element) => element.requestSubmit())
  held.release()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('Password reset. The account must sign in again.')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Account options for / })).toBeVisible()
  await expect(scope(page)).toHaveValue('students')
  await expect(page.getByLabel('Account status')).toHaveValue('all')
  expect(called(mock, 'PATCH', resetPath(1))).toBe(1)
  expect(mock.count('/auth/login')).toBe(1)
})

test('shows definitive reset validation and conflict feedback in the dialog', async ({ page, mock }) => {
  await openAccounts(page)
  await page.getByRole('button', { name: 'Reset password for Account 02' }).click()
  const dialog = form(page)
  const submit = dialog.getByRole('button', { name: 'Reset password', exact: true })
  await fillReset(dialog)
  mock.nextAccount('PATCH', resetPath(2), {
    status: 400, body: { success: false, code: 'INVALID', message: 'Invalid',
      fieldErrors: { 'body.reason': 'Review the reset reason.' } },
  })
  await submit.click()
  await expect(dialog.getByText('Review the reset reason.')).toBeVisible()
  await expect(dialog.getByLabel(/^New password/)).toHaveValue('')
  await fillReset(dialog)
  mock.nextAccount('PATCH', resetPath(2), mockFailure(409, 'CONFLICT'))
  await submit.click()
  await expect(dialog.getByRole('alert')).toContainText('Reset blocked by a concurrent change')
  await expect(dialog.getByLabel(/^Reset reason/)).toHaveValue('Approved reset')
  expect(called(mock, 'PATCH', resetPath(2))).toBe(2)
})

test('keeps an uncertain reset unconfirmed without readback or replay and requires acknowledgement', async ({ page, mock }) => {
  await openAccounts(page)
  const action = page.getByRole('button', { name: 'Reset password for Account 02' })
  await action.click()
  const dialog = form(page)
  const submit = dialog.getByRole('button', { name: 'Reset password', exact: true })
  const reads = mock.accountCalls.filter(({ method }) => method === 'GET').length
  await fillReset(dialog)
  mock.nextAccount('PATCH', resetPath(2), { commit: true, disconnect: true })
  await submit.click()
  await expect(dialog.getByRole('alert')).toContainText('Outcome unconfirmed')
  await expect(dialog.getByText(/Account details cannot verify it/)).toBeVisible()
  await expect(dialog.getByLabel(/^New password/)).toHaveValue('')
  await expect(dialog.getByLabel(/^Confirm new password/)).toHaveValue('')
  await expect(submit).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Close and review accounts' }).click()
  await action.click()
  await fillReset(dialog, 'Explicit new attempt')
  await expect(submit).toBeDisabled()
  await expect(dialog.getByText(/previous change.*unconfirmed outcome/)).toBeVisible()
  expect(mock.accountCalls.filter(({ method }) => method === 'GET')).toHaveLength(reads)
  expect(called(mock, 'PATCH', resetPath(2))).toBe(1)
  expect(mock.count('/auth/login')).toBe(1)
  await dialog.getByRole('checkbox', { name: /I acknowledge/ }).check()
  await submit.click()
  await expect(page.getByText('Password reset. The account must sign in again.')).toBeVisible()
  expect(called(mock, 'PATCH', resetPath(2))).toBe(2)
})

test('row overflow is keyboard accessible and restores the trigger after dismissal', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  await openAccounts(page)
  const trigger = page.getByRole('button', { name: 'More actions for Account 01', exact: true })
  const archive = page.getByRole('button', { name: 'Archive Account 01', exact: true })
  await trigger.press('ArrowDown')
  await expect(archive).toBeFocused()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await archive.press('Escape')
  await expect(archive).toBeHidden()
  await expect(trigger).toBeFocused()
  await trigger.press('Enter')
  await archive.press('Enter')
  const dialog = form(page)
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(trigger).toBeFocused()
})

for (const width of [320, 375, 768, 1440]) {
  test(`Accounts layout is contained at ${width}px`, async ({ page, mock }) => {
    expect(mock).toBeDefined()
    await page.setViewportSize({ width, height: 900 })
    await openAccounts(page)
    await expect(page.getByRole('navigation', { name: 'Account management' }).getByRole('link', { name: 'Accounts' })).toHaveAttribute('aria-current', 'page')
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    const dir = process.env.SCHOOLHUB_UI_EVIDENCE
    if (dir && width !== 320) await page.screenshot({ path: join(dir, `accounts-${width}.png`) })
  })
}

test('row action tooltip stays open under the pointer and Escape keeps action focus', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  await openAccounts(page)
  const account = row(page, 'Account 01')
  const action = account.getByRole('button', { name: 'Edit Account 01', exact: true })
  const tip = account.getByRole('tooltip', { name: 'Edit' })
  await action.hover()
  await expect(tip).toBeVisible()
  await tip.hover()
  await expect(tip).toBeVisible()
  await page.getByRole('heading', { name: 'Accounts', exact: true }).hover()
  await expect(tip).toBeHidden()

  await account.getByRole('button', { name: 'View details for Account 01' }).press('Tab')
  await expect(action).toBeFocused()
  await expect(tip).toBeVisible()
  await action.press('Escape')
  await expect(tip).toBeHidden()
  await expect(action).toBeFocused()
  await action.hover()
  await expect(tip).toBeHidden()
  await page.getByRole('heading', { name: 'Accounts', exact: true }).hover()
  await action.press('Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(action).toBeFocused()
  await expect(tip).toBeVisible()
})
