import { dashboardHeading, logIn } from '../../../../e2e/helpers/portal.js'
import { mockPassword } from '../../../../e2e/fixtures/mock-api.js'
import { workflowFailure, workflowFixtures as f, workflowSuccess } from './response-fixtures.js'
import { test, expect } from './workflow-mock.js'
import { assignmentCreateRecoveryKey } from '../assignment-data.js'

const id = (number) => number.toString(16).padStart(24, '0')

async function openAssignments(page) {
  await page.goto('/login')
  await logIn(page, 'teacher@school.test', mockPassword)
  await expect(dashboardHeading(page, 'teacher')).toBeVisible()
  await page.goto('/teacher/assignments')
  await expect(page.getByRole('heading', { name: 'Assignments', exact: true })).toBeVisible()
}

async function fillAssignment(page, { status = 'draft', title = 'Example science task' } = {}) {
  await page.getByRole('combobox', { name: 'Authorized section and subject' }).selectOption(`${f.cedar._id}/${f.science._id}`)
  await page.getByLabel('Title').fill(title)
  await page.getByLabel('Description').fill('Complete the assigned science questions.')
  await page.getByLabel('Maximum marks').fill('100')
  await page.getByLabel('Due date').fill('2026-12-20')
  await page.getByRole('combobox', { name: 'Initial status' }).selectOption(status)
}

test('creates a draft from an authorized allocation using the exact backend body', async ({ page, workflow }) => {
  await openAssignments(page)
  await fillAssignment(page)
  await page.getByRole('button', { name: 'Create draft', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Example science task', exact: true })).toBeVisible()
  const call = workflow.calls.find(({ key, method }) => key === 'assignments' && method === 'POST')
  expect(call.path).toBe('/teacher/assignments')
  expect(call.query).toEqual({})
  expect(call.body).toEqual({ sectionId: f.cedar._id, subjectId: f.science._id, title: 'Example science task',
    description: 'Complete the assigned science questions.', maxMarks: 100, dueDate: '2026-12-20', status: 'draft' })
  expect(workflow.state.notifications).toEqual([])
})

test('requires confirmation for create-as-published and sends one publication request', async ({ page, workflow }) => {
  await openAssignments(page)
  await fillAssignment(page, { status: 'published' })
  await page.getByRole('button', { name: 'Create and publish', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Publish assignment?' })).toBeVisible()
  expect(workflow.calls.filter(({ key, method }) => key === 'assignments' && method === 'POST')).toHaveLength(0)
  await page.getByRole('button', { name: 'Confirm publish', exact: true }).click()
  await expect(page.getByText('Published · Due 2026-12-20 · Maximum marks 100')).toBeVisible()
  expect(workflow.state.notifications).toEqual([workflow.state.assignments[0]._id])
  expect(workflow.calls.filter(({ key, method }) => key === 'assignments' && method === 'POST')).toHaveLength(1)

  await page.getByLabel('Title').fill('Published task edited')
  await page.getByRole('button', { name: 'Save permitted edits' }).click()
  await expect(page.getByRole('heading', { name: 'Published task edited', exact: true })).toBeVisible()
  expect(workflow.state.notifications).toHaveLength(1)
})

test('reload during unresolved published creation retains a teacher-scoped recovery guard', async ({ page, workflow }) => {
  const original = workflow.replies.assignments
  const hold = workflow.hold((call) => original(call))
  workflow.replies.assignments = (call) => call.method === 'POST' ? hold.reply(call) : original(call)
  try {
    await openAssignments(page)
    await fillAssignment(page, { status: 'published' })
    await page.getByRole('button', { name: 'Create and publish', exact: true }).click()
    await page.getByRole('button', { name: 'Confirm publish', exact: true }).click()
    await hold.started
    const markerKey = await page.evaluate(() => Object.keys(globalThis.localStorage).find((key) =>
      key.startsWith('schoolhub.teacher.assignment-create-recovery.v1:')))
    expect(markerKey).toContain(f.teacherId)

    await page.reload()
    await expect(page.getByText(/A previous creation request may still have succeeded/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'I reviewed the assignments list; allow another creation' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toBeDisabled()
    expect(workflow.calls.filter(({ key, method }) => key === 'assignments' && method === 'POST')).toHaveLength(1)

    await page.getByRole('button', { name: 'I reviewed the assignments list; allow another creation' }).click()
    await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toBeEnabled()
    expect(await page.evaluate((key) => globalThis.localStorage.getItem(key), markerKey)).toBeNull()
  } finally {
    hold.release()
  }
})

test('failed assignment-list reconciliation retains the create guard until refresh and acknowledgement', async ({ page, workflow }) => {
  const original = workflow.replies.assignments
  let failReconciliation = false
  workflow.replies.assignments = (call) => {
    if (call.method === 'POST') return 'network-failure'
    if (failReconciliation) { failReconciliation = false; return workflowFailure(500, 'INTERNAL') }
    return original(call)
  }
  await openAssignments(page)
  failReconciliation = true
  await fillAssignment(page)
  await page.getByRole('button', { name: 'Create draft', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Creation remains blocked until the authorized assignment list refreshes successfully' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('button', { name: 'I reviewed the assignments list; allow another creation' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toBeDisabled()
  expect(workflow.calls.filter(({ key, method }) => key === 'assignments' && method === 'POST')).toHaveLength(1)
  await page.getByRole('button', { name: 'I reviewed the assignments list; allow another creation' }).click()
  await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toBeEnabled()
})

test('does not dispatch a create when browser storage silently drops the marker', async ({ page, workflow }) => {
  await openAssignments(page)
  await page.evaluate((key) => {
    const setItem = globalThis.Storage.prototype.setItem
    globalThis.Storage.prototype.setItem = function (name, value) {
      if (name !== key) setItem.call(this, name, value)
    }
  }, assignmentCreateRecoveryKey(f.teacherId))
  await fillAssignment(page)
  await page.getByRole('button', { name: 'Create draft', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('the assignment was not sent')
  expect(workflow.calls.filter(({ key, method }) => key === 'assignments' && method === 'POST')).toHaveLength(0)
})

test('a late create response cannot navigate, change the current form, or clear a newer attempt', async ({ page, workflow }) => {
  const original = workflow.replies.assignments
  const first = workflow.hold(original)
  const second = workflow.hold(original)
  workflow.replies.assignments = (call) => call.method !== 'POST' ? original(call) :
    call.body.title === 'Attempt A' ? first.reply(call) : second.reply(call)
  const attempt = () => page.evaluate((key) => JSON.parse(globalThis.localStorage.getItem(key))?.attemptId,
    assignmentCreateRecoveryKey(f.teacherId))
  try {
    await openAssignments(page)
    await fillAssignment(page, { title: 'Attempt A' })
    await page.getByRole('button', { name: 'Create draft', exact: true }).click()
    const requestA = await first.started
    const attemptA = await attempt()
    await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
    await page.getByRole('link', { name: 'Assignments', exact: true }).click()
    await page.getByRole('button', { name: 'I reviewed the assignments list; allow another creation' }).click()
    await fillAssignment(page, { title: 'Attempt B' })
    await page.getByRole('button', { name: 'Create draft', exact: true }).click()
    await second.started
    const attemptB = await attempt()
    expect(attemptB).toBeTruthy()
    expect(attemptB).not.toBe(attemptA)

    const responseA = page.waitForResponse((response) => response.request().method() === 'POST' &&
      response.request().postDataJSON()?.title === 'Attempt A')
    first.release()
    await requestA.settled
    expect(await (await responseA).finished()).toBeNull()
    await page.evaluate(() => new Promise((resolve) => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve))))
    await expect(page).toHaveURL(/\/teacher\/assignments$/)
    await expect(page.getByLabel('Title')).toHaveValue('Attempt B')
    await expect(page.getByLabel('Title')).toBeDisabled()
    expect(await attempt()).toBe(attemptB)
    await page.reload()
    await expect(page.getByRole('button', { name: 'I reviewed the assignments list; allow another creation' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toBeDisabled()
    expect(await attempt()).toBe(attemptB)
    expect(workflow.calls.filter(({ key, method }) => key === 'assignments' && method === 'POST')).toHaveLength(2)
  } finally {
    first.release()
    second.release()
  }
})

test('a create response with the wrong owner is not accepted as success and keeps recovery guarded', async ({ page, workflow }) => {
  const original = workflow.replies.assignments
  workflow.replies.assignments = (call) => call.method === 'POST'
    ? workflowSuccess(f.assignment({ status: 'draft', teacherId: f.otherTeacherId }))
    : original(call)
  await openAssignments(page)
  await fillAssignment(page)
  await page.getByRole('button', { name: 'Create draft', exact: true }).click()
  await expect(page.getByRole('button', { name: 'I reviewed the assignments list; allow another creation' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Assignments', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toBeDisabled()
  expect(workflow.calls.filter(({ key, method }) => key === 'assignments' && method === 'POST')).toHaveLength(1)
})

test('lists assignments with pagination and opens the selected details page', async ({ page, workflow }) => {
  workflow.state.assignments = Array.from({ length: 26 }, (_, index) => f.assignment({
    _id: id(100 + index), title: `Synthetic assignment ${index + 1}`,
  }))
  await openAssignments(page)
  const table = page.getByRole('region', { name: 'Teacher assignments' })
  await page.getByRole('link', { name: 'New assignment' }).press('Enter')
  await expect(page.getByRole('heading', { name: 'Create assignment' })).toBeFocused()
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(table.getByRole('rowheader', { name: 'Synthetic assignment 1', exact: true })).toBeVisible()
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
    if (width === 320) {
      await table.focus()
      await expect(table).toBeFocused()
      expect(await table.evaluate((region) => region.scrollWidth > region.clientWidth)).toBe(true)
      await page.keyboard.press('ArrowRight')
      await expect.poll(() => table.evaluate((region) => region.scrollLeft)).toBeGreaterThan(0)
    }
  }
  await expect(table.getByRole('rowheader', { name: 'Synthetic assignment 26', exact: true })).toHaveCount(0)
  const originalRead = workflow.replies.assignments
  const heldRead = workflow.hold(originalRead)
  workflow.replies.assignments = (call) => call.method === 'GET' && call.query.page === '2' ? heldRead.reply(call) : originalRead(call)
  await page.getByRole('button', { name: 'Next page' }).click()
  await heldRead.started
  await expect(page.getByText('Loading assignments…')).toBeVisible()
  await expect(table.getByRole('rowheader', { name: 'Synthetic assignment 1', exact: true })).toHaveCount(0)
  heldRead.release()
  await expect(table.getByRole('rowheader', { name: 'Synthetic assignment 26', exact: true })).toBeVisible()
  await table.getByRole('button', { name: 'View assignment for Synthetic assignment 26', exact: true }).press('Enter')
  await expect(page.getByRole('heading', { name: 'Synthetic assignment 26', exact: true })).toBeVisible()
  expect(workflow.calls.filter(({ key, method }) => key === 'assignments' && method === 'GET').map(({ query }) => query))
    .toEqual([{ page: '1', limit: '25' }, { page: '2', limit: '25' }])
})

test('description validation messages are programmatically associated with create and edit fields', async ({ page, workflow }) => {
  await openAssignments(page)
  await fillAssignment(page)
  await page.getByLabel('Description').fill('   ')
  await page.getByRole('button', { name: 'Create draft', exact: true }).click()
  const createDescription = page.getByLabel('Description')
  await expect(createDescription).toHaveAttribute('aria-invalid', 'true')
  const createErrorId = await createDescription.getAttribute('aria-describedby')
  expect(createErrorId).toBeTruthy()
  await expect(page.locator(`#${createErrorId}`)).toHaveText('Enter a description between 1 and 2000 characters.')

  await page.goto(`/teacher/assignments/${f.assignmentId}`)
  const editDescription = page.getByLabel('Description')
  await editDescription.fill('   ')
  await page.getByRole('button', { name: 'Save permitted edits' }).click()
  await expect(editDescription).toHaveAttribute('aria-invalid', 'true')
  const editErrorId = await editDescription.getAttribute('aria-describedby')
  expect(editErrorId).toBeTruthy()
  await expect(page.locator(`#${editErrorId}`)).toHaveText('Enter a description between 1 and 2000 characters.')
  expect(workflow.calls.filter(({ key, method }) => key === 'assignments' && method === 'GET')).toHaveLength(1)
})

test('shows permitted submissions and blocks maximum marks edits while allowing ordinary edits', async ({ page, workflow }) => {
  workflow.state.assignments = [f.assignment({ status: 'published' })]
  workflow.state.submissions = [f.submission({ marks: 0, feedback: 'Good work.' })]
  await openAssignments(page)
  await page.goto(`/teacher/assignments/${f.assignmentId}`)
  await expect(page.getByRole('heading', { name: 'Example science task', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: f.students[0].name, exact: true })).toBeVisible()
  await expect(page.getByText('Marks: 0 / 100')).toBeVisible()
  await expect(page.getByText('Feedback: Good work.')).toBeVisible()
  await expect(page.getByText('EX-01', { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('Maximum marks')).toBeDisabled()

  await page.getByLabel('Title').fill('Edited while published')
  await page.getByRole('button', { name: 'Save permitted edits' }).click()
  await expect(page.getByRole('heading', { name: 'Edited while published', exact: true })).toBeVisible()
  const patch = workflow.calls.find(({ key, method }) => key === 'assignment' && method === 'PATCH')
  expect(patch.body).toEqual({ title: 'Edited while published' })
})

test('publishes a draft only after confirmation and does not publish twice', async ({ page, workflow }) => {
  workflow.state.assignments = [f.assignment()]
  await openAssignments(page)
  await page.goto(`/teacher/assignments/${f.assignmentId}`)
  await expect(page.getByRole('heading', { name: 'Example science task', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Publish assignment', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Publish assignment?' })).toBeVisible()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Cancel' })).toBeFocused()
  expect(workflow.calls.filter(({ key, method }) => key === 'assignment' && method === 'PATCH')).toHaveLength(0)
  await page.getByRole('button', { name: 'Confirm publish', exact: true }).click()
  await expect(page.getByText('Published · Due 2026-12-20 · Maximum marks 100')).toBeVisible()
  expect(workflow.calls.filter(({ key, method }) => key === 'assignment' && method === 'PATCH').map(({ body }) => body))
    .toEqual([{ status: 'published' }])
  expect(workflow.state.notifications).toEqual([f.assignmentId])
})

test('archives with a required reason after confirmation and does not retry uncertain writes', async ({ page, workflow }) => {
  workflow.state.assignments = [f.assignment()]
  await openAssignments(page)
  await page.goto(`/teacher/assignments/${f.assignmentId}`)
  await expect(page.getByRole('heading', { name: 'Example science task', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Archive assignment', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Archive assignment?' })).toBeVisible()
  await expect(page.getByLabel('Archive reason')).toBeFocused()
  expect(workflow.calls.filter(({ key, method }) => key === 'assignment' && method === 'DELETE')).toHaveLength(0)
  await page.getByLabel('Archive reason').fill('No longer needed')
  await page.getByRole('button', { name: 'Confirm archive', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Assignments', exact: true })).toBeVisible()
  expect(workflow.state.assignments[0]).toMatchObject({ archived: true, archiveReason: 'No longer needed' })
  expect(workflow.calls.filter(({ key, method }) => key === 'assignment' && method === 'DELETE').map(({ body }) => body))
    .toEqual([{ reason: 'No longer needed' }])
})

test('does not automatically replay a create whose network outcome is unknown', async ({ page, workflow }) => {
  await openAssignments(page)
  workflow.state.failNextAssignmentCreate = true
  await fillAssignment(page)
  await page.getByRole('button', { name: 'Create draft', exact: true }).click()
  await expect(page.getByText(/A previous creation request may still have succeeded/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toBeDisabled()
  expect(workflow.calls.filter(({ key, method }) => key === 'assignments' && method === 'POST')).toHaveLength(1)
})

test('keeps edit conflicts visible and blocked until assignment and submission reads reconcile', async ({ page, workflow }) => {
  workflow.state.assignments = [f.assignment({ status: 'published' })]
  // The active-submissions response is empty, while the backend still sees the archived historical record.
  workflow.state.submissions = [f.submission({ archived: true })]
  await openAssignments(page)
  await page.goto(`/teacher/assignments/${f.assignmentId}`)
  await expect(page.getByLabel('Maximum marks')).toBeEnabled()

  const originalRead = workflow.replies.assignmentSubmissions
  const heldRead = workflow.hold(originalRead)
  let holdNextRead = false
  workflow.replies.assignmentSubmissions = (call) => holdNextRead ? heldRead.reply(call) : originalRead(call)
  holdNextRead = true

  await page.getByLabel('Maximum marks').fill('120')
  await page.getByRole('button', { name: 'Save permitted edits' }).click()
  await expect(page.getByRole('alert')).toContainText('conflicts with the current state')
  await heldRead.started
  await expect(page.getByRole('button', { name: 'Save permitted edits' })).toBeDisabled()
  expect(workflow.calls.filter(({ key, method }) => key === 'assignment' && method === 'PATCH')).toHaveLength(1)

  heldRead.release()
  await expect(page.getByRole('button', { name: 'Save permitted edits' })).toBeEnabled()
  await expect(page.getByLabel('Maximum marks')).toHaveValue('100')
  await expect(page.getByRole('alert')).toContainText('conflicts with the current state')

  await page.getByLabel('Title').fill('Ordinary edit after reconciliation')
  await page.getByRole('button', { name: 'Save permitted edits' }).click()
  await expect(page.getByRole('heading', { name: 'Ordinary edit after reconciliation', exact: true })).toBeVisible()
  expect(workflow.calls.filter(({ key, method }) => key === 'assignment' && method === 'PATCH').map(({ body }) => body))
    .toEqual([{ maxMarks: 120 }, { title: 'Ordinary edit after reconciliation' }])
})

test('keeps edits blocked when conflict reconciliation fails until explicit retry succeeds', async ({ page, workflow }) => {
  workflow.state.assignments = [f.assignment({ status: 'published' })]
  workflow.state.submissions = [f.submission({ archived: true })]
  await openAssignments(page)
  await page.goto(`/teacher/assignments/${f.assignmentId}`)
  await expect(page.getByLabel('Maximum marks')).toBeEnabled()

  const originalRead = workflow.replies.assignmentSubmissions
  let failNextRead = false
  workflow.replies.assignmentSubmissions = (call) => {
    if (failNextRead) {
      failNextRead = false
      return workflowFailure(500, 'INTERNAL')
    }
    return originalRead(call)
  }
  failNextRead = true
  await page.getByLabel('Maximum marks').fill('120')
  await page.getByRole('button', { name: 'Save permitted edits' }).click()
  await expect(page.getByText('Editing remains blocked until both assignment and submission data refresh successfully.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save permitted edits' })).toBeDisabled()
  expect(workflow.calls.filter(({ key, method }) => key === 'assignment' && method === 'PATCH')).toHaveLength(1)

  await page.getByRole('button', { name: 'Retry reconciliation' }).click()
  await expect(page.getByRole('button', { name: 'Save permitted edits' })).toBeEnabled()
  await expect(page.getByLabel('Maximum marks')).toHaveValue('100')
  await expect(page.getByText('Editing remains blocked until both assignment and submission data refresh successfully.')).toHaveCount(0)
  expect(workflow.calls.filter(({ key, method }) => key === 'assignment' && method === 'PATCH')).toHaveLength(1)
})

test('keeps the assignment editor hidden after a conflict and denial until submissions access returns', async ({ page, workflow }) => {
  workflow.state.assignments = [f.assignment({ status: 'draft' })]
  workflow.state.submissions = [f.submission()]
  await openAssignments(page)
  await page.goto(`/teacher/assignments/${f.assignmentId}`)
  await expect(page.getByRole('button', { name: 'Publish assignment' })).toBeVisible()
  workflow.replies.submission = () => 'network-failure'
  await page.getByLabel(`Marks for ${f.students[0].name}`).fill('60')
  await page.getByLabel(`Feedback for ${f.students[0].name}`).fill('Review the explanation.')
  await page.getByRole('button', { name: 'Save grade' }).click()
  await expect(page.getByText(/the earlier write outcome remains inconclusive/)).toBeVisible()

  const originalAssignment = workflow.replies.assignment
  const originalSubmissions = workflow.replies.assignmentSubmissions
  const denied = workflowFailure(403, 'FORBIDDEN')
  const repeatedDenial = workflow.hold(denied)
  const restored = workflow.hold(originalSubmissions)
  workflow.replies.assignment = (call) => call.method === 'PATCH' ? workflowFailure(409, 'CONFLICT') : originalAssignment(call)
  workflow.replies.assignmentSubmissions = () => denied
  await page.getByLabel('Title').fill('Conflicting title')
  await page.getByRole('button', { name: 'Save permitted edits' }).click()

  const expectProtectedContentAbsent = async () => {
    await expect(page.getByRole('heading', { name: 'Edit assignment' })).toHaveCount(0)
    await expect(page.getByLabel('Title', { exact: true })).toHaveCount(0)
    for (const name of ['Save permitted edits', 'Publish assignment', 'Archive assignment', 'Save grade', 'Retry grading']) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
    }
    await expect(page.getByText('Synthetic submitted work')).toHaveCount(0)
    await expect(page.getByText(f.students[0].name, { exact: true })).toHaveCount(0)
    await expect(page.getByText('Review the explanation.', { exact: true })).toHaveCount(0)
    await expect(page.getByText('A grading outcome remains unresolved. Protected submission details are hidden until an authorized submissions read succeeds.')).toBeVisible()
  }
  const recheck = page.getByRole('button', { name: 'Recheck submission access' })
  await expect(page.getByText('This request conflicts with the current state.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  await expectProtectedContentAbsent()

  workflow.replies.assignmentSubmissions = repeatedDenial.reply
  await recheck.click()
  await repeatedDenial.started
  await expect(page.getByRole('heading', { level: 1, name: workflow.state.assignments[0].title })).toBeVisible()
  await expect(page.getByText('Loading authorized submissions…')).toBeVisible()
  await expectProtectedContentAbsent()
  repeatedDenial.release()
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  await expectProtectedContentAbsent()

  workflow.replies.assignmentSubmissions = () => workflowFailure(500, 'INTERNAL')
  await recheck.click()
  const retry = page.getByRole('button', { name: 'Retry reconciliation' })
  await expect(retry).toBeVisible()
  await expectProtectedContentAbsent()

  workflow.state.submissions = [f.submission({ marks: 60, feedback: 'Review the explanation.' })]
  workflow.replies.assignmentSubmissions = restored.reply
  await retry.click()
  await restored.started
  await expect(page.getByRole('heading', { level: 1, name: workflow.state.assignments[0].title })).toBeVisible()
  await expectProtectedContentAbsent()
  restored.release()
  await expect(page.getByRole('heading', { name: 'Edit assignment' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save permitted edits' })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Publish assignment' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Archive assignment' })).toBeVisible()
  await expect(page.getByText('Marks: 60 / 100')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save grade' })).toHaveCount(0)
  expect(workflow.calls.filter(({ method }) => method === 'PATCH').map(({ key }) => key)).toEqual(['submission', 'assignment'])
})

for (const operation of ['Publish', 'Archive', 'Edit']) {
  test(`keeps access hidden after a completed edit conflict and direct ${operation} denial`, async ({ page, workflow }) => {
    const draft = operation === 'Publish'
    workflow.state.assignments = [f.assignment({ status: draft ? 'draft' : 'published' })]
    workflow.state.submissions = [f.submission()]
    const assignmentReply = workflow.replies.assignment
    const submissionsReply = workflow.replies.assignmentSubmissions
    await openAssignments(page)
    await page.goto(`/teacher/assignments/${f.assignmentId}`)
    await expect(page.getByText('Synthetic submitted work')).toBeVisible()
    if (operation === 'Archive') {
      workflow.replies.submission = () => 'network-failure'
      await page.getByLabel(`Marks for ${f.students[0].name}`).fill('60')
      await page.getByLabel(`Feedback for ${f.students[0].name}`).fill('Unconfirmed grading feedback')
      await page.getByRole('button', { name: 'Save grade' }).click()
      await expect(page.getByRole('button', { name: 'Retry grading' })).toBeDisabled()
    }

    workflow.replies.assignment = (call) => call.method === 'PATCH'
      ? workflowFailure(409, 'CONFLICT') : assignmentReply(call)
    const writes = () => workflow.calls.filter(({ key, method }) => key === 'assignment' && method !== 'GET')
    const detailsReads = () => workflow.calls.filter(({ key, method }) => key === 'assignment' && method === 'GET')
    const conflictReads = detailsReads().length
    await page.getByLabel('Title').fill('Conflicting title')
    await page.getByRole('button', { name: 'Save permitted edits' }).click()
    await expect(page.getByText('This request conflicts with the current state.')).toBeVisible()
    await expect(page.getByLabel('Title')).toHaveValue(workflow.state.assignments[0].title)
    await expect(page.getByRole('button', { name: 'Save permitted edits' })).toBeEnabled()
    expect(detailsReads()).toHaveLength(conflictReads + 1)
    expect(writes()).toHaveLength(1)

    const denied = workflowFailure(403, 'FORBIDDEN')
    const held = workflow.hold(denied)
    workflow.replies.assignment = (call) => call.method === 'GET' ? assignmentReply(call) : denied
    workflow.replies.assignmentSubmissions = held.reply
    const beforeDenial = detailsReads().length
    if (operation === 'Edit') {
      await page.getByLabel('Title').fill('Denied edit')
      await page.getByRole('button', { name: 'Save permitted edits' }).click()
    } else {
      await page.getByRole('button', { name: `${operation} assignment`, exact: true }).click()
      if (operation === 'Archive') await page.getByLabel('Archive reason').fill('Superseded assignment')
      await page.getByRole('button', { name: `Confirm ${operation.toLowerCase()}`, exact: true }).click()
    }
    await held.started
    const expectProtectedContentAbsent = async () => {
      await expect(page.getByRole('heading', { name: 'Edit assignment' })).toHaveCount(0)
      await expect(page.getByLabel('Title', { exact: true })).toHaveCount(0)
      await expect(page.getByText(workflow.state.assignments[0].description, { exact: true })).toHaveCount(0)
      await expect(page.getByRole('heading', { name: workflow.state.assignments[0].title, exact: true })).toHaveCount(0)
      await expect(page.getByText('Synthetic submitted work')).toHaveCount(0)
      await expect(page.getByText(f.students[0].name, { exact: true })).toHaveCount(0)
      for (const name of ['Save permitted edits', 'Publish assignment', 'Archive assignment', 'Save grade', 'Retry grading']) {
        await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
      }
      if (operation === 'Archive') {
        await expect(page.getByText(/A grading outcome remains unresolved/)).toBeVisible()
        await expect(page.getByText('Unconfirmed grading feedback', { exact: true })).toHaveCount(0)
      }
    }
    await expectProtectedContentAbsent()
    await expect.poll(() => detailsReads().length).toBe(beforeDenial + 1)
    await detailsReads().at(-1).settled
    await expectProtectedContentAbsent()
    held.release()
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()

    const recheck = page.getByRole('button', { name: 'Recheck submission access' })
    workflow.replies.assignmentSubmissions = () => denied
    await recheck.click()
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
    await expectProtectedContentAbsent()
    workflow.replies.assignmentSubmissions = () => 'network-failure'
    await recheck.click()
    await expect(page.getByRole('heading', { name: 'Unable to load assignment submissions' })).toBeVisible()
    await expectProtectedContentAbsent()
    const freshDetails = workflow.hold(assignmentReply)
    workflow.replies.assignment = freshDetails.reply
    workflow.replies.assignmentSubmissions = submissionsReply
    const priorSubmissions = workflow.calls.filter(({ key }) => key === 'assignmentSubmissions').length
    await recheck.click()
    await freshDetails.started
    await expect.poll(() => workflow.calls.filter(({ key }) => key === 'assignmentSubmissions').length).toBe(priorSubmissions + 1)
    await workflow.calls.filter(({ key }) => key === 'assignmentSubmissions').at(-1).settled
    await expectProtectedContentAbsent()
    freshDetails.release()
    workflow.replies.assignment = assignmentReply
    await expect(page.getByRole('button', { name: 'Save permitted edits' })).toBeEnabled()
    await expect(page.getByRole('button', { name: 'Archive assignment' })).toBeEnabled()
    if (operation === 'Archive') {
      await expect(page.getByRole('button', { name: 'Retry grading' })).toBeDisabled()
      await expect(page.getByRole('button', { name: 'Acknowledge grading retry risk' })).toBeVisible()
      expect(workflow.calls.filter(({ key, method }) => key === 'submission' && method === 'PATCH')).toHaveLength(1)
    } else {
      await expect(page.getByRole('button', { name: 'Save grade' })).toBeEnabled()
    }
    await expect(page.getByRole('button', { name: 'Publish assignment' })).toHaveCount(draft ? 1 : 0)
    expect(writes()).toHaveLength(2)
    expect(writes().at(-1).method).toBe(operation === 'Archive' ? 'DELETE' : 'PATCH')
    await page.getByLabel('Title').fill('Saved after authorization')
    await page.getByRole('button', { name: 'Save permitted edits' }).click()
    await expect(page.getByRole('heading', { name: 'Saved after authorization', exact: true })).toBeVisible()
    expect(writes().at(-1).body).toEqual({ title: 'Saved after authorization' })
    expect(writes()).toHaveLength(3)
  })
}

test('after an uncertain create, reload waits for a successful authorized assignments read', async ({ page, workflow }) => {
  await openAssignments(page)
  workflow.state.failNextAssignmentCreate = true
  await fillAssignment(page)
  await page.getByRole('button', { name: 'Create draft', exact: true }).click()
  await expect(page.getByText(/A previous creation request may still have succeeded/)).toBeVisible()

  const originalRead = workflow.replies.assignments
  const heldRead = workflow.hold(originalRead)
  workflow.replies.assignments = (call) => call.method === 'GET' ? heldRead.reply(call) : originalRead(call)
  await page.reload()
  await heldRead.started
  await expect(page.getByText('Loading assignments…')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toHaveCount(0)
  expect(workflow.calls.filter(({ key, method }) => key === 'assignments' && method === 'POST')).toHaveLength(1)

  heldRead.release()
  await expect(page.getByRole('button', { name: 'I reviewed the assignments list; allow another creation' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'I reviewed the assignments list; allow another creation' }).click()
  await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toBeEnabled()
  expect(workflow.calls.filter(({ key, method }) => key === 'assignments' && method === 'GET').length).toBeGreaterThanOrEqual(2)
  expect(workflow.calls.filter(({ key, method }) => key === 'assignments' && method === 'POST')).toHaveLength(1)
})

test('after reload, a failed assignments reconciliation keeps creation blocked until retry succeeds', async ({ page, workflow }) => {
  await openAssignments(page)
  workflow.state.failNextAssignmentCreate = true
  await fillAssignment(page)
  await page.getByRole('button', { name: 'Create draft', exact: true }).click()
  await expect(page.getByText(/A previous creation request may still have succeeded/)).toBeVisible()

  const originalRead = workflow.replies.assignments
  let failReconciliation = true
  workflow.replies.assignments = (call) => {
    if (call.method === 'GET' && failReconciliation) {
      return workflowFailure(500, 'INTERNAL')
    }
    return originalRead(call)
  }
  await page.reload()
  await expect(page.getByText(/Creation remains blocked until the authorized assignment list refreshes successfully\./)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toHaveCount(0)
  failReconciliation = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('button', { name: 'I reviewed the assignments list; allow another creation' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'I reviewed the assignments list; allow another creation' }).click()
  await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toBeEnabled()
  expect(workflow.calls.filter(({ key, method }) => key === 'assignments' && method === 'POST')).toHaveLength(1)
})

test('grades a submission with zero marks and reconciles the saved result without replay', async ({ page, workflow }) => {
  workflow.state.assignments = [f.assignment({ status: 'published' })]
  workflow.state.submissions = [f.submission()]
  await openAssignments(page)
  await page.goto(`/teacher/assignments/${f.assignmentId}`)
  await expect(page.getByRole('heading', { name: f.students[0].name, exact: true })).toBeVisible()
  await expect(page.getByText(`· ${f.classNames[0].name} · ${f.cedar.name} · ${f.science.name}`, { exact: true })).toBeVisible()
  const gradeFeedback = page.getByLabel(`Feedback for ${f.students[0].name}`)
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await gradeFeedback.focus()
    await expect(gradeFeedback).toBeFocused()
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
  }
  await page.getByLabel(`Marks for ${f.students[0].name}`).fill('0')
  await page.getByLabel(`Feedback for ${f.students[0].name}`).fill('Keep practising this topic.')
  await page.getByRole('button', { name: 'Save grade' }).click()
  await expect(page.getByText('Marks: 0 / 100')).toBeVisible()
  await expect(page.getByText('Feedback: Keep practising this topic.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save grade' })).toHaveCount(0)
  const gradingCalls = workflow.calls.filter(({ key, method }) => key === 'submission' && method === 'PATCH')
  expect(gradingCalls).toHaveLength(1)
  expect(gradingCalls[0].body).toEqual({ marks: 0, feedback: 'Keep practising this topic.' })
  expect(workflow.state.submissions[0]).toMatchObject({ marks: 0, feedback: 'Keep practising this topic.' })
})

test('allocation revocation hides cached submission details and grade controls after a denied fresh read', async ({ page, workflow }) => {
  workflow.state.assignments = [f.assignment({ status: 'published' })]
  workflow.state.submissions = [f.submission()]
  await openAssignments(page)
  await page.goto(`/teacher/assignments/${f.assignmentId}`)
  await expect(page.getByText('Synthetic submitted work')).toBeVisible()
  await expect(page.getByLabel(`Marks for ${f.students[0].name}`)).toBeVisible()

  workflow.replies.assignmentSubmissions = () => workflowFailure(403, 'FORBIDDEN')
  workflow.replies.submission = 'network-failure'
  await page.getByLabel(`Marks for ${f.students[0].name}`).fill('80')
  await page.getByLabel(`Feedback for ${f.students[0].name}`).fill('Review completed.')
  await page.getByRole('button', { name: 'Save grade' }).click()
  await expect(page.getByText('Protected submission details are hidden until an authorized submissions read succeeds.')).toBeVisible()
  await expect(page.getByText('Synthetic submitted work')).toBeHidden()
  await expect(page.getByRole('heading', { name: f.students[0].name, exact: true })).toBeHidden()
  await expect(page.getByRole('button', { name: 'Retry grading' })).toBeHidden()
  expect(workflow.calls.filter(({ key, method }) => key === 'submission' && method === 'PATCH')).toHaveLength(1)
})

test('a grading 403 hides protected data and assignment controls until a fresh authorized submissions read', async ({ page, workflow }) => {
  workflow.state.submissions = [f.submission()]
  const original = workflow.replies.assignmentSubmissions
  const deniedRead = workflow.hold(workflowFailure(403, 'FORBIDDEN'))
  await openAssignments(page)
  await page.goto(`/teacher/assignments/${f.assignmentId}`)
  await expect(page.getByRole('button', { name: 'Publish assignment' })).toBeVisible()
  workflow.replies.submission = () => workflowFailure(403, 'FORBIDDEN')
  workflow.replies.assignmentSubmissions = deniedRead.reply
  await page.getByLabel(`Marks for ${f.students[0].name}`).fill('80')
  await page.getByLabel(`Feedback for ${f.students[0].name}`).fill('Review completed.')
  await page.getByRole('button', { name: 'Save grade' }).click()
  await deniedRead.started
  const expectHidden = async () => {
    await expect(page.getByText('Synthetic submitted work')).toHaveCount(0)
    await expect(page.getByText(f.students[0].name, { exact: true })).toHaveCount(0)
    for (const name of ['Save grade', 'Publish assignment', 'Archive assignment', 'Save permitted edits']) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
    }
  }
  await expectHidden()
  deniedRead.release()
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  await expectHidden()
  workflow.replies.assignmentSubmissions = original
  await page.getByRole('button', { name: 'Recheck submission access' }).click()
  await expect(page.getByText('Synthetic submitted work')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Publish assignment' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save grade' })).toBeEnabled()
  expect(workflow.calls.filter(({ key, method }) => key === 'submission' && method === 'PATCH')).toHaveLength(1)
})

for (const [operation, width, writeStatus] of [
  ['Edit', 390, 404], ['Publish', 768, 409], ['Archive', 1440, 404], ['Grade', 390, 404],
]) {
  test(`${operation} ${writeStatus} rechecks unavailable assignment access at ${width}px`, async ({ page, workflow }) => {
    await page.setViewportSize({ width, height: 900 })
    workflow.state.assignments = [f.assignment({ status: operation === 'Publish' ? 'draft' : 'published' })]
    workflow.state.submissions = operation === 'Publish' ? [] : [f.submission()]
    const [record] = workflow.state.assignments
    const readAssignment = workflow.replies.assignment
    const readSubmissions = workflow.replies.assignmentSubmissions
    const unavailable = workflowFailure(404, 'NOT_FOUND')
    const reads = workflow.hold(unavailable)
    await openAssignments(page)
    await page.goto(`/teacher/assignments/${f.assignmentId}`)
    await expect(page.getByRole('button', { name: 'Archive assignment' })).toBeEnabled()
    await expect.poll(() => page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
    workflow.replies.assignment = (call) => call.method === 'GET' ? reads.reply(call) :
      writeStatus === 409 ? workflowFailure(409, 'CONFLICT') : unavailable
    workflow.replies.assignmentSubmissions = unavailable
    workflow.replies.submission = unavailable

    if (operation === 'Edit') {
      await page.getByLabel('Title').fill('Edited synthetic title')
      await page.getByRole('button', { name: 'Save permitted edits' }).click()
    } else if (operation === 'Grade') {
      await page.getByLabel(`Marks for ${f.students[0].name}`).fill('25')
      await page.getByLabel(`Feedback for ${f.students[0].name}`).fill('Reviewed.')
      await page.getByRole('button', { name: 'Save grade' }).click()
    } else {
      await page.getByRole('button', { name: `${operation} assignment`, exact: true }).click()
      if (operation === 'Archive') await page.getByLabel('Archive reason').fill('Superseded assignment')
      await page.getByRole('button', { name: `Confirm ${operation.toLowerCase()}` }).click()
    }

    const expectHidden = async () => {
      await expect(page.getByText(record.description, { exact: true })).toHaveCount(0)
      await expect(page.getByText('Synthetic submitted work')).toHaveCount(0)
      for (const name of ['Publish assignment', 'Archive assignment', 'Save permitted edits', 'Save grade']) {
        await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
      }
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
    await expectHidden()
    const pendingRead = await reads.started
    reads.release()
    await pendingRead.settled
    await expect(page.getByRole('heading', { name: 'Teacher data unavailable' }).first()).toBeVisible()
    await expectHidden()

    workflow.replies.assignment = readAssignment
    workflow.replies.assignmentSubmissions = readSubmissions
    await page.getByRole('button', { name: writeStatus === 409 ? 'Retry reconciliation' : 'Recheck submission access' }).first().click()
    await expect(page.getByRole('heading', { level: 1, name: record.title })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Archive assignment' })).toBeEnabled()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(workflow.calls.filter(({ method }) => !['GET', 'OPTIONS'].includes(method))).toHaveLength(1)
  })
}

test('validates grading fields and never offers grading for a saved zero mark', async ({ page, workflow }) => {
  workflow.state.assignments = [f.assignment({ status: 'published' })]
  workflow.state.submissions = [f.submission()]
  await openAssignments(page)
  await page.goto(`/teacher/assignments/${f.assignmentId}`)
  await page.getByLabel(`Marks for ${f.students[0].name}`).fill('101')
  await page.getByLabel(`Feedback for ${f.students[0].name}`).fill('Valid-looking feedback')
  await page.getByRole('button', { name: 'Save grade' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'within the assignment maximum' })).toBeVisible()
  expect(workflow.calls.filter(({ key, method }) => key === 'submission' && method === 'PATCH')).toHaveLength(0)

  workflow.state.submissions[0].marks = 0
  workflow.state.submissions[0].feedback = 'Saved zero.'
  await page.reload()
  await expect(page.getByText('Marks: 0 / 100')).toBeVisible()
  await expect(page.getByText('Feedback: Saved zero.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save grade' })).toHaveCount(0)
})

test('requires marks before grading and does not convert an empty field to zero', async ({ page, workflow }) => {
  workflow.state.assignments = [f.assignment({ status: 'published' })]
  workflow.state.submissions = [f.submission()]
  await openAssignments(page)
  await page.goto(`/teacher/assignments/${f.assignmentId}`)
  await expect(page.getByRole('heading', { name: f.students[0].name, exact: true })).toBeVisible()
  await page.getByLabel(`Feedback for ${f.students[0].name}`).fill('A required grade.')
  await page.getByRole('button', { name: 'Save grade' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'whole-number marks' })).toBeVisible()
  expect(workflow.calls.filter(({ key, method }) => key === 'submission' && method === 'PATCH')).toHaveLength(0)
})

test('reconciles an uncertain grade from a fresh submission read without automatic replay', async ({ page, workflow }) => {
  workflow.state.assignments = [f.assignment({ status: 'published' })]
  workflow.state.submissions = [f.submission()]
  workflow.state.failNextGradeAfterWrite = true
  await openAssignments(page)
  await page.goto(`/teacher/assignments/${f.assignmentId}`)
  await page.getByLabel(`Marks for ${f.students[0].name}`).fill('100')
  await page.getByLabel(`Feedback for ${f.students[0].name}`).fill('Full marks.')
  await page.getByRole('button', { name: 'Save grade' }).click()
  await expect(page.getByText('Marks: 100 / 100')).toBeVisible()
  await expect(page.getByText('Current server values match the attempted changes. The outcome of the earlier request remains unknown.')).toBeVisible()
  await expect(page.getByText('Feedback: Full marks.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save grade' })).toHaveCount(0)
  expect(workflow.calls.filter(({ key, method }) => key === 'submission' && method === 'PATCH')).toHaveLength(1)
  expect(workflow.calls.filter(({ key, method }) => key === 'assignmentSubmissions' && method === 'GET').length).toBeGreaterThan(1)
})

test('requires explicit acknowledgement before retrying an inconclusive grade', async ({ page, workflow }) => {
  workflow.state.assignments = [f.assignment({ status: 'published' })]
  workflow.state.submissions = [f.submission()]
  workflow.replies.submission = () => 'network-failure'
  await openAssignments(page)
  await page.goto(`/teacher/assignments/${f.assignmentId}`)
  await page.getByLabel(`Marks for ${f.students[0].name}`).fill('60')
  await page.getByLabel(`Feedback for ${f.students[0].name}`).fill('Review the explanation.')
  await page.getByRole('button', { name: 'Save grade' }).click()
  await expect(page.getByText('The refreshed list does not show a grade, but the earlier write outcome remains inconclusive.')).toBeVisible()
  const retry = page.getByRole('button', { name: 'Retry grading' })
  await expect(retry).toBeDisabled()
  expect(workflow.calls.filter(({ key, method }) => key === 'submission' && method === 'PATCH')).toHaveLength(1)
  await page.getByRole('button', { name: 'Acknowledge grading retry risk' }).click()
  await expect(retry).toBeEnabled()
  expect(workflow.calls.filter(({ key, method }) => key === 'submission' && method === 'PATCH')).toHaveLength(1)
})

test('a grading 409 triggers a fresh submissions read and never automatically retries', async ({ page, workflow }) => {
  workflow.state.assignments = [f.assignment({ status: 'published' })]
  workflow.state.submissions = [f.submission()]
  workflow.replies.submission = () => workflowFailure(409, 'CONFLICT')
  await openAssignments(page)
  await page.goto(`/teacher/assignments/${f.assignmentId}`)
  await page.getByLabel(`Marks for ${f.students[0].name}`).fill('40')
  await page.getByLabel(`Feedback for ${f.students[0].name}`).fill('Please review the method.')
  await page.getByRole('button', { name: 'Save grade' }).click()
  await expect(page.getByText('The refreshed list does not show a grade, but the earlier write outcome remains inconclusive.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Acknowledge grading retry risk' })).toBeVisible()
  expect(workflow.calls.filter(({ key, method }) => key === 'submission' && method === 'PATCH')).toHaveLength(1)
  expect(workflow.calls.filter(({ key, method }) => key === 'assignmentSubmissions' && method === 'GET').length).toBeGreaterThan(1)
})

test('a rejected acknowledged grade retry preserves the original uncertainty and requires fresh acknowledgement', async ({ page, workflow }) => {
  workflow.state.assignments = [f.assignment({ status: 'published' })]
  workflow.state.submissions = [f.submission()]
  let attempt = 0
  workflow.replies.submission = () => ++attempt === 1 ? 'network-failure' : workflowFailure(400, 'INVALID')
  await openAssignments(page)
  await page.goto(`/teacher/assignments/${f.assignmentId}`)
  await page.getByLabel(`Marks for ${f.students[0].name}`).fill('55')
  await page.getByLabel(`Feedback for ${f.students[0].name}`).fill('Review the working.')
  await page.getByRole('button', { name: 'Save grade' }).click()
  await page.getByRole('button', { name: 'Acknowledge grading retry risk' }).click()
  await page.getByRole('button', { name: 'Retry grading' }).click()
  await expect(page.getByText(/The retry was rejected\. The earlier grading attempt remains unresolved/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Acknowledge grading retry risk' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Retry grading' })).toBeDisabled()
  expect(workflow.calls.filter(({ key, method }) => key === 'submission' && method === 'PATCH')).toHaveLength(2)
})

test('keeps the unresolved warning when reconciliation removes the submission from the active list', async ({ page, workflow }) => {
  workflow.state.assignments = [f.assignment({ status: 'published' })]
  workflow.state.submissions = [f.submission()]
  workflow.replies.submission = () => 'network-failure'
  let reads = 0
  workflow.replies.assignmentSubmissions = () => ++reads === 1 ? workflowSuccess([f.submission()]) : workflowSuccess([])
  await openAssignments(page)
  await page.goto(`/teacher/assignments/${f.assignmentId}`)
  await page.getByLabel(`Marks for ${f.students[0].name}`).fill('45')
  await page.getByLabel(`Feedback for ${f.students[0].name}`).fill('Needs another pass.')
  await page.getByRole('button', { name: 'Save grade' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'A grading outcome remains unresolved, but the submission is no longer in the active authorized list' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Retry grading' })).toHaveCount(0)
  expect(workflow.calls.filter(({ key, method }) => key === 'submission' && method === 'PATCH')).toHaveLength(1)
})
