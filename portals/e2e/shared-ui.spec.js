import { expect, test } from './fixtures/mock-api.js'

test.beforeEach(async ({ page, mock }) => {
  await page.goto('/__dev/ui')
  await expect(page.getByRole('heading', { name: 'Shared UI showcase' })).toBeVisible()
  expect(mock.calls).toEqual([])
})

test.afterEach(async ({ mock }) => {
  expect(mock.calls).toEqual([])
})

test('controlled form associates validations and blocks disabled and loading actions', async ({ page }) => {
  const input = page.getByLabel('Class name')
  const select = page.getByLabel('Year group')
  const submit = page.getByRole('button', { name: 'Validate example' })

  await expect(page.getByRole('button', { name: 'Search examples' })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Unavailable button' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Saving example' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Saving example' })).toHaveAttribute('aria-busy', 'true')

  await submit.click()
  await expect(input).toHaveAccessibleDescription('Use a short name for the class. Enter a class name.')
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await expect(select).toHaveAccessibleDescription('Select a year group.')
  await input.fill('Sample class')
  await select.selectOption('7')
  await expect(input).toHaveValue('Sample class')
  await expect(select).toHaveValue('7')
  await expect(input).not.toHaveAttribute('aria-invalid', 'true')
  await submit.click()
  await expect(page.getByRole('status').filter({ hasText: 'Example form validated.' })).toHaveCount(1)
})

test('native dialogs focus fields, keep background inert, restore focus and enforce dismissal policy', async ({ page }) => {
  const open = page.getByRole('button', { name: 'Open draft dialog' })
  const dialog = page.getByRole('dialog', { name: 'Edit example draft' })
  const draft = dialog.getByRole('textbox', { name: 'Draft title' })
  await open.press('Enter')
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAccessibleDescription('This example does not save changes.')
  await expect(draft).toBeFocused()
  await expect(page.locator('body')).toHaveCSS('overflow', 'hidden')
  const focusedBackground = await page.getByRole('button', { name: 'Open confirmation' }).evaluate((button) => {
    button.focus()
    return document.activeElement === button
  })
  expect(focusedBackground).toBe(false)
  await expect(draft).toBeFocused()
  await draft.press('Tab')
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await draft.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(open).toBeFocused()
  await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden')

  await open.click()
  await expect(dialog).toBeVisible()
  await page.mouse.click(1, 1)
  await expect(dialog).toBeHidden()
  await expect(open).toBeFocused()

  const confirm = page.getByRole('button', { name: 'Open confirmation' })
  await confirm.click()
  const sensitive = page.getByRole('dialog', { name: 'Confirm example action' })
  await expect(sensitive).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sensitive).toBeVisible()
  await page.mouse.click(1, 1)
  await expect(sensitive).toBeVisible()
  await sensitive.getByRole('button', { name: 'Cancel' }).click()
  await expect(sensitive).toBeHidden()
  await expect(confirm).toBeFocused()
})

test('notification queue announces types, dismisses manually and removes expired entries', async ({ page }) => {
  await page.clock.install()
  const notices = page.getByRole('list', { name: 'Notifications' })
  await page.getByRole('button', { name: 'Show success' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Draft saved in this example.' })).toHaveCount(1)
  await page.getByRole('button', { name: 'Show error' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'The example action could not finish.' })).toHaveCount(1)
  await page.getByRole('button', { name: 'Show persistent warning' }).click()
  await notices.getByRole('button', { name: 'Dismiss error notification' }).click()
  await expect(notices).not.toContainText('could not finish')
  await page.getByRole('button', { name: 'Show information' }).click()
  await expect(notices).toContainText('This is an example update.')
  await page.clock.fastForward(5000)
  await expect(notices.getByRole('listitem')).toHaveCount(1)
  await expect(notices).toContainText('Review this example before continuing.')
  for (let index = 0; index < 5; index += 1) await page.getByRole('button', { name: 'Show information' }).click()
  await expect(notices.getByRole('listitem')).toHaveCount(4)
  await page.clock.fastForward(5000)
  await expect(notices).toHaveCount(0)
})

test('consumer controls table pagination, size, loading and empty results', async ({ page }) => {
  const table = page.getByRole('table', { name: 'Example class list' })
  const nav = page.getByRole('navigation', { name: 'Pagination' })
  const previous = nav.getByRole('button', { name: 'Previous page' })
  const next = nav.getByRole('button', { name: 'Next page' })

  await expect(previous).toBeDisabled()
  await expect(table.getByRole('rowheader', { name: 'Mathematics' })).toBeVisible()
  await expect(table.getByRole('button', { name: 'Preview Mathematics' })).toBeVisible()
  await next.click()
  await expect(nav).toContainText('Page 2 of 2')
  await expect(table.getByRole('rowheader', { name: 'Science' })).toBeVisible()
  await expect(table.getByRole('rowheader', { name: 'Mathematics' })).toHaveCount(0)
  await expect(next).toBeDisabled()
  await previous.click()
  await expect(nav).toContainText('Page 1 of 2')

  await nav.getByLabel('Rows per page').selectOption('4')
  await expect(table.getByRole('rowheader')).toHaveCount(4)
  await expect(next).toBeDisabled()
  await page.getByLabel('Table state').selectOption('loading')
  await expect(table).toHaveAttribute('aria-busy', 'true')
  await expect(table.getByRole('status')).toHaveText('Loading rows…')
  await page.getByLabel('Table state').selectOption('empty')
  await expect(table.getByRole('heading', { name: 'No classes in this example' })).toBeVisible()
  await expect(nav).toContainText('0 items · Page 0 of 0')
  await expect(previous).toBeDisabled()
  await expect(next).toBeDisabled()
  await expect(page.getByRole('article').filter({ hasText: 'Example classes' })).toContainText('4')
  await expect(page.getByRole('article').filter({ hasText: 'Example timetable' })).toHaveAttribute('aria-busy', 'true')

  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('list', { name: 'Notifications' })).toContainText('Example retry requested.')
})

for (const viewport of [{ width: 375, height: 812 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  test.describe(`shared UI at ${viewport.width}px`, () => {
    test.use({ viewport, reducedMotion: 'reduce' })

    test('contains table overflow, keeps form controls visible and honors reduced motion', async ({ page }) => {
      const { width, scrollWidth } = await page.evaluate(() => ({
        width: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }))
      expect(scrollWidth).toBeLessThanOrEqual(width)
      const region = page.getByRole('region', { name: 'Example class list' })
      await expect(region).toHaveCSS('overflow-x', 'auto')
      const regionSize = await region.evaluate((element) => ({
        width: element.clientWidth, scrollWidth: element.scrollWidth,
      }))
      if (viewport.width === 375) expect(regionSize.scrollWidth).toBeGreaterThan(regionSize.width)

      const input = page.getByLabel('Class name')
      await input.press('Tab')
      await expect(page.getByLabel('Year group')).toBeFocused()
      const bounds = await input.boundingBox()
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width)
      await expect(page.getByRole('status').filter({ hasText: 'Loading the example roster' }).locator('svg'))
        .toHaveCSS('animation-name', 'none')
    })
  })
}
