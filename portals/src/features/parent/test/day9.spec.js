import { child, childNames, parentEmails, publishedResult } from '../../../../e2e/fixtures/dashboard-data.js'
import { expect, mockPassword, test } from '../../../../e2e/fixtures/mock-api.js'
import { signOut, apiBase, logIn, portalOrigin } from '../../../../e2e/helpers/portal.js'

const childPath = /^\/parent\/children\/([a-f0-9]{24})\/(leaves|progress|assignments)$/
const selector = (page) => page.getByRole('combobox', { name: 'Select child' })
const payload = { fromDate: '2028-02-29', toDate: '2028-03-01', reason: 'Appointment' }
const firstId = '300000000000000000000001'

async function intercept(page, handler) {
  await page.route((url) => url.href.startsWith(apiBase + '/') &&
    childPath.test(url.pathname.slice('/api/v1'.length)), async (route) => {
    const request = route.request()
    const headers = {
      'Access-Control-Allow-Origin': portalOrigin,
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    expect(Boolean(await request.headerValue('authorization'))).toBe(true)
    const url = new URL(request.url())
    expect(url.search).toBe('')
    const [, id, operation] = childPath.exec(url.pathname.slice('/api/v1'.length))
    const { status = 200, data, code, fieldErrors = {}, onComplete, disconnect } = await handler(id, operation, request)
    try {
      if (request.failure()) return
      if (disconnect) return await route.abort('failed')
      await route.fulfill({ status, headers, json: status < 300 ? { success: true, message: 'OK', data } :
        { success: false, message: code, code, fieldErrors } })
    } finally { onComplete?.() }
  })
}

async function open(page, label, email = parentEmails.primary, studentId = child.a) {
  await page.goto('/login')
  await logIn(page, email, mockPassword)
  await expect(selector(page)).toHaveValue(studentId)
  await page.getByRole('navigation', { name: 'Parent navigation', exact: true })
    .getByRole('link', { name: label, exact: true }).click()
}

async function fillLeave(page) {
  await page.getByLabel('Start date').fill(payload.fromDate)
  await page.getByLabel('End date').fill(payload.toDate)
  await page.getByLabel('Reason', { exact: false }).fill(payload.reason)
}

function pause() {
  const gate = Promise.withResolvers()
  const started = Promise.withResolvers()
  const settled = Promise.withResolvers()
  return { release: gate.resolve, started, settled, wait: gate.promise }
}

test('leave validates dates, preserves fields after rejected requests and refreshes the right history once', async ({ page, mock }) => {
  const parentId = mock.parent.users[parentEmails.primary]._id
  const approved = { _id: firstId, studentId: child.a, parentId, ...payload,
    reason: 'Earlier request', status: 'approved', note: 'Teacher approved.' }
  const gate = pause()
  let rows = [approved]
  let posts = 0
  await intercept(page, async (id, operation, request) => {
    expect(id).toBe(child.a)
    expect(operation).toBe('leaves')
    if (request.method() === 'GET') return { data: rows }
    expect(request.method()).toBe('POST')
    expect(request.postDataJSON()).toEqual(payload)
    posts += 1
    if (posts === 1) return { status: 400, code: 'INVALID', fieldErrors: { reason: 'Check the reason.' } }
    if (posts === 2) return { status: 409, code: 'CONFLICT' }
    gate.started.resolve()
    await gate.wait
    const created = { ...approved, ...payload, _id: '300000000000000000000002', status: 'pending', note: null }
    rows = [...rows, created]
    return { status: 201, data: created }
  })

  try {
    await open(page, 'Leave Requests')
    await expect(page.getByText('Teacher approved.')).toBeVisible()
    await fillLeave(page)
    await page.getByLabel('End date').fill('2028-02-28')
    const submit = page.getByRole('button', { name: 'Submit leave request' })
    await submit.click()
    await expect(page.getByText('End date must be on or after the start date.')).toBeVisible()
    expect(posts).toBe(0)
    await page.getByLabel('End date').fill(payload.toDate)
    await submit.click()
    await expect(page.getByText('Check the reason.')).toBeVisible()
    await submit.click()
    await expect(page.getByRole('alert')).toContainText('overlaps')
    await expect(page.getByLabel('Reason')).toHaveValue(payload.reason)
    await submit.click()
    await gate.started.promise
    await expect(page.getByRole('button', { name: 'Submitting…' })).toBeDisabled()
    await page.locator('form').evaluate((form) => form.requestSubmit())
    expect(posts).toBe(3)
    gate.release()
    await expect(page.getByText('Leave request submitted.')).toBeVisible()
    await expect(page.getByRole('row', { name: /Appointment.*Pending/ })).toBeVisible()
    expect(posts).toBe(3)
  } finally { gate.release() }
})

test('switching children aborts the pending submission UI and ignores its late reply', async ({ page, mock }) => {
  const parentId = mock.parent.users[parentEmails.primary]._id
  const gate = pause()
  let posts = 0
  await intercept(page, async (id, operation, request) => {
    expect(operation).toBe('leaves')
    if (request.method() === 'GET') return { data: [] }
    expect(id).toBe(child.a)
    posts += 1
    gate.started.resolve()
    await gate.wait
    return { status: 201, data: { _id: firstId, studentId: child.a, parentId, ...payload, status: 'pending' },
      onComplete: gate.settled.resolve }
  })
  try {
    await open(page, 'Leave Requests')
    await expect(page.getByRole('heading', { name: 'No leave requests' })).toBeVisible()
    await fillLeave(page)
    await page.getByRole('button', { name: 'Submit leave request' }).click()
    await gate.started.promise
    const aborted = page.waitForEvent('requestfailed', {
      predicate: (request) => request.method() === 'POST' && request.url().endsWith('/' + child.a + '/leaves'),
    })
    await selector(page).selectOption(child.b)
    expect((await aborted).failure()?.errorText).toBe('net::ERR_ABORTED')
    await expect(page.getByRole('heading', { name: childNames[child.b] })).toBeVisible()
    gate.release()
    await gate.settled.promise
    await expect(page.getByText('Leave request submitted.')).toHaveCount(0)
    await expect(page.getByLabel('Reason')).toHaveValue('')
    expect(posts).toBe(1)
  } finally { gate.release() }
})

test('progress and assignments display real zero values and selected-child feedback only', async ({ page, mock }) => {
  expect(mock.parent).toBeDefined()
  const assignment = { _id: '400000000000000000000001', title: 'Reading', description: 'Read chapter one.',
    dueDate: '2028-03-01', maxMarks: 20, status: 'published' }
  await intercept(page, (id, operation, request) => {
    expect(request.method()).toBe('GET')
    if (operation === 'progress') return { data: id === child.a
      ? { results: [publishedResult], monthly: [{ month: '2028-02', percentage: 0 }] } : { results: [], monthly: [] } }
    expect(operation).toBe('assignments')
    return { data: id === child.a ? [{ ...assignment, submission: {
      assignmentId: assignment._id, studentId: id, isLate: true, marks: 0, feedback: 'Review the chapter.',
    } }] : [{ ...assignment, submission: null }] }
  })
  await open(page, 'Academic Progress')
  await expect(page.getByRole('row', { name: /2028-02.*0%/ })).toBeVisible()
  await expect(page.getByRole('table', { name: 'Published examination results' })).toContainText(publishedResult.subject)
  await expect(page.getByRole('navigation', { name: 'Related academic views' }).getByRole('link')).toHaveCount(3)
  await page.getByRole('link', { name: 'Assignments', exact: true }).click()
  await expect(page.getByText('Submitted late')).toBeVisible()
  await expect(page.getByText('0 / 20')).toBeVisible()
  await expect(page.getByText('Review the chapter.')).toBeVisible()
  await selector(page).selectOption(child.b)
  await expect(page.getByText('Not submitted')).toBeVisible()
  await expect(page.getByText('Review the chapter.')).toHaveCount(0)
  await page.getByRole('link', { name: 'Academic Progress', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'No monthly attendance' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'No published results' })).toBeVisible()
})

for (const status of ['pending', 'approved', 'rejected']) {
  test('uncertain leave reconciles a new ' + status + ' record without replaying the POST', async ({ page, mock }) => {
    const parentId = mock.parent.users[parentEmails.primary]._id
    let posts = 0
    let rows = []
    await intercept(page, (id, operation, request) => {
      expect(id).toBe(child.a)
      expect(operation).toBe('leaves')
      if (request.method() === 'GET') return { data: rows }
      expect(request.postDataJSON()).toEqual(payload)
      posts += 1
      rows = [{ _id: firstId, studentId: id, parentId, ...payload, status, createdAt: new Date().toISOString() }]
      return { disconnect: true }
    })

    await open(page, 'Leave Requests')
    await expect(page.getByRole('heading', { name: 'No leave requests' })).toBeVisible()
    await fillLeave(page)
    const submit = page.getByRole('button', { name: 'Submit leave request' })
    await submit.click()
    await expect(page.getByRole('alert')).toContainText('The submission could not be confirmed')
    await expect(page.getByLabel('Reason')).toHaveValue(payload.reason)
    await page.getByRole('button', { name: 'Check leave history' }).click()
    await expect(page.getByText(/A matching new leave request is recorded/)).toContainText(new RegExp(status, 'i'))
    await expect(submit).toBeDisabled()
    await page.locator('form').evaluate((form) => form.requestSubmit())
    await page.getByRole('button', { name: 'Start a new request' }).click()
    await expect(page.getByLabel('Reason')).toHaveValue('')
    expect(posts).toBe(1)
  })
}

test('an older identical leave, a failed refresh, and ambiguous matches all keep the POST blocked', async ({ page, mock }) => {
  const parentId = mock.parent.users[parentEmails.primary]._id
  const old = { _id: firstId, studentId: child.a, parentId, ...payload, status: 'approved',
    createdAt: '2020-01-01T00:00:00.000Z' }
  let reply = { data: [old] }
  let posts = 0
  await intercept(page, (id, operation, request) => {
    expect(id).toBe(child.a)
    expect(operation).toBe('leaves')
    if (request.method() === 'GET') return reply
    posts += 1
    return { status: 500, code: 'INTERNAL' }
  })

  await open(page, 'Leave Requests')
  const oldRow = page.getByRole('row', { name: /Appointment.*Approved/ })
  await expect(oldRow).toBeVisible()
  await fillLeave(page)
  const submit = page.getByRole('button', { name: 'Submit leave request' })
  await submit.click()
  const recheck = page.getByRole('button', { name: 'Check leave history' })
  await expect(recheck).toBeVisible()
  await recheck.click()
  await expect(oldRow).toBeVisible()
  await expect(submit).toBeDisabled()
  reply = { status: 500, code: 'INTERNAL' }
  await recheck.click()
  await expect(page.getByRole('heading', { name: 'Unable to load leave history' })).toBeVisible()
  await expect(submit).toBeDisabled()
  reply = { data: [old, ...[2, 3].map((number) => ({
    ...old, _id: '30000000000000000000000' + number, createdAt: new Date().toISOString(),
  }))] }
  await recheck.click()
  await expect(page.getByRole('row', { name: /Appointment.*Approved/ })).toHaveCount(3)
  await expect(page.getByText(/A matching new leave request is recorded/)).toHaveCount(0)
  await expect(page.getByLabel('Reason')).toHaveValue(payload.reason)
  await expect(submit).toBeDisabled()
  expect(posts).toBe(1)
})

test('switching children cancels a recheck and preserves the uncertain request for the original child', async ({ page, mock }) => {
  const parentId = mock.parent.users[parentEmails.primary]._id
  const gate = pause()
  let holdCheck = false
  let posts = 0
  await intercept(page, async (id, operation, request) => {
    expect(operation).toBe('leaves')
    if (request.method() === 'POST') {
      posts += 1
      return { status: 500, code: 'INTERNAL' }
    }
    if (!holdCheck || id !== child.a) return { data: [] }
    gate.started.resolve()
    await gate.wait
    return { data: [{ _id: firstId, studentId: id, parentId, ...payload, status: 'pending', createdAt: new Date().toISOString() }],
      onComplete: gate.settled.resolve }
  })
  try {
    await open(page, 'Leave Requests')
    await expect(page.getByRole('heading', { name: 'No leave requests' })).toBeVisible()
    await fillLeave(page)
    await page.getByRole('button', { name: 'Submit leave request' }).click()
    const recheck = page.getByRole('button', { name: 'Check leave history' })
    await expect(recheck).toBeVisible()
    holdCheck = true
    await recheck.click()
    await gate.started.promise
    const aborted = page.waitForEvent('requestfailed', {
      predicate: (request) => request.method() === 'GET' && request.url().endsWith('/' + child.a + '/leaves'),
    })
    await selector(page).selectOption(child.b)
    expect((await aborted).failure()?.errorText).toBe('net::ERR_ABORTED')
    await expect(page.getByRole('heading', { name: childNames[child.b] })).toBeVisible()
    gate.release()
    await gate.settled.promise
    await expect(recheck).toHaveCount(0)
    await expect(page.getByText(/A matching new leave request is recorded/)).toHaveCount(0)
    holdCheck = false
    await selector(page).selectOption(child.a)
    await expect(recheck).toBeEnabled()
    await expect(page.getByLabel('Reason')).toHaveValue(payload.reason)
    await expect(page.getByRole('button', { name: 'Submit leave request' })).toBeDisabled()
    expect(posts).toBe(1)
  } finally { gate.release() }
})

test('a revoked link hides leave history and removes access to the form', async ({ page, mock }) => {
  const parentId = mock.parent.users[parentEmails.primary]._id
  let revoked = false
  await intercept(page, (id, operation, request) => {
    expect(operation).toBe('leaves')
    expect(request.method()).toBe('GET')
    if (id === child.a) return { data: [] }
    expect(id).toBe(child.b)
    return revoked ? { status: 403, code: 'FORBIDDEN' } : { data: [
      { _id: firstId, studentId: id, parentId, ...payload, status: 'rejected', note: 'Teacher declined.' },
    ] }
  })

  await open(page, 'Leave Requests')
  await selector(page).selectOption(child.b)
  await expect(page.getByRole('row', { name: /Appointment.*Rejected/ })).toContainText('Teacher declined.')
  await selector(page).selectOption(child.a)
  await expect(page.getByRole('heading', { name: 'No leave requests' })).toBeVisible()
  mock.parent.revoke(parentEmails.primary, child.b)
  revoked = true
  await selector(page).selectOption(child.b)
  await expect(page.getByRole('heading', { name: 'Child access denied' })).toBeVisible()
  await expect(page.getByText('Teacher declined.')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Submit leave request' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Refresh linked children' }).click()
  await expect(selector(page)).toHaveValue(child.a)
  await expect(page.getByRole('option', { name: childNames[child.b] })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'No leave requests' })).toBeVisible()
})

test('signing out aborts leave submission and the next parent sees only their own history', async ({ page, mock }) => {
  const primaryId = mock.parent.users[parentEmails.primary]._id
  const otherId = mock.parent.users[parentEmails.other]._id
  const gate = pause()
  await intercept(page, async (id, operation, request) => {
    expect(operation).toBe('leaves')
    if (request.method() === 'GET') return { data: id === child.unrelated ? [{
      _id: '300000000000000000000003', studentId: id, parentId: otherId, ...payload,
      reason: 'Other parent request', status: 'approved',
    }] : [] }
    expect(id).toBe(child.a)
    gate.started.resolve()
    await gate.wait
    return { status: 201, data: { _id: firstId, studentId: id, parentId: primaryId, ...payload, status: 'pending' },
      onComplete: gate.settled.resolve }
  })

  try {
    await open(page, 'Leave Requests')
    await expect(page.getByRole('heading', { name: 'No leave requests' })).toBeVisible()
    await fillLeave(page)
    await page.getByRole('button', { name: 'Submit leave request' }).click()
    await gate.started.promise
    const aborted = page.waitForEvent('requestfailed', {
      predicate: (request) => request.method() === 'POST' && request.url().endsWith('/' + child.a + '/leaves'),
    })
    await signOut(page)
    expect((await aborted).failure()?.errorText).toBe('net::ERR_ABORTED')
    await open(page, 'Leave Requests', parentEmails.other, child.unrelated)
    await expect(page.getByRole('row', { name: /Other parent request.*Approved/ })).toBeVisible()
    gate.release()
    await gate.settled.promise
    await expect(page.getByRole('row', { name: /Appointment/ })).toHaveCount(0)
    await expect(page.getByText('Leave request submitted.')).toHaveCount(0)
    await expect(page.getByLabel('Reason')).toHaveValue('')
  } finally { gate.release() }
})

test('sign-out cancels an uncertain history recheck and clears it for the next parent', async ({ page, mock }) => {
  const parentId = mock.parent.users[parentEmails.primary]._id
  const gate = pause()
  let holdCheck = false
  let posts = 0
  await intercept(page, async (id, operation, request) => {
    expect(operation).toBe('leaves')
    if (request.method() === 'POST') {
      posts += 1
      return { status: 500, code: 'INTERNAL' }
    }
    if (!holdCheck || id !== child.a) return { data: [] }
    gate.started.resolve()
    await gate.wait
    return { data: [{ _id: firstId, studentId: id, parentId, ...payload, status: 'approved', createdAt: new Date().toISOString() }],
      onComplete: gate.settled.resolve }
  })
  try {
    await open(page, 'Leave Requests')
    await expect(page.getByRole('heading', { name: 'No leave requests' })).toBeVisible()
    await fillLeave(page)
    await page.getByRole('button', { name: 'Submit leave request' }).click()
    const recheck = page.getByRole('button', { name: 'Check leave history' })
    await expect(recheck).toBeVisible()
    holdCheck = true
    await recheck.click()
    await gate.started.promise
    const aborted = page.waitForEvent('requestfailed', {
      predicate: (request) => request.method() === 'GET' && request.url().endsWith('/' + child.a + '/leaves'),
    })
    await signOut(page)
    expect((await aborted).failure()?.errorText).toBe('net::ERR_ABORTED')
    gate.release()
    await gate.settled.promise
    await open(page, 'Leave Requests', parentEmails.other, child.unrelated)
    await expect(page.getByRole('heading', { name: 'No leave requests' })).toBeVisible()
    await expect(recheck).toHaveCount(0)
    await expect(page.getByLabel('Reason')).toHaveValue('')
    await expect(page.getByRole('button', { name: 'Submit leave request' })).toBeEnabled()
    expect(posts).toBe(1)
  } finally { gate.release() }
})
