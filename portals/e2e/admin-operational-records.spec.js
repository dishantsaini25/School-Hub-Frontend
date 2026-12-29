import { apiBase, logIn, signInButton } from './helpers/portal.js'
import { expect, mockPassword, test } from './fixtures/mock-api.js'

const id = 'a'.repeat(24)

async function login(page, mock, role = 'admin') {
  await page.goto('/login')
  await expect(signInButton(page)).toBeEnabled()
  expect(mock.count('/auth/refresh')).toBe(1)
  await logIn(page, role + '@school.test', mockPassword)
  await expect(page).toHaveURL(new RegExp(`/${role}/dashboard$`))
}

test('admin workflow discovery offers bounded filters and no financial or admissions mutations', async ({ page, mock }) => {
  const calls = []
  const collections = {
    'fee-structures': [{ _id: id, head: 'Tuition', amountPaise: 10000, archived: true }],
    applications: [{ _id: id, studentName: 'Synthetic applicant', status: 'approved', email: 'fixture-only@invalid.test' }],
    invoices: [{ _id: id, head: 'Term invoice', amountPaise: 10000, paid: true, dueDate: '2026-12-20' }],
  }
  await page.route((url) => url.href.startsWith(apiBase + '/admin/') &&
    Object.hasOwn(collections, url.pathname.split('/').at(-1)), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const name = url.pathname.split('/').at(-1)
    calls.push({ name, method: request.method(), query: Object.fromEntries(url.searchParams) })
    const rows = collections[name]
    const pageNumber = Number(url.searchParams.get('page'))
    const total = url.searchParams.has('id') ? 1 : 26
    await route.fulfill({ json: { success: true, data: rows,
      pagination: { page: pageNumber, limit: 25, total, totalPages: Math.ceil(total / 25) } } })
  })
  await login(page, mock)
  await page.getByRole('link', { name: 'Fees and admissions' }).click()
  await page.getByLabel('Visibility').selectOption('archived')
  await page.getByLabel('Search fee head').fill('Tuition')
  await expect.poll(() => calls.some(({ name, query }) => name === 'fee-structures' && query.status === 'archived' && query.q === 'Tuition')).toBe(true)
  await expect(page.getByRole('cell', { name: 'Archived', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Applications', exact: true }).click()
  await page.getByLabel('Application stage').selectOption('approved')
  await expect(page.getByRole('cell', { name: 'Synthetic applicant' })).toBeVisible()
  await expect(page.getByText('fixture-only@invalid.test')).toHaveCount(0)
  await page.getByRole('link', { name: 'Invoices', exact: true }).click()
  await page.getByLabel('Payment state').selectOption('true')
  await page.getByLabel('Due from').fill('2026-12-01')
  await expect(page.getByRole('cell', { name: 'Paid', exact: true })).toBeVisible()
  expect(calls).toContainEqual(expect.objectContaining({ name: 'applications', query: expect.objectContaining({ stage: 'approved' }) }))
  expect(calls).toContainEqual(expect.objectContaining({ name: 'invoices', query: expect.objectContaining({ paid: 'true', dueFrom: '2026-12-01' }) }))
  for (const [kind, name, reference, key] of [
    ['fees', 'fee-structures', 'Session ID', 'sessionId'],
    ['applications', 'applications', 'Class ID', 'classId'],
    ['invoices', 'invoices', 'Application ID', 'applicationId'],
  ]) {
    await page.goto('/admin/workflows/' + kind)
    await page.getByRole('button', { name: 'Next page' }).click()
    await expect(page.getByText('26 items · Page 2 of 2')).toBeVisible()
    const exact = page.getByLabel('Record ID')
    const apply = page.getByRole('button', { name: 'Apply ID filters' })
    const before = calls.length
    await exact.fill('bad-id')
    await apply.click()
    await expect(page.getByRole('alert')).toHaveText('Use a 24-character hexadecimal ID.')
    await expect(page.getByText('26 items · Page 2 of 2')).toBeVisible()
    expect(calls).toHaveLength(before)
    const referenceId = 'b'.repeat(24)
    await page.getByLabel(reference, { exact: true }).fill(referenceId)
    await exact.fill(' ' + id + ' ')
    await apply.click()
    await expect(page.getByText('1 item · Page 1 of 1')).toBeVisible()
    expect(calls.at(-1)).toMatchObject({ name, query: { id, [key]: referenceId, page: '1' } })
    await exact.clear()
    await apply.click()
    await expect(page.getByText('26 items · Page 1 of 2')).toBeVisible()
    expect(calls.at(-1).query).not.toHaveProperty('id')
    expect(calls.at(-1).query[key]).toBe(referenceId)
  }
  expect(calls.every(({ method }) => method === 'GET')).toBe(true)
  await expect(page.getByRole('button', { name: /create|approve|reject|enroll|settle|archive|restore/i })).toHaveCount(0)
})

test('non-admin navigation cannot trigger financial discovery requests', async ({ page, mock }) => {
  let calls = 0
  await page.route(`${apiBase}/admin/**`, (route) => { calls += 1; return route.abort() })
  await login(page, mock, 'teacher')
  await page.goto('/admin/workflows/fees')
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  expect(calls).toBe(0)
})

for (const totalPages of [3, 10000, 10002]) {
  test('Operational Records bounds navigation when the server returns ' + totalPages + ' pages', async ({ page, mock }) => {
    const pages = []
    const total = 25 * totalPages
    const last = Math.min(10000, totalPages)
    await page.route(apiBase + '/admin/fee-structures?*', async (route) => {
      const number = Number(new URL(route.request().url()).searchParams.get('page'))
      pages.push(number)
      await route.fulfill({ json: { success: true, data: [], pagination: { page: number, limit: 25, total, totalPages } } })
    })
    await login(page, mock)
    await page.getByRole('link', { name: 'Fees and admissions' }).click()
    const nav = page.getByRole('navigation', { name: 'Pagination', exact: true })
    await expect(nav).toContainText(total + ' items')
    if (totalPages > last) await expect(nav).toContainText('Only the first 10,000 pages are available')
    await nav.getByRole('button', { name: 'Last page' }).click()
    await expect(nav).toContainText('Page ' + last + ' of ' + totalPages)
    await expect(nav.getByRole('button', { name: 'Next page' })).toBeDisabled()
    await expect(nav.getByRole('button', { name: 'Last page' })).toBeDisabled()
    const numbers = nav.getByRole('button', { name: /^Page \d+$/ })
    await expect(numbers).toHaveText([last - 2, last - 1, last].map(String))
    await numbers.nth(1).click()
    await expect(nav.getByRole('button', { name: 'Previous page' })).toBeEnabled()
    await nav.getByRole('button', { name: 'First page' }).click()
    await expect(nav.getByRole('button', { name: 'Previous page' })).toBeDisabled()
    expect(pages.every((number) => Number.isInteger(number) && number >= 1 && number <= last)).toBe(true)
    expect(pages.slice(-3)).toEqual([last, last - 1, 1])
  })
}
