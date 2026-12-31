import { mockPassword } from '../../../../e2e/fixtures/mock-api.js'
import { apiBase, logIn, portalOrigin } from '../../../../e2e/helpers/portal.js'
import { workflowFixtures as f, workflowFailure, workflowSuccess } from '../tests/response-fixtures.js'
import { test, expect, expectNoPageOverflow } from '../tests/workflow-mock.js'

const mountPath = '/src/features/teacher/resources/test-mount.js'
const id = (n) => n.toString(16).padStart(24, '0')
const sample = (n, changes = {}) => ({ _id: id(n), teacherId: f.teacherId, sectionId: f.cedar._id,
  subjectId: f.science._id, title: `Example resource ${n}`, description: 'Synthetic resource description', archived: false, ...changes })
const headers = { 'Access-Control-Allow-Origin': portalOrigin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS' }
const failed = workflowFailure(500, 'INTERNAL')
const forbidden = workflowFailure(403, 'FORBIDDEN')

async function mockResources(page, workflow, rows = []) {
  const state = { rows, calls: [], denyList: false, denyDetail: false, denyWrite: false }
  let issued
  let nextId = 200
  function authorized(row, actorId) {
    return row.teacherId === actorId && !row.archived && workflow.state.allocations.some(({ teacherId, sectionId, subjectId }) =>
      teacherId === actorId && sectionId._id === row.sectionId && subjectId._id === row.subjectId)
  }
  page.on('response', (response) => {
    if (response.status() === 200 && [apiBase + '/auth/login', apiBase + '/auth/refresh'].includes(response.url())) {
      issued = response.json().then((body) => body.data)
    }
  })
  await page.route((url) => url.href.startsWith(apiBase + '/teacher/resources') &&
    /^\/api\/v1\/teacher\/resources(?:\/[a-f0-9]{24})?$/.test(url.pathname), async (route) => {
    const request = route.request()
    const method = request.method()
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const session = await issued
    expect(await request.headerValue('authorization')).toBe(`Bearer ${session.accessToken}`)
    const actorId = session.user._id
    const url = new URL(request.url())
    const key = url.pathname.split('/').at(-1)
    const resourceId = key === 'resources' ? null : key
    const query = Object.fromEntries(url.searchParams)
    const body = method === 'GET' ? undefined : request.postDataJSON()
    const call = { method, resourceId, actorId, query, body }
    state.calls.push(call)

    function respond() {
      const current = state.rows.find((row) => row._id === resourceId && authorized(row, actorId))
      if (method === 'GET' && resourceId) {
        expect(query).toEqual({})
        return state.denyDetail ? forbidden : current ? workflowSuccess(current) : workflowFailure(404, 'NOT_FOUND')
      }
      if (method === 'GET') {
        expect(Object.keys(query).sort()).toEqual(['limit', 'page'])
        if (state.denyList) return forbidden
        const page = Number(query.page), limit = Number(query.limit)
        const scoped = state.rows.filter((row) => authorized(row, actorId))
        const data = scoped.slice((page - 1) * limit, page * limit)
        return { status: 200, body: { ...workflowSuccess(data).body,
          pagination: { page, limit, total: scoped.length, totalPages: Math.ceil(scoped.length / limit) } } }
      }
      expect(query).toEqual({})
      if (state.denyWrite) return forbidden
      if (method === 'POST') {
        const created = sample(nextId++, { ...body, teacherId: actorId })
        if (!authorized(created, actorId)) return forbidden
        state.rows.unshift(created)
        return workflowSuccess(created, 201)
      }
      if (!current) return forbidden
      if (method === 'PATCH') {
        Object.assign(current, body)
        return workflowSuccess(current)
      }
      expect(method).toBe('DELETE')
      Object.assign(current, { archived: true, archiveReason: body.reason })
      return workflowSuccess(current)
    }

    const response = await (state.override ? state.override(call, respond) : respond())
    if (request.failure()) return
    if (response === 'network-failure') await route.abort('failed')
    else await route.fulfill({ status: response.status, json: response.body, headers })
  })
  return state
}

const writeCalls = (state) => state.calls.filter(({ method }) => method !== 'GET')
const rows = (page) => page.getByRole('region', { name: 'Teacher resources' })
const addButton = (page) => page.getByRole('button', { name: 'Add resource' })
const dialog = (page) => page.getByRole('dialog')

async function mount(page) {
  await page.evaluate(async (path) => { (await import(path)).mountResources() }, mountPath)
  await expect(page.getByRole('heading', { name: 'Resources', exact: true })).toBeVisible()
}

async function open(page, workflow) {
  workflow.mock.nextRead('/teacher/dashboard', workflowSuccess({ allocations: 3, assignments: 0, pendingLeaves: 0 }))
  await page.goto('/login')
  await logIn(page, 'teacher@school.test', mockPassword)
  await expect(page).toHaveURL(/\/teacher\/dashboard$/)
  await mount(page)
}

async function fillCreate(page, title, url = '') {
  await addButton(page).click()
  await dialog(page).getByRole('combobox', { name: 'Allocated section and subject' }).fill('Cedar')
  await page.getByRole('option', { name: /Section Cedar · Science$/ }).click()
  await dialog(page).getByRole('textbox', { name: 'Title' }).fill(title)
  await dialog(page).getByRole('textbox', { name: 'Description' }).fill('A resource for this class')
  if (url) await dialog(page).getByRole('textbox', { name: 'HTTPS URL (optional)' }).fill(url)
}

test('creates, reads, edits and explicitly archives with validated bodies', async ({ page, workflow }) => {
  const state = await mockResources(page, workflow)
  await open(page, workflow)
  await expect(page.getByRole('heading', { name: 'No resources to display' })).toBeVisible()
  await fillCreate(page, 'Example handout', 'https://example.invalid/handout')
  await dialog(page).getByRole('button', { name: 'Create resource' }).click()
  await expect(page.getByText('Resource created.')).toBeVisible()
  await page.getByRole('button', { name: 'View details for Example handout' }).click()
  await expect(dialog(page).getByRole('link', { name: 'Open resource link' })).toHaveAttribute('href', 'https://example.invalid/handout')
  await expect(dialog(page).getByRole('link', { name: 'Open resource link' })).toHaveAttribute('rel', 'noopener noreferrer')
  await expect(dialog(page).getByText('example.invalid', { exact: true })).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Close dialog' }).click()
  await page.getByRole('button', { name: 'Edit Example handout' }).click()
  await expect(dialog(page).getByRole('combobox')).toHaveCount(0)
  await dialog(page).getByRole('textbox', { name: 'Title' }).fill('Revised handout')
  await dialog(page).getByRole('textbox', { name: 'HTTPS URL (optional)' }).fill('')
  await dialog(page).getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Resource updated.')).toBeVisible()
  await page.getByRole('button', { name: 'More actions for Revised handout' }).click()
  await page.getByRole('button', { name: 'Archive Revised handout' }).click()
  await expect(dialog(page).getByRole('textbox', { name: 'Archive reason' })).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  expect(writeCalls(state)).toHaveLength(2)
  await page.getByRole('button', { name: 'More actions for Revised handout' }).click()
  await page.getByRole('button', { name: 'Archive Revised handout' }).click()
  await dialog(page).getByRole('button', { name: 'Confirm archive' }).click()
  await expect(dialog(page).getByText(/Enter an archive reason/)).toBeVisible()
  await dialog(page).getByRole('textbox', { name: 'Archive reason' }).fill('  Replaced by a new handout  ')
  await dialog(page).getByRole('button', { name: 'Confirm archive' }).click()
  await expect(page.getByText('Resource archived.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'No resources to display' })).toBeVisible()
  expect(writeCalls(state).map(({ method, body }) => [method, body])).toEqual([
    ['POST', { sectionId: f.cedar._id, subjectId: f.science._id, title: 'Example handout', description: 'A resource for this class', url: 'https://example.invalid/handout' }],
    ['PATCH', { title: 'Revised handout' }], ['DELETE', { reason: 'Replaced by a new handout' }],
  ])
})

test('validates fields, offers only exact allocation pairs and denies class-teacher-only creation', async ({ page, workflow }) => {
  const state = await mockResources(page, workflow)
  await open(page, workflow)
  await addButton(page).click()
  await dialog(page).getByRole('combobox').fill('Maple')
  await expect(page.getByRole('option', { name: /Maple.*Science/ })).toBeVisible()
  await expect(page.getByRole('option', { name: /Maple.*Mathematics/ })).toHaveCount(0)
  await dialog(page).getByRole('textbox', { name: 'HTTPS URL (optional)' }).fill('http://example.invalid')
  await dialog(page).getByRole('button', { name: 'Create resource' }).click()
  await expect(dialog(page).getByText('Enter a valid HTTPS URL.')).toBeVisible()
  await dialog(page).getByRole('textbox', { name: 'HTTPS URL (optional)' }).fill('https://synthetic@example.invalid')
  await dialog(page).getByRole('button', { name: 'Create resource' }).click()
  await expect(dialog(page).getByText('Enter a valid HTTPS URL.')).toBeVisible()
  await expect(dialog(page).getByText('Select an allocated section and subject.')).toBeVisible()
  await expect(dialog(page).getByRole('textbox', { name: 'Description' })).toHaveAccessibleDescription('Enter a description of 1 to 2000 characters.')
  workflow.state.allocations = []
  expect(workflow.state.dailySections).toHaveLength(1)
  await mount(page)
  await expect(page.getByText(/need a current subject allocation/)).toBeVisible()
  await expect(addButton(page)).toBeDisabled()
  expect(writeCalls(state)).toHaveLength(0)
  expect(workflow.count('classTeacherSections')).toBe(0)
})

test('blocks duplicate creation and retains uncertain recovery through reload and failed rechecks', async ({ page, workflow }) => {
  const state = await mockResources(page, workflow)
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  state.override = async (call, respond) => {
    if (call.method !== 'POST') return state.denyList ? failed : respond()
    respond()
    started.resolve()
    await release.promise
    return 'network-failure'
  }
  await open(page, workflow)
  await fillCreate(page, 'Uncertain handout')
  try {
    await dialog(page).getByRole('button', { name: 'Create resource' }).dblclick()
    await started.promise
    await expect(dialog(page).getByRole('button', { name: 'Create resource' })).toBeDisabled()
    expect(writeCalls(state)).toHaveLength(1)
    await page.reload()
    await mount(page)
  } finally {
    release.resolve()
  }
  await expect(page.getByText(/previous resource change has an unresolved outcome/)).toBeVisible()
  await expect(rows(page).getByRole('rowheader', { name: 'Uncertain handout' })).toBeVisible()
  await expect(addButton(page)).toBeDisabled()
  state.denyList = true
  await page.getByRole('button', { name: 'Review current resources' }).click()
  await expect(page.getByText(/authorized recovery read failed/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Acknowledge unresolved outcome' })).toHaveCount(0)
  state.denyList = false
  await page.getByRole('button', { name: 'Review current resources' }).click()
  await expect(page.getByText(/does not establish whether the earlier request succeeded/)).toBeVisible()
  await page.getByRole('button', { name: 'Acknowledge unresolved outcome' }).click()
  await expect(addButton(page)).toBeEnabled()
  expect(writeCalls(state)).toHaveLength(1)
})

test('discards protected rows after a scope denial and isolates another authenticated teacher', async ({ page, workflow }) => {
  const state = await mockResources(page, workflow, [sample(20)])
  await open(page, workflow)
  await page.getByRole('button', { name: 'Edit Example resource 20' }).click()
  await dialog(page).getByRole('textbox', { name: 'Title' }).fill('Rejected edit')
  const firstTeacherAllocations = workflow.state.allocations
  state.denyWrite = true
  workflow.state.allocations = []
  await dialog(page).getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText(/resource is unavailable in your current teacher scope/)).toBeVisible()
  await expect(rows(page).getByRole('rowheader', { name: 'Example resource 20' })).toHaveCount(0)
  await expect(addButton(page)).toBeDisabled()
  expect(writeCalls(state)).toHaveLength(1)
  workflow.state.allocations = firstTeacherAllocations
  await mount(page)
  await expect(rows(page).getByRole('rowheader', { name: 'Example resource 20' })).toBeVisible()
  await page.getByRole('button', { name: 'View details for Example resource 20' }).click()
  await expect(dialog(page).getByText('Synthetic resource description')).toBeVisible()
  await page.evaluate(async ({ path, password }) => {
    await (await import(path)).switchResourceTestActor({ email: 'teacher2@school.test', password })
  }, { path: mountPath, password: mockPassword })
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'No resources to display' })).toBeVisible()
  expect(state.calls.some(({ actorId }) => actorId === f.otherTeacherId)).toBe(true)
})

test('conceals a cached row when the detail read denies access', async ({ page, workflow }) => {
  const state = await mockResources(page, workflow, [sample(20)])
  await open(page, workflow)
  await expect(rows(page).getByRole('rowheader', { name: 'Example resource 20' })).toBeVisible()
  state.denyDetail = true
  await page.getByRole('button', { name: 'Edit Example resource 20' }).click()
  await expect(dialog(page).getByRole('heading', { name: 'Resource access unavailable' })).toBeVisible()
  await expect(dialog(page).getByRole('button', { name: 'Save changes' })).toHaveCount(0)
  await expect(page.getByText('Example resource 20', { exact: true })).toHaveCount(0)
  const lastReadCount = state.calls.length
  state.denyList = true
  await dialog(page).getByRole('button', { name: 'Close dialog' }).click()
  await expect(page.getByRole('heading', { name: 'Resource access unavailable' })).toBeVisible()
  await expect(addButton(page)).toBeDisabled()
  expect(state.calls.slice(lastReadCount).map(({ method, resourceId }) => [method, resourceId])).toEqual([['GET', null]])
  expect(writeCalls(state)).toHaveLength(0)
})

test('does not send a write when the recovery marker cannot be persisted', async ({ page, workflow }) => {
  const state = await mockResources(page, workflow)
  await open(page, workflow)
  await fillCreate(page, 'Unprotected handout')
  await page.evaluate(() => {
    Object.defineProperty(globalThis.sessionStorage.constructor.prototype, 'setItem', {
      configurable: true,
      value() { throw new Error('Storage unavailable in this test') },
    })
  })
  await dialog(page).getByRole('button', { name: 'Create resource' }).click()
  await expect(page.getByText('Recovery could not be saved. No request was sent.')).toBeVisible()
  await expect(addButton(page)).toBeDisabled()
  expect(writeCalls(state)).toHaveLength(0)
})

test('keeps table scrolling local across breakpoints and hides stale rows during pagination', async ({ page, workflow }) => {
  const state = await mockResources(page, workflow, Array.from({ length: 26 }, (_, n) => sample(n + 30)))
  const requested = Promise.withResolvers()
  const release = Promise.withResolvers()
  state.override = async (call, respond) => {
    if (call.query.page === '2') { requested.resolve(); await release.promise }
    return respond()
  }
  await open(page, workflow)
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(rows(page)).toBeVisible()
    await expectNoPageOverflow(page)
  }
  await page.setViewportSize({ width: 320, height: 900 })
  expect(await rows(page).evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true)
  await rows(page).focus()
  await expect(rows(page)).toBeFocused()
  try {
    await page.getByRole('button', { name: 'Next page' }).click()
    await requested.promise
    await expect(rows(page).getByRole('rowheader', { name: 'Example resource 30' })).toHaveCount(0)
    await expect(rows(page).getByRole('table')).toHaveAttribute('aria-busy', 'true')
  } finally {
    release.resolve()
  }
  await expect(rows(page).getByRole('rowheader', { name: 'Example resource 55' })).toBeVisible()
  await page.getByLabel('Rows per page').selectOption('10')
  await expect(rows(page).getByRole('rowheader', { name: 'Example resource 30' })).toBeVisible()
  expect(state.calls.at(-1).query).toEqual({ page: '1', limit: '10' })
})
