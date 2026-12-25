import { dashboardHeading, logIn } from '../../../../e2e/helpers/portal.js'
import { mockPassword } from '../../../../e2e/fixtures/mock-api.js'
import { workflowFailure, workflowFixtures as f } from './response-fixtures.js'
import { test, expect } from './workflow-mock.js'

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

test('lists assignments with pagination and opens the selected details page', async ({ page, workflow }) => {
  workflow.state.assignments = Array.from({ length: 26 }, (_, index) => f.assignment({
    _id: id(100 + index), title: `Synthetic assignment ${index + 1}`,
  }))
  await openAssignments(page)
  await expect(page.getByRole('heading', { name: 'Synthetic assignment 1', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Synthetic assignment 26', exact: true })).toHaveCount(0)
  const originalRead = workflow.replies.assignments
  const heldRead = workflow.hold(originalRead)
  workflow.replies.assignments = (call) => call.method === 'GET' && call.query.page === '2' ? heldRead.reply(call) : originalRead(call)
  await page.getByRole('button', { name: 'Next page' }).click()
  await heldRead.started
  await expect(page.getByText('Loading assignments…')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Synthetic assignment 1', exact: true })).toHaveCount(0)
  heldRead.release()
  await expect(page.getByRole('heading', { name: 'Synthetic assignment 26', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'View assignment' }).click()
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
  await expect(page.getByText(/The save outcome is unconfirmed\. No automatic retry was made\./)).toBeVisible()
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

test('after an uncertain create, reload waits for a successful authorized assignments read', async ({ page, workflow }) => {
  await openAssignments(page)
  workflow.state.failNextAssignmentCreate = true
  await fillAssignment(page)
  await page.getByRole('button', { name: 'Create draft', exact: true }).click()
  await expect(page.getByText(/The save outcome is unconfirmed\. No automatic retry was made\./)).toBeVisible()

  const originalRead = workflow.replies.assignments
  const heldRead = workflow.hold(originalRead)
  workflow.replies.assignments = (call) => call.method === 'GET' ? heldRead.reply(call) : originalRead(call)
  await page.reload()
  await heldRead.started
  await expect(page.getByText('Loading assignments…')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toHaveCount(0)
  expect(workflow.calls.filter(({ key, method }) => key === 'assignments' && method === 'POST')).toHaveLength(1)

  heldRead.release()
  await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toBeEnabled()
  expect(workflow.calls.filter(({ key, method }) => key === 'assignments' && method === 'GET')).toHaveLength(2)
  expect(workflow.calls.filter(({ key, method }) => key === 'assignments' && method === 'POST')).toHaveLength(1)
})

test('after reload, a failed assignments reconciliation keeps creation blocked until retry succeeds', async ({ page, workflow }) => {
  await openAssignments(page)
  workflow.state.failNextAssignmentCreate = true
  await fillAssignment(page)
  await page.getByRole('button', { name: 'Create draft', exact: true }).click()
  await expect(page.getByText(/The save outcome is unconfirmed\. No automatic retry was made\./)).toBeVisible()

  const originalRead = workflow.replies.assignments
  let failNextRead = true
  workflow.replies.assignments = (call) => {
    if (call.method === 'GET' && failNextRead) {
      failNextRead = false
      return workflowFailure(500, 'INTERNAL')
    }
    return originalRead(call)
  }
  await page.reload()
  await expect(page.getByText(/Creation remains blocked until the authorized assignment list refreshes successfully\./)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toBeEnabled()
  expect(workflow.calls.filter(({ key, method }) => key === 'assignments' && method === 'POST')).toHaveLength(1)
})
