import { expect, mockPassword, test } from './fixtures/mock-api.js'
import { dashboardHeading, logIn, signInButton } from './helpers/portal.js'

async function expectLayout(page) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => document.documentElement.clientWidth),
  )
  const controlBounds = await page.getByRole('button', { name: /^(Sign in$|Account options for )/ }).boundingBox()
  const viewport = page.viewportSize()
  expect(controlBounds).not.toBeNull()
  expect(controlBounds.x).toBeGreaterThanOrEqual(0)
  expect(controlBounds.x + controlBounds.width).toBeLessThanOrEqual(viewport.width)
}

async function openDashboard(page) {
  await page.goto('/login')
  await expect(signInButton(page)).toBeEnabled()
  await expectLayout(page)
  const email = await page.getByLabel('Email address').boundingBox()
  const password = await page.locator('#portal-password').boundingBox()
  const submit = await signInButton(page).boundingBox()
  expect(email.y + email.height).toBeLessThanOrEqual(password.y)
  expect(password.y + password.height).toBeLessThanOrEqual(submit.y)
  await logIn(page, 'parent@school.test', mockPassword)
  await expect(dashboardHeading(page, 'parent')).toBeVisible()
  await expectLayout(page)
}

for (const viewport of [{ width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  test.describe(`desktop sidebar at ${viewport.width}px`, () => {
    test.use({ viewport })
    test('collapse, hover and focus preview, and preserve preference across reload and breakpoints', async ({ page, mock }) => {
      await openDashboard(page)
      const sidebar = page.locator('aside')
      const link = sidebar.getByRole('link', { name: 'Dashboard' })
      const collapse = page.getByRole('button', { name: 'Collapse sidebar' })
      const expand = page.getByRole('button', { name: 'Expand sidebar' })
      const main = page.getByRole('main')
      const width = async (locator) => (await locator.boundingBox()).width
      await expect.poll(() => width(sidebar)).toBeCloseTo(248, 0)
      await expect(link).toHaveAttribute('aria-current', 'page')
      const expandedMain = await width(main)
      await collapse.press('Enter')
      await expect(expand).toHaveAttribute('aria-expanded', 'false')
      await expect.poll(() => width(sidebar)).toBeCloseTo(68, 0)
      await expect.poll(() => width(main)).toBeGreaterThan(expandedMain)
      await expect(link).toHaveAttribute('aria-current', 'page')
      const preview = sidebar.locator('nav').locator('..')
      const collapsedMain = await width(main)
      await sidebar.getByRole('navigation').hover()
      await expect.poll(() => width(preview)).toBeCloseTo(248, 0)
      expect(await width(main)).toBe(collapsedMain)
      await main.hover({ position: { x: 250, y: 80 } })
      await expand.press('Tab')
      await expect(link).toBeFocused()
      await expect.poll(() => width(preview)).toBeCloseTo(248, 0)
      await link.press('Escape')
      await expect(expand).toBeFocused()
      await expect.poll(() => width(preview)).toBeCloseTo(68, 0)
      await expand.press('Tab')
      await link.press('Enter')
      await expect.poll(() => width(preview)).toBeCloseTo(68, 0)
      await expectLayout(page)

      await page.reload()
      await expect(expand).toBeVisible()
      expect(mock.count('/auth/refresh')).toBe(2)
      await page.setViewportSize({ width: 375, height: 812 })
      await expect(sidebar).toBeHidden()
      await expect(page.getByRole('button', { name: 'Open navigation' })).toBeVisible()
      await page.setViewportSize(viewport)
      await expect(expand).toBeVisible()
      await expand.click()
      await expect(collapse).toHaveAttribute('aria-expanded', 'true')
      await expect.poll(() => width(sidebar)).toBeCloseTo(248, 0)
    })
  })
}

test.describe('mobile navigation at 375px', () => {
  test.use({ viewport: { width: 375, height: 812 }, reducedMotion: 'reduce' })

  test('modal drawer closes with Escape, backdrop and navigation and restores focus', async ({ page, mock }) => {
    await openDashboard(page)
    expect(mock.count('/auth/login')).toBe(1)
    await expect(page.locator('aside')).toBeHidden()
    const toggle = page.getByRole('button', { name: 'Open navigation' })
    const drawer = page.getByRole('dialog', { name: 'Navigation' })
    const close = drawer.getByRole('button', { name: 'Close navigation' })
    const dashboard = drawer.getByRole('link', { name: 'Dashboard' })

    await toggle.press('Enter')
    await expect(drawer).toBeVisible()
    await expect(close).toBeFocused()
    await expect(dashboard).toHaveAttribute('aria-current', 'page')
    await close.press('Tab')
    await expect(dashboard).toBeFocused()
    await dashboard.press('Escape')
    await expect(drawer).toBeHidden()
    await expect(toggle).toBeFocused()

    await toggle.click()
    await expect(drawer).toBeVisible()
    await drawer.click({ position: { x: 360, y: 400 } })
    await expect(drawer).toBeHidden()
    await expect(toggle).toBeFocused()

    await toggle.click()
    await dashboard.click()
    await expect(drawer).toBeHidden()
    await expect(toggle).toBeFocused()
    await expectLayout(page)
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)
    await expect(page.locator('dialog')).toHaveCSS('animation-name', 'none')
    await expect(page.locator('dialog')).toHaveCSS('transition-duration', '0s')
  })
})
