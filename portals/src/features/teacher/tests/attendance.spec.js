import { signOut, apiBase, dashboardHeading, logIn } from '../../../../e2e/helpers/portal.js'
import { mockPassword } from '../../../../e2e/fixtures/mock-api.js'
import { workflowFixtures as f, workflowFailure, workflowSuccess } from './response-fixtures.js'
import { test, expect, fixtureScope, openWorkflow, expectNoPageOverflow } from './workflow-mock.js'

const label = (page, name) => name === 'Attendance date' ? page.getByLabel(/^Attendance date\s*\*?$/) : page.getByRole('combobox', { name, exact: true })
const save = (page) => page.getByRole('button', { name: 'Save attendance', exact: true })
const acknowledge = (page) => page.getByRole('button', { name: 'Acknowledge retry risk', exact: true })
const student = (page, index) => page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: f.students[index].name, exact: true }) })
const status = (page, index) => student(page, index).getByRole('combobox')
const rosterRegion = (page) => page.getByRole('region', { name: 'Student attendance marking', exact: true }).and(page.locator('[tabindex="0"]'))

async function selectSlot(page, scope = fixtureScope) {
  await label(page, 'Class').selectOption(scope.classId)
  await label(page, 'Section').selectOption(scope.sectionId)
  await label(page, 'Subject').selectOption(scope.subjectId)
  await label(page, 'Attendance date').fill(scope.date)
  await label(page, 'Period').selectOption(String(scope.period))
}

async function openRoster(page, workflow) {
  await openWorkflow(page, workflow, 'attendance')
  await selectSlot(page)
  await expect(student(page, 0)).toBeVisible()
  await expect(student(page, 1)).toBeVisible()
}

function rosterCancellation(page) {
  return page.waitForEvent('requestfailed', {
    predicate: (request) => request.method() === 'GET' && request.url().startsWith(apiBase + '/teacher/classes/') && new URL(request.url()).pathname.endsWith('/students'),
  })
}

test('selects only authorized dependent options and uses exact roster query', async ({ page, workflow }) => {
  await openWorkflow(page, workflow, 'attendance')
  await expect(label(page, 'Attendance mode').locator('option')).toHaveText(['Subject attendance', 'Daily attendance'])
  await expect(label(page, 'Section')).toBeDisabled()
  await expect(label(page, 'Subject')).toBeDisabled()
  await label(page, 'Class').selectOption(f.classId)
  await expect(label(page, 'Section').locator('option')).toHaveCount(3)
  await label(page, 'Section').selectOption(f.cedar._id)
  await expect(label(page, 'Subject').locator('option')).toHaveCount(3)
  await label(page, 'Subject').selectOption(f.mathematics._id)
  await label(page, 'Section').selectOption(f.maple._id)
  await expect(label(page, 'Subject')).toHaveValue('')
  await expect(label(page, 'Subject').locator('option')).toHaveCount(2)
  await label(page, 'Class').selectOption(f.otherClassId)
  await expect(label(page, 'Section')).toHaveValue('')
  await expect(label(page, 'Subject')).toHaveValue('')
  await expect(label(page, 'Section').locator('option')).toHaveCount(2)
  await label(page, 'Section').selectOption(f.birch._id)
  await label(page, 'Subject').selectOption(f.history._id)
  await label(page, 'Attendance date').fill(fixtureScope.date)
  await label(page, 'Period').selectOption('2')
  await expect(student(page, 2)).toBeVisible()
  const call = workflow.calls.find((row) => row.key === 'roster')
  expect(call.path).toBe(`/teacher/classes/${f.otherClassId}/students`)
  expect(call.query).toEqual({ sectionId: f.birch._id, subjectId: f.history._id })
  expect(workflow.count('roster')).toBe(1)
  expect(workflow.count('attendance')).toBe(1)
  await expect(label(page, 'Period').locator('option[value="0"]')).toHaveCount(0)
})

const dailyScope = { ...fixtureScope, subjectId: undefined, period: 0 }

test('filters the attendance roster without dropping marked students from the batch', async ({ page, workflow }) => {
  await openRoster(page, workflow)
  await status(page, 0).selectOption('present')
  const search = page.getByRole('searchbox', { name: 'Find a student' })
  await search.fill(f.students[1].code)
  await expect(student(page, 0)).toHaveCount(0)
  await status(page, 1).selectOption('late')
  await expect(page.getByText('The batch includes selected entries hidden by the search.')).toBeVisible()
  await save(page).click()
  await expect(student(page, 1)).toContainText('Late (recorded)')
  await search.clear()
  await expect(student(page, 0)).toContainText('Present (recorded)')
  expect(workflow.calls.filter(({ key }) => key === 'bulk').map(({ body }) => body.entries)).toEqual([[
    { studentId: f.students[0]._id, status: 'present' }, { studentId: f.students[1]._id, status: 'late' },
  ]])
})

async function selectDaily(page) {
  await label(page, 'Attendance mode').selectOption('daily')
  await label(page, 'Class').selectOption(dailyScope.classId)
  await label(page, 'Section').selectOption(dailyScope.sectionId)
  await label(page, 'Attendance date').fill(dailyScope.date)
}

test('a class-teacher-only user marks daily attendance without a subject or period selector', async ({ page, workflow }) => {
  await openWorkflow(page, workflow, 'attendance', () => { workflow.state.allocations = [] })
  await expect(page.getByRole('heading', { name: 'No authorized subject allocations' })).toBeVisible()
  await selectDaily(page)
  await expect(label(page, 'Subject')).toHaveCount(0)
  await expect(label(page, 'Period')).toHaveCount(0)
  await expect(student(page, 0)).toBeVisible()
  expect(workflow.calls.find(({ key }) => key === 'classTeacherSections').path).toBe('/teacher/class-teacher-sections')
  expect(workflow.calls.find(({ key }) => key === 'roster').query).toEqual({ sectionId: dailyScope.sectionId, mode: 'daily' })
  await status(page, 0).selectOption('late')
  await save(page).click()
  await expect(student(page, 0)).toContainText('Late (recorded)')
  expect(workflow.calls.find(({ key }) => key === 'bulk').body).toEqual({
    sectionId: dailyScope.sectionId, date: dailyScope.date, period: 0,
    entries: [{ studentId: f.students[0]._id, status: 'late' }],
  })
  expect(workflow.count('bulk')).toBe(1)
})

test('subject-only and empty authority collections stay distinct from service errors', async ({ page, workflow }) => {
  await openWorkflow(page, workflow, 'attendance', () => { workflow.state.dailySections = [] })
  await label(page, 'Attendance mode').selectOption('daily')
  await expect(page.getByRole('heading', { name: 'No class-teacher sections' })).toBeVisible()
  expect(workflow.count('roster')).toBe(0)
  await label(page, 'Attendance mode').selectOption('subject')
  await selectSlot(page)
  await expect(student(page, 0)).toBeVisible()
})

test('a teacher with neither authority can switch between empty modes without a roster request', async ({ page, workflow }) => {
  await openWorkflow(page, workflow, 'attendance', () => {
    workflow.state.allocations = []
    workflow.state.dailySections = []
  })
  await expect(page.getByRole('heading', { name: 'No authorized subject allocations' })).toBeVisible()
  await label(page, 'Attendance mode').selectOption('daily')
  await expect(page.getByRole('heading', { name: 'No class-teacher sections' })).toBeVisible()
  expect(workflow.count('roster')).toBe(0)
  expect(workflow.count('attendance')).toBe(0)
  await expect(save(page)).toHaveCount(0)
})

test('mode changes discard a held daily roster and show only the current subject result', async ({ page, workflow }) => {
  const original = workflow.replies.roster
  const hold = workflow.hold(original)
  workflow.replies.roster = (call) => call.query.mode === 'daily' ? hold.reply(call) : original(call)
  try {
    await openWorkflow(page, workflow, 'attendance')
    await selectDaily(page)
    const obsolete = await hold.started
    await Promise.all([rosterCancellation(page), label(page, 'Attendance mode').selectOption('subject')])
    await selectSlot(page, { ...fixtureScope, sectionId: f.maple._id })
    await expect(student(page, 2)).toBeVisible()
    hold.release()
    await obsolete.settled
    await expect(student(page, 0)).toHaveCount(0)
    await expect(status(page, 2)).toHaveValue('')
  } finally { hold.release() }
})

async function openCorrection(page, index = 0) {
  await student(page, index).getByRole('button', { name: /Correct attendance for/ }).click()
  return page.getByRole('dialog', { name: 'Correct attendance' })
}

async function correctionDraft(dialog, status, reason) {
  await dialog.getByRole('combobox', { name: 'New attendance status' }).selectOption(status)
  await dialog.getByLabel(/^Correction reason/).fill(reason)
}

test('submits one correction with an expected revision and refreshes the committed daily status', async ({ page, workflow }) => {
  workflow.state.records = [f.attendance(dailyScope, f.students[0]._id, 'present')]
  await openWorkflow(page, workflow, 'attendance')
  await selectDaily(page)
  const dialog = await openCorrection(page)
  const reads = workflow.count('attendance')
  await expect(dialog).toContainText(f.students[0].name)
  await expect(dialog).toContainText(dailyScope.date)
  await expect(dialog).toContainText('Current status Present · Revision 0')
  const submit = dialog.getByRole('button', { name: 'Save correction' })
  await submit.click()
  await expect(dialog.getByText('Enter a correction reason of 1 to 180 characters.')).toBeVisible()
  expect(workflow.count('correction')).toBe(0)
  await correctionDraft(dialog, 'absent', '  Confirmed absence  ')
  const hold = workflow.hold(workflow.replies.correction)
  workflow.replies.correction = hold.reply
  try {
    await submit.click()
    const pending = await hold.started
    expect(pending.body).toEqual({ status: 'absent', reason: 'Confirmed absence', expectedRevision: 0 })
    await expect(submit).toBeDisabled()
    await dialog.locator('form').evaluate((form) => form.requestSubmit())
    hold.release()
    await expect(student(page, 0)).toContainText('Absent (recorded)')
    await expect(page.getByText('Correction saved as absent · Revision 1')).toBeVisible()
    await expect(label(page, 'Section')).toHaveValue(dailyScope.sectionId)
    expect(workflow.count('correction')).toBe(1)
    expect(workflow.count('attendance')).toBe(reads + 1)
  } finally { hold.release() }
})

test('a stale correction refreshes the record and needs a deliberate fresh revision', async ({ page, workflow }) => {
  workflow.state.records = [f.attendance(fixtureScope, f.students[0]._id, 'present')]
  await openRoster(page, workflow)
  const dialog = await openCorrection(page)
  const submit = dialog.getByRole('button', { name: 'Save correction' })
  await correctionDraft(dialog, 'absent', 'Review attendance')
  const original = workflow.replies.correction
  workflow.replies.correction = (call) => {
    workflow.state.records[0] = { ...workflow.state.records[0], revision: 1, status: 'late' }
    workflow.replies.correction = original
    return original(call)
  }
  await submit.click()
  await expect(student(page, 0)).toContainText('Late (recorded)')
  await expect(page.getByText(/attendance record changed/)).toBeVisible()
  await expect(dialog).toHaveCount(0)
  expect(workflow.count('correction')).toBe(1)
  await openCorrection(page)
  await expect(dialog).toContainText('Current status Late · Revision 1')
  await correctionDraft(dialog, 'leave', 'Reviewed new revision')
  await submit.click()
  await expect(student(page, 0)).toContainText('Leave (recorded)')
  expect(workflow.calls.filter(({ key }) => key === 'correction').map(({ body }) => body.expectedRevision)).toEqual([0, 1])
})

test('loss of class-teacher authority refreshes discovery and removes correction access', async ({ page, workflow }) => {
  workflow.state.records = [f.attendance(dailyScope, f.students[0]._id, 'present')]
  await openWorkflow(page, workflow, 'attendance')
  await selectDaily(page)
  const dialog = await openCorrection(page)
  await correctionDraft(dialog, 'absent', 'Review attendance')
  workflow.state.dailySections = []
  await dialog.getByRole('button', { name: 'Save correction' }).click()
  await expect(page.getByText(/Correction access changed/)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'No class-teacher sections' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Correct attendance for/ })).toHaveCount(0)
  expect(workflow.count('correction')).toBe(1)
})

for (const committed of [true, false]) {
  test(`an uncertain correction requires review when the read shows ${committed ? 'the requested state' : 'the previous state'}`, async ({ page, workflow }) => {
    workflow.state.records = [f.attendance(fixtureScope, f.students[0]._id, 'present')]
    await openRoster(page, workflow)
    const dialog = await openCorrection(page)
    await correctionDraft(dialog, 'late', 'Review attendance')
    const original = workflow.replies.correction
    workflow.replies.correction = (call) => {
      if (committed) expect(original(call).status).toBe(200)
      return 'network-failure'
    }
    await dialog.getByRole('button', { name: 'Save correction' }).click()
    await expect(page.getByText(/correction outcome remains unconfirmed/)).toBeVisible()
    await expect(page.getByText(committed ? 'Last observed status is late · Revision 1'
      : 'Last observed status is present · Revision 0')).toBeVisible()
    await expect(page.getByRole('button', { name: /Correct attendance for/ })).toHaveCount(0)
    expect(workflow.count('correction')).toBe(1)
    await page.getByRole('button', { name: 'Acknowledge unconfirmed correction' }).click()
    await openCorrection(page)
    await expect(dialog).toContainText(committed ? 'Current status Late · Revision 1' : 'Current status Present · Revision 0')
    expect(workflow.count('correction')).toBe(1)
  })
}

test('class label failure does not block authorized roster access', async ({ page, workflow }) => {
  workflow.replies.classNames = workflowFailure(500, 'INTERNAL')
  await openRoster(page, workflow)
  await expect(page.getByText('Class names are unavailable. Class IDs can still be used for selection.')).toBeVisible()
  await expect(label(page, 'Class')).toContainText(f.classId)
})

test('invalid allocation references never become selectable and empty authorization stays read-only', async ({ page, workflow }) => {
  const original = workflow.replies.classes
  workflow.replies.classes = (call) => workflow.count('classes') === 1 ? original(call) : workflowSuccess([{ ...f.allocations[0], subjectId: null }])
  await openWorkflow(page, workflow, 'attendance')
  await expect(page.getByRole('heading', { name: 'No authorized subject allocations', exact: true })).toBeVisible()
  await expect(label(page, 'Class')).toHaveCount(0)
  await expect(save(page)).toHaveCount(0)
  expect(workflow.count('roster')).toBe(0)
  expect(workflow.count('bulk')).toBe(0)
})

test('shows recorded rows read-only, sends exact new entries and refreshes after success', async ({ page, workflow }) => {
  workflow.state.records = [
    f.attendance(fixtureScope, f.students[0]._id, 'present'),
    f.attendance({ ...fixtureScope, period: 2 }, f.students[1]._id, 'absent', 61),
    f.attendance(fixtureScope, f.students[2]._id, 'leave', 62),
  ]
  await openRoster(page, workflow)
  await expect(student(page, 0)).toContainText('Present (recorded)')
  await expect(status(page, 0)).toHaveCount(0)
  await expect(status(page, 1)).toHaveValue('')
  await expect(student(page, 2)).toHaveCount(0)
  await expect(save(page)).toBeDisabled()
  await status(page, 1).selectOption('late')
  await save(page).click()
  await expect(student(page, 1)).toContainText('Late (recorded)')
  await expect(page.getByText('Attendance saved and confirmed in the refreshed records.')).toBeVisible()
  const call = workflow.calls.find((row) => row.key === 'bulk')
  expect(call).toMatchObject({ method: 'POST', path: '/teacher/attendance/bulk', query: {}, body: {
    sectionId: fixtureScope.sectionId, subjectId: fixtureScope.subjectId, date: fixtureScope.date, period: 1,
    entries: [{ studentId: f.students[1]._id, status: 'late' }],
  } })
  expect(Object.keys(call.body).sort()).toEqual(['date', 'entries', 'period', 'sectionId', 'subjectId'])
  expect(workflow.count('bulk')).toBe(1)
  expect(workflow.count('attendance')).toBe(2)
  await expect(save(page)).toBeDisabled()
})

test('prevents empty marking and invalid or future date submissions', async ({ page, workflow }) => {
  await openRoster(page, workflow)
  await expect(save(page)).toBeDisabled()
  await label(page, 'Attendance date').fill('9999-12-31')
  await expect(page.getByText('Select a valid date no later than today (IST).')).toBeVisible()
  await expect(rosterRegion(page)).toHaveCount(0)
  await expect(save(page)).toHaveCount(0)
  expect(workflow.count('bulk')).toBe(0)
})

test('denied roster, empty roster and malformed roster cannot expose a marking form', async ({ page, workflow }) => {
  workflow.replies.roster = workflowFailure(403, 'FORBIDDEN')
  await openWorkflow(page, workflow, 'attendance')
  await selectSlot(page)
  await expect(page.getByRole('heading', { name: 'Access denied', exact: true })).toBeVisible()
  await expect(save(page)).toHaveCount(0)
  workflow.replies.roster = workflowSuccess([])
  await label(page, 'Period').selectOption('2')
  await expect(page.getByRole('heading', { name: 'No eligible students', exact: true })).toBeVisible()
  await expect(save(page)).toHaveCount(0)
  workflow.replies.roster = workflowSuccess([{ ...f.roster(f.cedar._id)[0], studentId: { _id: 'bad' } }])
  await label(page, 'Period').selectOption('3')
  await expect(page.getByText('The service returned unexpected data. Try again.')).toBeVisible()
  await expect(save(page)).toHaveCount(0)
  expect(workflow.count('bulk')).toBe(0)
})

test('initial read failures have separate retry controls and protect the marking state', async ({ page, workflow }) => {
  const rosterReply = workflow.replies.roster
  workflow.replies.roster = 'network-failure'
  workflow.replies.attendance = workflowFailure(500, 'INTERNAL')
  await openWorkflow(page, workflow, 'attendance')
  await selectSlot(page)
  const rosterRetry = page.getByRole('button', { name: 'Retry roster', exact: true })
  const attendanceRetry = page.getByRole('button', { name: 'Retry attendance', exact: true })
  await expect(rosterRetry).toBeVisible()
  await expect(attendanceRetry).toBeVisible()
  await expect(save(page)).toHaveCount(0)
  workflow.replies.roster = rosterReply
  await rosterRetry.click()
  await expect(rosterRetry).toHaveCount(0)
  await expect(attendanceRetry).toBeVisible()
  await expect(save(page)).toHaveCount(0)
  workflow.replies.attendance = workflowSuccess([])
  await attendanceRetry.click()
  await expect(student(page, 0)).toBeVisible()
  await expect(status(page, 0)).toHaveValue('')
  await expect(save(page)).toBeDisabled()
  expect(workflow.count('roster')).toBe(2)
  expect(workflow.count('attendance')).toBe(2)
  expect(workflow.count('bulk')).toBe(0)
})

test('shows forbidden submission and rechecks roster and attendance without replay', async ({ page, workflow }) => {
  workflow.replies.bulk = workflowFailure(403, 'FORBIDDEN')
  await openRoster(page, workflow)
  await status(page, 0).selectOption('absent')
  await save(page).click()
  await expect(page.getByText('You do not have permission to mark this attendance. Review your current roster and access.', { exact: true })).toBeVisible()
  await expect(status(page, 0)).toHaveValue('absent')
  expect(workflow.count('roster')).toBe(2)
  expect(workflow.count('attendance')).toBe(2)
  expect(workflow.count('bulk')).toBe(1)
})

test('preserves the marking draft after server-side validation fails', async ({ page, workflow }) => {
  workflow.replies.bulk = workflowFailure(400, 'INVALID')
  await openRoster(page, workflow)
  await status(page, 0).selectOption('late')
  await save(page).click()
  await expect(page.getByText('Check the selected date, period and eligible students. The date must belong to the current academic session.')).toBeVisible()
  await expect(status(page, 0)).toHaveValue('late')
  await expect(save(page)).toBeEnabled()
  expect(workflow.count('bulk')).toBe(1)
})

test('blocks synchronous repeated submits and disables controls while the write is pending', async ({ page, workflow }) => {
  const original = workflow.replies.bulk
  const hold = workflow.hold(original)
  workflow.replies.bulk = hold.reply
  try {
    await openRoster(page, workflow)
    await status(page, 0).selectOption('present')
    const form = page.getByRole('region', { name: 'Eligible student roster', exact: true }).locator('form')
    await expect(form).toHaveCount(1)
    await form.evaluate((element) => { element.requestSubmit(); element.requestSubmit() })
    const call = await hold.started
    await expect(save(page)).toBeDisabled()
    await expect(label(page, 'Period')).toBeDisabled()
    expect(workflow.count('bulk')).toBe(1)
    hold.release()
    await call.settled
    await expect(student(page, 0)).toContainText('Present (recorded)')
    expect(workflow.count('bulk')).toBe(1)
  } finally { hold.release() }
})

test('reconciles conflict and requires explicit submission of remaining unmarked students', async ({ page, workflow }) => {
  const original = workflow.replies.bulk
  workflow.replies.bulk = () => {
    workflow.state.records = [f.attendance(fixtureScope, f.students[0]._id, 'leave')]
    return workflowFailure(409, 'CONFLICT')
  }
  await openRoster(page, workflow)
  await status(page, 0).selectOption('present')
  await status(page, 1).selectOption('late')
  await save(page).click()
  await expect(student(page, 0)).toContainText('Leave (recorded)')
  await expect(page.getByText(/Attendance conflicts with an existing record/)).toBeVisible()
  await expect(status(page, 1)).toHaveValue('late')
  expect(workflow.count('bulk')).toBe(1)
  expect(workflow.count('attendance')).toBe(2)
  workflow.replies.bulk = original
  await save(page).click()
  await expect(student(page, 1)).toContainText('Late (recorded)')
  const calls = workflow.calls.filter((call) => call.key === 'bulk')
  expect(calls).toHaveLength(2)
  expect(calls[1].body.entries).toEqual([{ studentId: f.students[1]._id, status: 'late' }])
})

test('handles an ambiguous network write with a committed record and never replays automatically', async ({ page, workflow }) => {
  workflow.replies.bulk = () => {
    workflow.state.records = [f.attendance(fixtureScope, f.students[0]._id, 'absent')]
    return 'network-failure'
  }
  await openRoster(page, workflow)
  await status(page, 0).selectOption('absent')
  await save(page).click()
  await expect(student(page, 0)).toContainText('Absent (recorded)')
  await expect(page.getByText('The earlier attendance batch is confirmed in the refreshed records. No retry is needed.')).toBeVisible()
  await expect(acknowledge(page)).toHaveCount(0)
  await expect(save(page)).toBeDisabled()
  expect(workflow.count('attendance')).toBe(2)
  expect(workflow.count('bulk')).toBe(1)
})

test('blocks a new write until a failed reconciliation is recovered', async ({ page, workflow }) => {
  const read = workflow.replies.attendance
  workflow.replies.bulk = () => {
    workflow.replies.attendance = workflowFailure(500, 'INTERNAL')
    return 'network-failure'
  }
  await openRoster(page, workflow)
  await status(page, 0).selectOption('late')
  await save(page).click()
  await expect(page.getByText(/Reconciliation failed/)).toBeVisible()
  await expect(save(page)).toHaveCount(0)
  await expect(acknowledge(page)).toHaveCount(0)
  workflow.replies.attendance = read
  await page.getByRole('button', { name: 'Retry attendance', exact: true }).click()
  await expect(status(page, 0)).toHaveValue('late')
  await expect(page.getByText(/An empty list does not prove the write failed/)).toBeVisible()
  await expect(save(page)).toBeDisabled()
  await expect(acknowledge(page)).toBeEnabled()
  await acknowledge(page).click()
  await expect(save(page)).toBeEnabled()
  expect(workflow.count('attendance')).toBe(3)
  expect(workflow.count('bulk')).toBe(1)
})

test('keeps writes blocked if saved response is not confirmed by the next read', async ({ page, workflow }) => {
  workflow.replies.attendance = workflowSuccess([])
  await openRoster(page, workflow)
  await status(page, 0).selectOption('present')
  await save(page).click()
  await expect(page.getByText('The saved attendance is not yet confirmed by the visible records. Refresh before submitting again.')).toBeVisible()
  await expect(save(page)).toBeDisabled()
  await label(page, 'Period').selectOption('2')
  await expect(page.getByText('An earlier attendance batch still needs reconciliation.')).toBeVisible()
  await expect(student(page, 0)).toBeVisible()
  await expect(save(page)).toBeDisabled()
  await label(page, 'Period').selectOption('1')
  await expect(page.getByText('The saved attendance is not yet confirmed by the visible records. Refresh before submitting again.')).toBeVisible()
  await expect(acknowledge(page)).toHaveCount(0)
  await expect(save(page)).toBeDisabled()
  workflow.replies.attendance = () => workflowSuccess(workflow.state.records)
  await page.getByRole('button', { name: 'Refresh attendance', exact: true }).click()
  await expect(student(page, 0)).toContainText('Present (recorded)')
  expect(workflow.count('bulk')).toBe(1)
})

test('treats a malformed successful write response as uncertain and reconciles actual records', async ({ page, workflow }) => {
  const original = workflow.replies.bulk
  workflow.replies.bulk = (call) => {
    original(call)
    return workflowSuccess([], 201)
  }
  await openRoster(page, workflow)
  await status(page, 0).selectOption('leave')
  await save(page).click()
  await expect(student(page, 0)).toContainText('Leave (recorded)')
  await expect(page.getByText('The earlier attendance batch is confirmed in the refreshed records. No retry is needed.')).toBeVisible()
  await expect(acknowledge(page)).toHaveCount(0)
  await expect(page.getByText('Attendance saved and confirmed in the refreshed records.')).toHaveCount(0)
  expect(workflow.count('attendance')).toBe(2)
  expect(workflow.count('bulk')).toBe(1)
})

test('empty reconciliation survives selection changes and each explicit retry needs a new acknowledgement', async ({ page, workflow }) => {
  const original = workflow.replies.bulk
  workflow.replies.bulk = 'network-failure'
  await openRoster(page, workflow)
  await status(page, 0).selectOption('late')
  await save(page).click()
  await expect(page.getByText(/An empty list does not prove the write failed/)).toBeVisible()
  await expect(acknowledge(page)).toBeEnabled()
  await expect(save(page)).toBeDisabled()
  expect(workflow.count('bulk')).toBe(1)

  const anotherDate = new Date(Date.parse(fixtureScope.date) - 86400000).toISOString().slice(0, 10)
  await label(page, 'Attendance date').fill(anotherDate)
  await expect(page.getByText('An earlier attendance batch still needs reconciliation.')).toBeVisible()
  await expect(student(page, 0)).toBeVisible()
  await expect(status(page, 0)).toHaveValue('')
  await expect(save(page)).toBeDisabled()
  await label(page, 'Subject').selectOption(f.mathematics._id)
  await expect(page.getByText('An earlier attendance batch still needs reconciliation.')).toBeVisible()
  await expect(student(page, 0)).toBeVisible()
  await expect(status(page, 0)).toHaveValue('')
  await expect(save(page)).toBeDisabled()
  await label(page, 'Period').selectOption('2')
  await expect(student(page, 0)).toBeVisible()
  await expect(page.getByText('An earlier attendance batch still needs reconciliation.')).toBeVisible()
  await expect(status(page, 0)).toHaveValue('')
  await expect(save(page)).toBeDisabled()
  await expect(acknowledge(page)).toHaveCount(0)
  await label(page, 'Class').selectOption(f.otherClassId)
  await expect(page.getByText('An earlier attendance batch still needs reconciliation.')).toBeVisible()
  await label(page, 'Section').selectOption(f.birch._id)
  await label(page, 'Subject').selectOption(f.history._id)
  await expect(student(page, 2)).toBeVisible()
  await expect(status(page, 2)).toHaveValue('')
  await expect(save(page)).toBeDisabled()

  // Restore the original complete scope without dispatching an intermediate roster for another slot.
  await label(page, 'Class').selectOption(f.classId)
  await label(page, 'Period').selectOption('1')
  await label(page, 'Attendance date').fill(fixtureScope.date)
  await label(page, 'Section').selectOption(f.cedar._id)
  await label(page, 'Subject').selectOption(f.science._id)
  await expect(acknowledge(page)).toBeEnabled()
  await expect(status(page, 0)).toHaveValue('late')
  await expect(status(page, 0)).toBeDisabled()
  await expect(status(page, 1)).toHaveValue('')
  await expect(save(page)).toBeDisabled()
  await acknowledge(page).click()
  await expect(save(page)).toBeEnabled()
  expect(workflow.count('bulk')).toBe(1)

  await label(page, 'Period').selectOption('2')
  await expect(page.getByText('An earlier attendance batch still needs reconciliation.')).toBeVisible()
  await label(page, 'Period').selectOption('1')
  await expect(acknowledge(page)).toBeEnabled()
  await expect(save(page)).toBeDisabled()
  await acknowledge(page).click()
  await save(page).click()
  await expect(acknowledge(page)).toBeEnabled()
  await expect(save(page)).toBeDisabled()
  const sent = workflow.calls.filter((call) => call.key === 'bulk')
  expect(sent).toHaveLength(2)
  expect(sent[1].body).toEqual(sent[0].body)

  workflow.replies.bulk = original
  await acknowledge(page).click()
  expect(workflow.count('bulk')).toBe(2)
  await save(page).click()
  await expect(student(page, 0)).toContainText('Late (recorded)')
  await expect(page.getByText('Attendance saved and confirmed in the refreshed records.')).toBeVisible()
  await expect(acknowledge(page)).toHaveCount(0)
  const final = workflow.calls.filter((call) => call.key === 'bulk')
  expect(final).toHaveLength(3)
  expect(final[2].body).toEqual(final[0].body)
})

test('a rejected acknowledged retry does not establish that the original uncertain write failed', async ({ page, workflow }) => {
  workflow.replies.bulk = 'network-failure'
  await openRoster(page, workflow)
  await status(page, 0).selectOption('present')
  await save(page).click()
  await expect(acknowledge(page)).toBeEnabled()
  workflow.replies.bulk = workflowFailure(409, 'CONFLICT')
  await acknowledge(page).click()
  await save(page).click()
  await expect(page.getByText(/Attendance conflicts with an existing record/)).toBeVisible()
  await expect(acknowledge(page)).toBeEnabled()
  await expect(save(page)).toBeDisabled()
  const calls = workflow.calls.filter((call) => call.key === 'bulk')
  expect(calls).toHaveLength(2)
  expect(calls[1].body).toEqual(calls[0].body)
  await expect(status(page, 0)).toHaveValue('present')
})

test('partial confirmation remains inconclusive and an acknowledged retry sends only the original missing entry', async ({ page, workflow }) => {
  const original = workflow.replies.bulk
  workflow.replies.bulk = () => {
    workflow.state.records = [f.attendance(fixtureScope, f.students[0]._id, 'present')]
    return 'network-failure'
  }
  await openRoster(page, workflow)
  await status(page, 0).selectOption('present')
  await status(page, 1).selectOption('late')
  await save(page).click()
  await expect(student(page, 0)).toContainText('Present (recorded)')
  await expect(page.getByText('1 confirmed · 0 conflicting · 1 unconfirmed')).toBeVisible()
  await expect(save(page)).toBeDisabled()
  await expect(status(page, 1)).toHaveValue('late')
  workflow.replies.bulk = original
  await acknowledge(page).click()
  expect(workflow.count('bulk')).toBe(1)
  await save(page).click()
  await expect(student(page, 1)).toContainText('Late (recorded)')
  await expect(page.getByText('Attendance saved and confirmed in the refreshed records.')).toBeVisible()
  const calls = workflow.calls.filter((call) => call.key === 'bulk')
  expect(calls).toHaveLength(2)
  expect(calls[1].body).toEqual({ ...calls[0].body, entries: [{ studentId: f.students[1]._id, status: 'late' }] })
})

test('conflicting authoritative attendance is protected and never presented as matching success', async ({ page, workflow }) => {
  const original = workflow.replies.bulk
  workflow.replies.bulk = () => {
    workflow.state.records = [f.attendance(fixtureScope, f.students[0]._id, 'absent')]
    return 'network-failure'
  }
  await openRoster(page, workflow)
  await status(page, 0).selectOption('present')
  await status(page, 1).selectOption('leave')
  await save(page).click()
  await expect(student(page, 0)).toContainText('Absent (recorded)')
  await expect(status(page, 0)).toHaveCount(0)
  await expect(page.getByText('0 confirmed · 1 conflicting · 1 unconfirmed')).toBeVisible()
  await expect(save(page)).toBeDisabled()
  workflow.replies.bulk = original
  await acknowledge(page).click()
  expect(workflow.count('bulk')).toBe(1)
  await save(page).click()
  await expect(student(page, 1)).toContainText('Leave (recorded)')
  await expect(page.getByText('Refreshed attendance conflicts with the earlier batch. Existing records are protected.', { exact: true })).toBeVisible()
  await expect(page.getByText('Attendance saved and confirmed in the refreshed records.')).toHaveCount(0)
  await expect(page.getByText('The earlier attendance batch is confirmed in the refreshed records. No retry is needed.')).toHaveCount(0)
  const calls = workflow.calls.filter((call) => call.key === 'bulk')
  expect(calls).toHaveLength(2)
  expect(calls[1].body.entries).toEqual([{ studentId: f.students[1]._id, status: 'leave' }])
  expect(workflow.state.records.find((row) => row.studentId === f.students[0]._id).status).toBe('absent')
})

test('an aborted reconciliation cannot unlock a newer scope or resolve the original uncertainty', async ({ page, workflow }) => {
  await openRoster(page, workflow)
  const original = workflow.replies.attendance
  const hold = workflow.hold(workflowSuccess([f.attendance(fixtureScope, f.students[0]._id, 'late')]))
  workflow.replies.bulk = () => {
    workflow.replies.attendance = hold.reply
    return 'network-failure'
  }
  try {
    await status(page, 0).selectOption('late')
    await save(page).click()
    const old = await hold.started
    await expect(page.getByText(/Refreshing authoritative attendance/)).toBeVisible()
    workflow.replies.attendance = original
    await Promise.all([
      page.waitForEvent('requestfailed', { predicate: (request) => request.method() === 'GET' && request.url() === apiBase + '/teacher/attendance' }),
      label(page, 'Period').selectOption('2'),
    ])
    await expect(student(page, 0)).toBeVisible()
    await expect(page.getByText('An earlier attendance batch still needs reconciliation.')).toBeVisible()
    hold.release()
    await old.settled
    await expect(save(page)).toBeDisabled()
    await label(page, 'Period').selectOption('1')
    await expect(acknowledge(page)).toBeEnabled()
    await expect(status(page, 0)).toHaveValue('late')
    await expect(save(page)).toBeDisabled()
    expect(workflow.count('bulk')).toBe(1)
  } finally { hold.release() }
})

test('disposing the attendance page clears its unresolved context without retrying', async ({ page, workflow }) => {
  workflow.replies.bulk = 'network-failure'
  await openRoster(page, workflow)
  await status(page, 0).selectOption('late')
  await save(page).click()
  await expect(acknowledge(page)).toBeEnabled()
  await page.getByRole('link', { name: 'My Classes', exact: true }).click()
  await expect(page.getByRole('rowheader', { name: f.maple.name, exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Attendance', exact: true }).click()
  await selectSlot(page)
  await expect(student(page, 0)).toBeVisible()
  await expect(status(page, 0)).toHaveValue('')
  await expect(acknowledge(page)).toHaveCount(0)
  await expect(page.getByText(/outcome is uncertain|earlier attendance batch still needs reconciliation/)).toHaveCount(0)
  await expect(save(page)).toBeDisabled()
  expect(workflow.count('bulk')).toBe(1)
})

test('signing in as another teacher cannot inherit the previous batch or its acknowledgement', async ({ page, workflow }) => {
  workflow.replies.bulk = 'network-failure'
  await openRoster(page, workflow)
  await status(page, 0).selectOption('late')
  await save(page).click()
  await expect(acknowledge(page)).toBeEnabled()
  await acknowledge(page).click()
  await expect(save(page)).toBeEnabled()
  await Promise.all([
    page.waitForResponse((response) => response.request().method() === 'POST' && response.url() === apiBase + '/auth/logout' && response.status() === 200),
    signOut(page),
  ])
  await logIn(page, 'teacher2@school.test', mockPassword)
  await expect(dashboardHeading(page, 'teacher')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Welcome, Mock other teacher.', exact: true })).toBeVisible()
  await expect(page.getByRole('rowheader', { name: f.maple.name, exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Attendance', exact: true }).click()
  await selectSlot(page)
  await expect(student(page, 0)).toBeVisible()
  await expect(status(page, 0)).toHaveValue('')
  await expect(acknowledge(page)).toHaveCount(0)
  await expect(page.getByText(/outcome is uncertain|earlier attendance batch still needs reconciliation/)).toHaveCount(0)
  await expect(save(page)).toBeDisabled()
  expect(workflow.calls.filter((call) => call.key === 'roster').at(-1).actorId).toBe(f.otherTeacherId)
  expect(workflow.count('bulk')).toBe(1)
})

test('clears older roster and drafts on scope change, cancels the old request and settles it explicitly', async ({ page, workflow }) => {
  await openRoster(page, workflow)
  await status(page, 0).selectOption('present')
  const hold = workflow.hold(workflowSuccess(f.roster(f.cedar._id)))
  const original = workflow.replies.roster
  workflow.replies.roster = (call) => call.query.sectionId === f.cedar._id ? hold.reply(call) : original(call)
  try {
    await label(page, 'Period').selectOption('2')
    const old = await hold.started
    await expect(student(page, 0)).toHaveCount(0)
    await Promise.all([rosterCancellation(page), label(page, 'Section').selectOption(f.maple._id)])
    await expect(label(page, 'Subject')).toHaveValue('')
    await label(page, 'Subject').selectOption(f.science._id)
    await expect(student(page, 2)).toBeVisible()
    await expect(status(page, 2)).toHaveValue('')
    hold.release()
    await old.settled
    await expect(student(page, 2)).toBeVisible()
    await expect(student(page, 0)).toHaveCount(0)
    await expect(save(page)).toBeDisabled()
  } finally { hold.release() }
})

test('cancels a pending roster on navigation away', async ({ page, workflow }) => {
  const hold = workflow.hold(workflowSuccess(f.roster(f.cedar._id)))
  workflow.replies.roster = hold.reply
  try {
    await openWorkflow(page, workflow, 'attendance')
    await selectSlot(page)
    const call = await hold.started
    await expect(page.getByText('Loading roster and existing attendance…')).toBeVisible()
    await Promise.all([rosterCancellation(page), page.getByRole('link', { name: 'My Classes', exact: true }).click()])
    await expect(page.getByRole('heading', { name: 'My Classes', exact: true })).toBeVisible()
    hold.release()
    await call.settled
    await expect(rosterRegion(page)).toHaveCount(0)
  } finally { hold.release() }
})

test('a non-cooperative deferred roster reader cannot replace the newer scoped result', async ({ page, workflow }) => {
  await page.goto('/forbidden')
  const probe = await page.evaluateHandle(async (path) => {
    const { mountDeferredTeacherRead } = await import(path)
    const container = globalThis.document.createElement('div')
    globalThis.document.body.append(container)
    return mountDeferredTeacherRead(container, { scopeChange: true })
  }, '/src/features/teacher/tests/read-lifecycle.js')
  const result = page.getByRole('status', { name: 'Teacher read result', exact: true })
  try {
    expect(await probe.evaluate((reader) => reader.signals())).toEqual([false, null])
    await expect(result).toHaveText('loading')
    await probe.evaluate((reader) => reader.retry())
    expect(await probe.evaluate((reader) => reader.signals())).toEqual([true, false])
    await probe.evaluate((reader, name) => reader.settle(1, name), f.students[2].name)
    await expect(result).toHaveText(f.students[2].name)
    await probe.evaluate((reader, name) => reader.settle(0, name), f.students[0].name)
    await expect(result).toHaveText(f.students[2].name)
    expect(workflow.calls).toHaveLength(0)
  } finally {
    await probe.evaluate((reader) => reader.unmount())
    await probe.dispose()
  }
})

test('a pending write settling after navigation cannot update a newly selected roster', async ({ page, workflow }) => {
  const hold = workflow.hold(workflow.replies.bulk)
  workflow.replies.bulk = hold.reply
  try {
    await openRoster(page, workflow)
    await status(page, 0).selectOption('present')
    await save(page).click()
    const call = await hold.started
    await page.getByRole('link', { name: 'My Classes', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'My Classes', exact: true })).toBeVisible()
    await page.getByRole('link', { name: 'Attendance', exact: true }).click()
    await selectSlot(page, { ...fixtureScope, sectionId: f.maple._id })
    await expect(student(page, 2)).toBeVisible()
    await expect(status(page, 2)).toHaveValue('')
    const responseReceived = page.waitForResponse((response) => response.request().method() === 'POST' && response.url() === apiBase + '/teacher/attendance/bulk')
    hold.release()
    await call.settled
    const response = await responseReceived
    expect(response.status()).toBe(201)
    expect(await response.finished()).toBeNull()
    await expect(student(page, 2)).toBeVisible()
    await expect(student(page, 0)).toHaveCount(0)
    await expect(page.getByText('Attendance saved and confirmed in the refreshed records.')).toHaveCount(0)
    await expect(save(page)).toBeDisabled()
    expect(workflow.count('bulk')).toBe(1)
  } finally { hold.release() }
})

for (const width of [320, 768, 1440]) {
  test(`attendance has a focusable contained roster at ${width}px`, async ({ page, workflow }) => {
    await page.setViewportSize({ width, height: 900 })
    await openRoster(page, workflow)
    const region = rosterRegion(page)
    await expect(region).toHaveCount(1)
    await region.focus()
    await expect(region).toBeFocused()
    await expectNoPageOverflow(page)
    if (width === 320) {
      await region.getByRole('table').evaluate((table) => { table.style.minWidth = '44rem' })
      expect(await region.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
      await page.keyboard.press('ArrowRight')
      await expect.poll(() => region.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
      await expectNoPageOverflow(page)
    }
  })
}
