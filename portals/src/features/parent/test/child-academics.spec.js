import { child, childNames, parentEmails, publishedResult } from '../../../../e2e/fixtures/dashboard-data.js'
import { expect, mockPassword, test } from '../../../../e2e/fixtures/mock-api.js'
import { signOut, apiBase, logIn, portalOrigin } from '../../../../e2e/helpers/portal.js'

const parentNav = (page) => page.getByRole('navigation', { name: 'Parent navigation', exact: true })
const selector = (page) => page.getByRole('combobox', { name: 'Select child' })
const endpointPattern = /^\/parent\/children\/([a-f0-9]{24})\/(attendance|timetable|results)$/
const noAttendance = { days: 0, percentage: null, records: [] }

async function interceptAcademics(page, respond) {
  // Scope the override to these three synthetic endpoints. The shared fixture
  // still handles login, children, dashboard and all unmatched destinations.
  await page.route((url) => url.href.startsWith(apiBase + '/') &&
    endpointPattern.test(url.pathname.slice('/api/v1'.length)), async (route) => {
    const headers = {
      'Access-Control-Allow-Origin': portalOrigin,
      'Access-Control-Allow-Headers': 'Authorization',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
    }
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    expect(request.method()).toBe('GET')
    expect(await request.headerValue('authorization')).toMatch(/^Bearer mock-bearer-\d+$/)
    const url = new URL(request.url())
    expect(url.search).toBe('')
    const [, id, operation] = endpointPattern.exec(url.pathname.slice('/api/v1'.length))
    const { status = 200, data, code, onComplete } = await respond(id, operation)
    try {
      if (request.failure()) return
      await route.fulfill({
        status,
        headers,
        json: status === 200 ? { success: true, message: 'OK', data } :
          { success: false, code, message: code, fieldErrors: {} },
      })
    } finally {
      onComplete?.()
    }
  })
}

async function signIn(page, email = parentEmails.primary) {
  await page.goto('/login')
  await logIn(page, email, mockPassword)
  await expect(page.getByRole('heading', { name: 'Parent dashboard' })).toBeVisible()
}

test('My Children preserves selection across academic pages and presents absence separately from zero', async ({ page, mock }) => {
  expect(mock.parent).toBeDefined()
  await interceptAcademics(page, (id, operation) => {
    expect(id).toBe(child.b)
    if (operation === 'attendance') return { data: noAttendance }
    if (operation === 'timetable') return { data: [{
      _id: '500000000000000000000001', day: 2, period: 1,
      subjectId: null, teacherId: null, room: 'Room A',
    }] }
    const earnedZero = { ...publishedResult, name: 'Earned zero', marksObtained: 0, percentage: 0, grade: 'F' }
    return { data: [{ ...earnedZero, name: 'Absent exam', isAbsent: true }, earnedZero] }
  })

  await signIn(page)
  await parentNav(page).getByRole('link', { name: 'My Children' }).click()
  await expect(page.getByRole('heading', { name: childNames[child.a] })).toBeVisible()
  await expect(page.getByRole('heading', { name: childNames[child.b] })).toBeVisible()
  await selector(page).selectOption(child.b)
  const academic = page.getByRole('navigation', { name: 'Child academic views' })
  await academic.getByRole('link', { name: 'Attendance' }).click()
  await expect(selector(page)).toHaveValue(child.b)
  await expect(page.getByText('Unavailable', { exact: true })).toBeVisible()
  await parentNav(page).getByRole('link', { name: 'Timetable', exact: true }).click()
  await expect(page.getByText('Period 1 · Subject unavailable')).toBeVisible()
  await expect(page.getByText('Teacher unavailable · Room A', { exact: true })).toBeVisible()
  await parentNav(page).getByRole('link', { name: 'Results', exact: true }).click()
  await expect(page.getByRole('row', { name: /Absent exam/ })).toContainText('Absent · max 50')
  await expect(page.getByRole('row', { name: /Earned zero/ })).toContainText('0 / 50')
})

test('attendance filters and pages locally and refreshes links after child access is denied', async ({ page, mock }) => {
  const reads = []
  const finished = new Set()
  page.on('request', (request) => {
    if (request.method() === 'GET' && request.url().startsWith(apiBase + '/parent/children/') &&
      new URL(request.url()).pathname.endsWith('/attendance')) {
      reads.push(request)
    }
  })
  page.on('requestfinished', (request) => finished.add(request))
  const records = Array.from({ length: 12 }, (_, index) => ({
    _id: String(index + 1).padStart(24, '0'), studentId: child.a,
    date: `2028-02-${String(index + 1).padStart(2, '0')}`, period: 0, status: 'present',
  }))
  await interceptAcademics(page, (id, operation) => {
    expect(operation).toBe('attendance')
    return id === child.a
      ? { data: { days: 12, percentage: 100, records } }
      : { status: 403, code: 'FORBIDDEN' }
  })

  await signIn(page)
  await expect(selector(page)).toHaveValue(child.a)
  await parentNav(page).getByRole('link', { name: 'Attendance', exact: true }).click()
  await expect(page.getByRole('row', { name: /2028-02-01/ })).toBeVisible()

  // StrictMode can replay the initial read effect. Its cleanup aborts the obsolete request.
  await expect.poll(() => reads.every((request) => finished.has(request) || request.failure())).toBe(true)
  const initialReadCount = reads.length
  expect(initialReadCount).toBeGreaterThanOrEqual(1)
  expect(initialReadCount).toBeLessThanOrEqual(2)
  expect(reads.map((request) => request.url())).toEqual(
    Array(initialReadCount).fill(apiBase + '/parent/children/' + child.a + '/attendance'),
  )
  const completed = reads.filter((request) => finished.has(request))
  expect(completed).toHaveLength(1)
  expect((await completed[0].response())?.status()).toBe(200)
  for (const request of reads.filter((request) => !finished.has(request))) {
    expect(request.failure()?.errorText).toBe('net::ERR_ABORTED')
  }

  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByRole('row', { name: /2028-02-12/ })).toBeVisible()
  expect(reads).toHaveLength(initialReadCount)
  await page.getByLabel('To date').fill('2028-02-02')
  await expect(page.getByRole('row', { name: /2028-02-01/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /2028-02-12/ })).toHaveCount(0)
  await expect(page.getByText('100%', { exact: true })).toBeVisible()
  expect(reads).toHaveLength(initialReadCount)
  await page.getByRole('combobox', { name: 'Status' }).selectOption('absent')
  await expect(page.getByRole('heading', { name: 'No matching records' })).toBeVisible()
  await expect(page.getByText('100%', { exact: true })).toBeVisible()
  expect(reads).toHaveLength(initialReadCount)

  await page.getByLabel('From date').fill('2028-02-03')
  await expect(page.getByText('Enter an end date on or after the start date.')).toBeVisible()
  expect(reads).toHaveLength(initialReadCount)

  mock.parent.revoke(parentEmails.primary, child.b)
  await selector(page).selectOption(child.b)
  await expect(page.getByRole('heading', { name: 'Child access denied' })).toBeVisible()
  await expect(page.getByRole('table', { name: 'Attendance records' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Refresh linked children' }).click()
  await expect(selector(page)).toHaveValue(child.a)
  await expect(page.getByLabel('To date')).toHaveValue('')
  await expect(page.getByRole('option', { name: /Synthetic Child B/ })).toHaveCount(0)
})

function resultNamed(name) {
  return { data: [{ ...publishedResult, name }] }
}

function pauseReply(reply) {
  const started = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const settled = Promise.withResolvers()
  return {
    started: started.promise,
    release: resume.resolve,
    settled: settled.promise,
    async respond() {
      started.resolve()
      await resume.promise
      return { ...reply, onComplete: settled.resolve }
    },
  }
}

function resultsReadCanceled(page, id) {
  return page.waitForEvent('requestfailed', {
    predicate: (request) => request.method() === 'GET' &&
      request.url() === apiBase + '/parent/children/' + id + '/results',
  })
}

test('rapid academic A to B to A cancels obsolete reads and ignores their late replies', async ({ page, mock }) => {
  expect(mock.parent).toBeDefined()
  const firstA = pauseReply(resultNamed('Obsolete first A'))
  const secondB = pauseReply({ status: 500, code: 'INTERNAL' })
  let stage = 'initial'
  await interceptAcademics(page, (id, operation) => {
    expect(operation).toBe('results')
    if (stage === 'hold A' && id === child.a) return firstA.respond()
    if (stage === 'hold B' && id === child.b) return secondB.respond()
    return resultNamed(stage === 'current A' ? 'Current second A' : 'Initial B')
  })

  try {
    await signIn(page)
    await selector(page).selectOption(child.b)
    await parentNav(page).getByRole('link', { name: 'Results', exact: true }).click()
    await expect(page.getByRole('row', { name: /Initial B/ })).toBeVisible()

    stage = 'hold A'
    await selector(page).selectOption(child.a)
    await firstA.started
    await expect(page.getByText('Loading results…')).toBeVisible()
    await expect(page.getByRole('row', { name: /Initial B/ })).toHaveCount(0)
    const canceledA = resultsReadCanceled(page, child.a)

    stage = 'hold B'
    await selector(page).selectOption(child.b)
    const [requestA] = await Promise.all([canceledA, secondB.started])
    expect(requestA.failure()?.errorText).toBe('net::ERR_ABORTED')
    const canceledB = resultsReadCanceled(page, child.b)

    stage = 'current A'
    await selector(page).selectOption(child.a)
    expect((await canceledB).failure()?.errorText).toBe('net::ERR_ABORTED')
    await expect(page.getByRole('row', { name: /Current second A/ })).toBeVisible()
    firstA.release()
    secondB.release()
    await Promise.all([firstA.settled, secondB.settled])
    await expect(page.getByRole('row', { name: /Current second A/ })).toBeVisible()
    await expect(page.getByText('Obsolete first A')).toHaveCount(0)
    await expect(page.getByRole('alert')).toHaveCount(0)
  } finally {
    firstA.release()
    secondB.release()
  }
})

test('academic errors retry independently and distinguish no enrollment from an empty results list', async ({ page, mock }) => {
  expect(mock.parent).toBeDefined()
  let reply = { status: 500, code: 'INTERNAL' }
  await interceptAcademics(page, (id, operation) => {
    expect(id).toBe(child.a)
    expect(operation).toBe('results')
    return reply
  })
  await signIn(page)
  await expect(selector(page)).toHaveValue(child.a)
  await parentNav(page).getByRole('link', { name: 'Results', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Unable to load results' })).toBeVisible()
  reply = { status: 404, code: 'NOT_FOUND' }
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'Academic enrollment unavailable' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'No published results' })).toHaveCount(0)
  reply = { data: [] }
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'No published results' })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('sign-out during an academic read cannot carry old results into another parent session', async ({ page, mock }) => {
  expect(mock.parent).toBeDefined()
  const oldB = pauseReply(resultNamed('Previous parent’s result'))
  await interceptAcademics(page, (id, operation) => {
    expect(operation).toBe('results')
    if (id === child.b) return oldB.respond()
    return resultNamed(id === child.unrelated ? 'Other parent’s result' : 'Initial A')
  })

  try {
    await signIn(page)
    await parentNav(page).getByRole('link', { name: 'Results', exact: true }).click()
    await expect(page.getByRole('row', { name: /Initial A/ })).toBeVisible()
    await selector(page).selectOption(child.b)
    await oldB.started
    const canceled = resultsReadCanceled(page, child.b)
    await signOut(page)
    expect((await canceled).failure()?.errorText).toBe('net::ERR_ABORTED')
    await signIn(page, parentEmails.other)
    await parentNav(page).getByRole('link', { name: 'Results', exact: true }).click()
    await expect(selector(page)).toHaveValue(child.unrelated)
    await expect(page.getByRole('row', { name: /Other parent’s result/ })).toBeVisible()
    oldB.release()
    await oldB.settled
    await expect(page.getByText('Previous parent’s result')).toHaveCount(0)
  } finally {
    oldB.release()
  }
})
