import { expect, mockPassword, test } from './fixtures/mock-api.js'
import { dashboardHeading, logIn } from './helpers/portal.js'

test('administrator academic links navigate to guarded, API-free placeholders', async ({ page, mock }) => {
  await page.goto('/admin/academics/sessions')
  await expect(page).toHaveURL(/\/login$/)
  await logIn(page, 'admin@school.test', mockPassword)
  await expect(dashboardHeading(page, 'admin')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Recent activity' })).toBeVisible()
  const calls = mock.calls.length
  const navigation = page.getByRole('navigation', { name: 'Administrator navigation' })
  await expect(navigation.getByRole('link')).toHaveCount(11)
  await expect(navigation.getByRole('link', { name: 'Accounts' })).toHaveAttribute('href', '/admin/users')
  await expect(navigation.getByRole('link', { name: 'Parent links' })).toHaveAttribute('href', '/admin/parent-links')

  const academics = [
    ['Sessions', 'sessions'], ['Classes', 'classes'], ['Sections', 'sections'], ['Subjects', 'subjects'],
    ['Enrollments', 'enrollments'], ['Allocations', 'allocations'], ['Timetables', 'timetables'], ['Exams', 'exams'],
  ]
  for (const [label, slug] of academics) {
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
