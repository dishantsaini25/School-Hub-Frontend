import { expect, mockPassword, test } from './fixtures/mock-api.js'
import { dashboardHeading, logIn } from './helpers/portal.js'

test('administrator academic links distinguish guarded master lists from API-free placeholders', async ({ page, mock }) => {
  await page.goto('/admin/academics/sessions')
  await expect(page).toHaveURL(/\/login$/)
  await logIn(page, 'admin@school.test', mockPassword)
  await expect(dashboardHeading(page, 'admin')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Recent activity' })).toBeVisible()
  const navigation = page.getByRole('navigation', { name: 'Administrator navigation' })
  await expect(navigation.getByRole('link')).toHaveCount(11)
  await expect(navigation.getByRole('link', { name: 'Accounts' })).toHaveAttribute('href', '/admin/users')
  await expect(navigation.getByRole('link', { name: 'Parent links' })).toHaveAttribute('href', '/admin/parent-links')

  const masters = [
    ['Sessions', 'sessions', 'Academic sessions', '2026–2027', ['sessions'], ['Current session']],
    ['Classes', 'classes', 'Classes', 'Grade 7', ['classes'], []],
    ['Sections', 'sections', 'Sections', 'Section A', ['sections', 'sessions', 'classes', 'teachers'], ['Grade 7', '2026–2027', 'Account 03']],
    ['Subjects', 'subjects', 'Subjects', 'Mathematics', ['subjects', 'classes'], ['MATH7', 'Grade 7']],
  ]
  for (const [label, slug, heading, record, scopes, cells] of masters) {
    const before = mock.calls.length
    const link = navigation.getByRole('link', { name: label, exact: true })
    await link.click()
    await expect(page).toHaveURL('/admin/academics/' + slug)
    await expect(link).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
    const row = page.getByRole('table', { name: heading + ' list' }).getByRole('row').filter({
      has: page.getByRole('rowheader', { name: record, exact: true }),
    })
    await expect(row).toBeVisible()
    for (const cell of cells) await expect(row.getByRole('cell', { name: cell, exact: true })).toBeVisible()

    const reads = mock.calls.slice(before)
    const endpoints = scopes.map((scope) => '/admin/' + scope)
    expect(new Set(reads)).toEqual(new Set(endpoints))
    // StrictMode can issue an additional cancelled read on mount.
    for (const endpoint of endpoints) expect(reads.filter((read) => read === endpoint).length).toBeLessThanOrEqual(2)
  }

  const calls = mock.calls.length
  const placeholders = [
    ['Enrollments', 'enrollments'], ['Allocations', 'allocations'], ['Timetables', 'timetables'], ['Exams', 'exams'],
  ]
  for (const [label, slug] of placeholders) {
    const link = navigation.getByRole('link', { name: label, exact: true })
    await link.click()
    await expect(page).toHaveURL('/admin/academics/' + slug)
    await expect(link).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('heading', { name: label })).toBeVisible()
    await expect(page.getByText('Coming Soon')).toBeVisible()
  }
  expect(mock.calls).toHaveLength(calls)
  await page.goto('/admin/academics/unknown')
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
})

test('admin academic references reject a signed-in parent', async ({ page, mock }) => {
  await page.goto('/login')
  await logIn(page, 'parent@school.test', mockPassword)
  await expect(dashboardHeading(page, 'parent')).toBeVisible()
  await page.goto('/admin/academics/classes')
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  await expect(page.getByText('Coming Soon')).toHaveCount(0)
  expect(mock.calls.filter((call) => call.startsWith('/admin/'))).toEqual([])
})
