import { apiBase } from '../../../../e2e/helpers/portal.js'
import { workflowFixtures as f, workflowFailure, workflowSuccess } from './response-fixtures.js'
import { test, expect, openWorkflow, expectNoPageOverflow } from './workflow-mock.js'

const dayRegion = (page, day) => page.getByRole('region', { name: `Day ${day} timetable`, exact: true }).and(page.locator('[tabindex="0"]'))
const daySection = (page, day) => page.getByRole('region', { name: `Day ${day}`, exact: true })

test('renders current timetable by numbered day and period with academic names and rooms', async ({ page, workflow }) => {
  await openWorkflow(page, workflow, 'timetable')
  const first = dayRegion(page, 1)
  await expect(first).toHaveCount(1)
  await expect(first.getByRole('rowheader')).toHaveText(['Period 1', 'Period 4'])
  const scienceRow = first.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Period 1', exact: true }) })
  await expect(scienceRow).toHaveCount(1)
  await expect(scienceRow.getByRole('cell', { name: f.classNames[0].name, exact: true })).toBeVisible()
  await expect(scienceRow.getByRole('cell', { name: f.cedar.name, exact: true })).toBeVisible()
  await expect(scienceRow.getByRole('cell', { name: f.science.name, exact: true })).toBeVisible()
  await expect(scienceRow.getByRole('cell', { name: 'Example Room A', exact: true })).toBeVisible()
  await expect(dayRegion(page, 3).getByRole('cell', { name: 'Example Room B', exact: true })).toBeVisible()
  await expect(daySection(page, 2).getByRole('heading', { name: 'No scheduled periods', exact: true })).toBeVisible()
  for (let day = 1; day <= 6; day++) await expect(daySection(page, day)).toHaveCount(1)
  await page.getByRole('link', { name: 'Jump to Day 3' }).press('Enter')
  await expect(daySection(page, 3).getByRole('heading', { name: 'Day 3', exact: true })).toBeFocused()
  const [request] = workflow.calls.filter((call) => call.key === 'timetable')
  expect(request).toMatchObject({ method: 'GET', path: '/teacher/timetable', query: {} })
  expect(workflow.count('timetable')).toBe(1)
})

test('retains separate entries and permits safe label lookup failure', async ({ page, workflow }) => {
  workflow.replies.classNames = workflowFailure(500, 'INTERNAL')
  workflow.replies.timetable = workflowSuccess([...f.timetable, { ...f.timetable[2], _id: f.sessionId, room: 'Example Additional Room' }])
  await openWorkflow(page, workflow, 'timetable')
  await expect(dayRegion(page, 1).getByRole('rowheader')).toHaveText(['Period 1', 'Period 1', 'Period 4'])
  await expect(dayRegion(page, 1).getByRole('cell', { name: 'Example Additional Room', exact: true })).toBeVisible()
  await expect(dayRegion(page, 1).getByRole('cell', { name: `Class ID: ${f.classId}`, exact: true })).toHaveCount(3)
  await expect(page.getByText('Class names are unavailable.', { exact: true })).toBeVisible()
  workflow.replies.classNames = workflowSuccess(f.classNames)
  await page.getByRole('button', { name: 'Retry class names', exact: true }).click()
  await expect(dayRegion(page, 1).getByRole('cell', { name: f.classNames[0].name, exact: true })).toHaveCount(3)
  expect(workflow.count('timetable')).toBe(1)
})

test('shows a successful empty timetable', async ({ page, workflow }) => {
  workflow.replies.timetable = workflowSuccess([])
  await openWorkflow(page, workflow, 'timetable')
  await expect(page.getByRole('heading', { name: 'No timetable entries', exact: true })).toBeVisible()
  await expect(dayRegion(page, 1)).toHaveCount(0)
})

test('handles malformed timetable response and retries safely', async ({ page, workflow }) => {
  workflow.replies.timetable = workflowSuccess([{ ...f.timetable[0], day: 7 }])
  await openWorkflow(page, workflow, 'timetable')
  await expect(page.getByText('The service returned unexpected data. Try again.')).toBeVisible()
  await expect(dayRegion(page, 1)).toHaveCount(0)
  workflow.replies.timetable = workflowSuccess(f.timetable)
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(dayRegion(page, 1).getByRole('cell', { name: 'Example Room A', exact: true })).toBeVisible()
  expect(workflow.count('timetable')).toBe(2)
})

test('handles a timetable network failure and retry without reloading other reads', async ({ page, workflow }) => {
  workflow.replies.timetable = 'network-failure'
  await openWorkflow(page, workflow, 'timetable')
  await expect(page.getByText('Check your connection and try again.')).toBeVisible()
  await expect.poll(() => workflow.count('classes')).toBe(2)
  await Promise.all(workflow.calls.filter((call) => call.key === 'classes').map((call) => call.settled))
  const allocations = workflow.count('classes')
  workflow.replies.timetable = workflowSuccess(f.timetable)
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(dayRegion(page, 1).getByRole('cell', { name: f.science.name, exact: true })).toBeVisible()
  expect(workflow.count('timetable')).toBe(2)
  expect(workflow.count('classes')).toBe(allocations)
})

test('cancels a delayed timetable on leaving and displays a newer schedule on return', async ({ page, workflow }) => {
  const hold = workflow.hold(workflowSuccess(f.timetable))
  workflow.replies.timetable = hold.reply
  try {
    await openWorkflow(page, workflow, 'timetable')
    const call = await hold.started
    await expect(page.getByText('Loading timetable…')).toBeVisible()
    await Promise.all([
      page.waitForEvent('requestfailed', { predicate: (request) => request.method() === 'GET' && request.url() === apiBase + '/teacher/timetable' }),
      page.getByRole('link', { name: 'My Classes', exact: true }).click(),
    ])
    await expect(page.getByRole('heading', { name: 'My Classes', exact: true })).toBeVisible()
    workflow.replies.timetable = workflowSuccess([{ ...f.timetable[0], room: 'Example New Room' }])
    await page.getByRole('link', { name: 'Timetable', exact: true }).click()
    await expect(dayRegion(page, 3).getByRole('cell', { name: 'Example New Room', exact: true })).toBeVisible()
    hold.release()
    await call.settled
    await expect(dayRegion(page, 3).getByRole('cell', { name: 'Example New Room', exact: true })).toBeVisible()
    await expect(page.getByRole('cell', { name: 'Example Room A', exact: true })).toHaveCount(0)
    expect(workflow.count('timetable')).toBe(2)
  } finally { hold.release() }
})

for (const width of [320, 768, 1440]) {
  test(`weekly timetable groups remain accessible at ${width}px`, async ({ page, workflow }) => {
    await page.setViewportSize({ width, height: 900 })
    await openWorkflow(page, workflow, 'timetable')
    const region = dayRegion(page, 1)
    await expect(region.getByRole('cell', { name: 'Example Room A', exact: true })).toBeVisible()
    await expect(region).toHaveCount(1)
    await region.focus()
    await expect(region).toBeFocused()
    await expectNoPageOverflow(page)
    const emptyDay = daySection(page, 2)
    await expect(emptyDay.getByText('There are no teaching periods for this day.', { exact: true })).toBeVisible()
    await expect(emptyDay.getByRole('table')).toHaveCount(0)
    expect(await emptyDay.evaluate((section) => section.scrollWidth <= section.clientWidth)).toBe(true)
    if (width === 320) {
      await region.getByRole('table').evaluate((table) => { table.style.minWidth = '44rem' })
      expect(await region.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
      await page.keyboard.press('ArrowRight')
      await expect.poll(() => region.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
      await expectNoPageOverflow(page)
    }
  })
}
