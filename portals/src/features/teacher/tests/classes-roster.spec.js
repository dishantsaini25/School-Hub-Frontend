import { mockPassword } from '../../../../e2e/fixtures/mock-api.js'
import { dashboardHeading, logIn } from '../../../../e2e/helpers/portal.js'
import { workflowFailure, workflowFixtures as f } from './response-fixtures.js'
import { expect, test } from './workflow-mock.js'

for (const width of [320, 768, 1440]) {
  test(`allocated roster layout and authorization at ${width}px`, async ({ page, workflow }, testInfo) => {
    const [firstClass, secondClass] = f.classNames
    workflow.state.allocations = f.allocations.map((row) => row.sectionId._id === f.birch._id
      ? { ...row, sectionId: { ...row.sectionId, name: f.cedar.name } } : row)
    const readRoster = workflow.replies.roster
    const held = workflow.hold((call) => readRoster(call))
    workflow.replies.roster = held.reply
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/login')
    await logIn(page, 'teacher@school.test', mockPassword)
    await expect(dashboardHeading(page, 'teacher')).toBeVisible()
    await page.goto('/teacher/classes')
    const choice = page.getByRole('combobox', { name: 'Roster allocation' })
    const roster = page.getByRole('region', { name: 'Allocated student roster' }).and(page.locator('[tabindex="0"]'))
    const choose = async (label) => {
      await choice.fill(label)
      await expect(page.getByRole('option')).toHaveCount(1)
      await choice.press('ArrowDown')
      await choice.press('Enter')
    }
    const capture = async (state, target) => {
      await expect(target).toBeVisible()
      expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
      await target.scrollIntoViewIfNeeded()
      await page.screenshot({ path: testInfo.outputPath(`${state}.png`) })
    }

    await choice.fill(f.cedar.name)
    await expect(page.getByRole('option', { name: `${firstClass.name} · ${f.cedar.name} · ${f.science.name}` })).toBeVisible()
    await expect(page.getByRole('option', { name: `${secondClass.name} · ${f.cedar.name} · ${f.history.name}` })).toBeVisible()
    await choose(secondClass.name)
    await held.started
    await capture('loading', roster.getByText('Loading rows…'))
    expect(workflow.calls.filter(({ key }) => key === 'roster').map(({ path, query }) => ({ path, query })))
      .toEqual([{ path: `/teacher/classes/${f.otherClassId}/students`, query: { sectionId: f.birch._id, subjectId: f.history._id } }])
    held.release()
    await roster.focus()
    await expect(roster).toBeFocused()
    await capture('populated', roster.getByRole('rowheader', { name: f.students[2].name }))
    await expect(roster.getByText(f.students[2].code)).toBeVisible()
    await expect(roster.getByText(f.students[0].name)).toHaveCount(0)
    await page.getByRole('searchbox', { name: 'Find a student' }).fill('nobody')
    await expect(roster.getByRole('heading', { name: 'No matching students' })).toBeVisible()
    expect(workflow.count('roster')).toBe(1)

    workflow.state.rosters[f.maple._id] = []
    workflow.replies.roster = readRoster
    await choose(f.maple.name)
    await capture('empty', roster.getByRole('heading', { name: 'No eligible students' }))
    await expect(page.getByText(f.students[2].name)).toHaveCount(0)
    workflow.replies.roster = workflowFailure(403, 'FORBIDDEN')
    await choose(f.mathematics.name)
    await capture('error', page.getByRole('heading', { name: 'Access denied', exact: true }))
    await expect(roster).toHaveCount(0)
    await expect(page.getByText(f.students[2].name)).toHaveCount(0)
  })
}
