import { expect, mockPassword, test } from './fixtures/mock-api.js'
import { dashboardHeading, logIn, roles, signInButton } from './helpers/portal.js'

for (const path of ['/not-a-page', '/teacher/not-a-page']) {
  test(`direct public entry ${path} does not restore a session`, async ({ page, mock }) => {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
    expect(mock.calls).toEqual([])
  })
}

for (const role of roles) {
  test(`${role} opens the guarded dashboard with the shared shell`, async ({ page, mock }) => {
    await page.goto(`/${role}/dashboard`)
    await expect(page).toHaveURL(/\/login$/)
    await expect(signInButton(page)).toBeEnabled()
    await logIn(page, `${role}@school.test`, mockPassword)
    await expect(dashboardHeading(page, role)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
    expect(mock.count('/auth/me')).toBe(1)
  })
}

test('the original navigation sequence preserves identity without refreshing on public routes', async ({ page, mock }) => {
  await page.goto('/login')
  await logIn(page, 'admin@school.test', mockPassword)
  await expect(dashboardHeading(page, 'admin')).toBeVisible()
  await page.goto('/login')
  await expect(dashboardHeading(page, 'admin')).toBeVisible()
  await page.goto('/teacher/dashboard')
  await expect(page).toHaveURL(/\/forbidden$/)
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  await expect(dashboardHeading(page, 'teacher')).toHaveCount(0)
  const refreshes = mock.count('/auth/refresh')
  const notFound = page.getByRole('heading', { name: 'Page not found' })
  await page.goto('/teacher/not-a-page')
  await expect(notFound).toBeVisible()
  await page.goto('/not-a-page')
  await expect(notFound).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/teacher\/not-a-page$/)
  await expect(notFound).toBeVisible()
  await page.goForward()
  await expect(page).toHaveURL(/\/not-a-page$/)
  await expect(notFound).toBeVisible()
  expect(mock.count('/auth/refresh')).toBe(refreshes)
  // Follow the app link so this last transition is a BrowserRouter SPA navigation.
  await page.getByRole('link', { name: 'Go to the portal' }).click()
  await expect(dashboardHeading(page, 'admin')).toBeVisible()
  expect(mock.count('/auth/refresh')).toBe(refreshes + 1)
  await expect(page.getByText('Session recovery required')).toHaveCount(0)
})
