import { parentEmails } from '../../../../e2e/fixtures/dashboard-data.js'
import { expect, mockPassword, test } from '../../../../e2e/fixtures/mock-api.js'
import { dashboardHeading, logIn, signOut } from '../../../../e2e/helpers/portal.js'

const profile = (page) => page.getByRole('region', { name: 'Parent profile' })

async function signIn(page, email) {
  if (new URL(page.url()).pathname !== '/login') await page.goto('/login')
  await logIn(page, email, mockPassword)
  await expect(dashboardHeading(page, 'parent')).toBeVisible()
}

async function openProfile(page) {
  await page.getByRole('link', { name: 'Profile', exact: true }).click()
  await expect(page).toHaveURL(/\/parent\/profile$/)
  await expect(profile(page)).toBeVisible()
  return profile(page)
}

test('Parent profile shows only verified display fields without another identity read', async ({ page, mock }) => {
  const user = mock.parent.users[parentEmails.primary]
  const extra = {
    email: 'synthetic-private-contact@example.invalid', phone: 'synthetic-private-phone', code: 'synthetic-office-code',
    passwordHash: 'synthetic-internal-hash', tokenHash: 'synthetic-internal-token', archiveReason: 'synthetic-internal-note',
  }
  Object.assign(user, extra)
  await signIn(page, parentEmails.primary)
  const identityReads = mock.count('/auth/me')
  const section = await openProfile(page)

  await expect(section.locator('dt')).toHaveText(['Name', 'Role'])
  await expect(section.locator('dd')).toHaveText([user.name, 'parent'])
  for (const value of [user._id, ...Object.values(extra)]) await expect(section).not.toContainText(value)
  await expect(section.getByRole('button')).toHaveCount(0)
  await expect(section.getByRole('textbox')).toHaveCount(0)
  expect(mock.count('/auth/me')).toBe(identityReads)
})

test('Parent profile works without optional identity fields or linked children', async ({ page, mock }) => {
  await signIn(page, parentEmails.empty)
  await expect(page.getByRole('heading', { name: 'No linked children' })).toBeVisible()
  const linkedReads = mock.count('/parent/children')
  const section = await openProfile(page)

  await expect(section.locator('dt')).toHaveText(['Name', 'Role'])
  await expect(section.locator('dd')).toHaveText(['Mock empty parent', 'parent'])
  expect(mock.count('/parent/children')).toBe(linkedReads)
})

for (const [label, email] of [['an account switch', parentEmails.other], ['a same-account session reset', parentEmails.primary]]) {
  test('Parent profile uses the current verified identity after ' + label, async ({ page, mock }) => {
    const first = mock.parent.users[parentEmails.primary].name
    await signIn(page, parentEmails.primary)
    await expect((await openProfile(page)).locator('dd').first()).toHaveText(first)
    await signOut(page)
    await expect(page).toHaveURL(/\/login$/)
    await expect(profile(page)).toHaveCount(0)

    const next = mock.parent.users[email]
    if (email === parentEmails.primary) next.name = 'Updated synthetic parent'
    await signIn(page, email)
    const section = await openProfile(page)
    await expect(section.locator('dd')).toHaveText([next.name, 'parent'])
    await expect(section.getByText(first, { exact: true })).toHaveCount(0)
  })
}

test('signed-out visitors and callers with another role cannot open Parent profile', async ({ page, mock }) => {
  await page.goto('/parent/profile')
  await expect(page).toHaveURL(/\/login$/)
  await expect(profile(page)).toHaveCount(0)
  await logIn(page, 'teacher@school.test', mockPassword)
  await expect(dashboardHeading(page, 'teacher')).toBeVisible()
  await page.goto('/parent/profile')
  await expect(page).toHaveURL(/\/forbidden$/)
  await expect(profile(page)).toHaveCount(0)
  expect(mock.count('/auth/login')).toBe(1)
})
