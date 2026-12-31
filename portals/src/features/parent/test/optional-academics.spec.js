import { child, childNames, parentEmails, publishedResult } from '../../../../e2e/fixtures/dashboard-data.js'
import { expect, mockPassword, test } from '../../../../e2e/fixtures/mock-api.js'
import { apiBase, dashboardHeading, logIn, portalOrigin, signOut } from '../../../../e2e/helpers/portal.js'

const id = (number) => number.toString(16).padStart(24, '0')
const chair = { _id: id(11), name: 'Alex Teacher' }
const science = { _id: id(12), name: 'Science' }
const mathematics = { _id: id(13), name: 'Mathematics' }
const allocation = { _id: id(1), sectionId: id(2), archived: false, teacherId: chair, subjectId: science }
const schedule = { _id: id(3), sectionId: id(2), archived: false, name: 'Leap Day Examination',
  subjectId: science, date: '2028-02-29', maxMarks: 50, published: false }
const names = {
  exams: { path: 'examinations', title: 'Examinations', empty: 'No examinations scheduled', table: 'Examination schedule' },
  teachers: { path: 'teachers', title: 'My Teachers', empty: 'No teachers listed', table: 'Teacher allocations' },
}
const endpoint = /^\/api\/v1\/parent\/children\/([0-9a-f]{24})\/(exams|teachers|results)$/
const selector = (page) => page.getByRole('combobox', { name: 'Select child' })
const academicLinks = (page) => page.getByRole('navigation', { name: 'Child academic views' })
const failure = (status, code) => ({ status, json: { success: false, code, message: code, fieldErrors: {} } })
const records = (operation, name) => operation === 'exams'
  ? [{ ...schedule, name }]
  : [{ ...allocation, teacherId: { ...chair, name } }]

async function intercept(page, respond) {
  const calls = []
  await page.route((url) => url.href.startsWith(apiBase + '/') && endpoint.test(url.pathname), async (route) => {
    const request = route.request()
    const headers = { 'Access-Control-Allow-Origin': portalOrigin,
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Portal', 'Access-Control-Allow-Methods': 'GET, OPTIONS' }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    expect(request.method()).toBe('GET')
    expect(await request.headerValue('authorization')).toMatch(/^Bearer mock-bearer-\d+$/)
    const url = new URL(request.url())
    expect(url.search).toBe('')
    const [, studentId, operation] = endpoint.exec(url.pathname)
    calls.push({ studentId, operation })
    const reply = await respond(studentId, operation)
    try {
      if (request.failure()) return
      if (reply.networkError) return await route.abort('failed')
      return await route.fulfill({ status: reply.status ?? 200, headers,
        json: reply.json ?? { success: true, message: 'OK', data: reply.data } })
    } finally { reply.done?.() }
  })
  return calls
}

async function signIn(page, email = parentEmails.primary) {
  await page.goto('/login')
  await logIn(page, email, mockPassword)
  await expect(page.getByRole('heading', { name: 'Parent dashboard' })).toBeVisible()
}

async function openChildren(page, width = 1440) {
  const mobile = width < 768
  if (mobile) await page.getByRole('button', { name: 'Open navigation' }).click()
  await page.getByRole('navigation', { name: mobile ? 'Parent mobile navigation' : 'Parent navigation', exact: true })
    .getByRole('link', { name: 'My Children', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'My Children', exact: true })).toBeVisible()
}

function pause(data) {
  const start = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const finish = Promise.withResolvers()
  return {
    started: start.promise, release: resume.resolve, finished: finish.promise,
    async reply() {
      start.resolve()
      await resume.promise
      return { data, done: finish.resolve }
    },
  }
}

const canceled = (page, studentId, operation) => page.waitForEvent('requestfailed', {
  predicate: (request) => request.method() === 'GET' && request.url() === `${apiBase}/parent/children/${studentId}/${operation}`,
})

async function verifyResponsiveTable(page, table, { expectOverflow = false } = {}) {
  const overflows = await table.evaluate((element) => element.scrollWidth > element.clientWidth)
  if (expectOverflow) expect(overflows).toBe(true)
  await table.focus()
  await page.keyboard.press('ArrowRight')
  await expect(table).toBeFocused()
  expect(await table.evaluate((element) => globalThis.getComputedStyle(element).outlineStyle)).not.toBe('none')
  if (overflows) {
    await expect.poll(() => table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
  }
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
}

for (const width of [320, 375, 768, 1440]) {
  test(`My Children links and both academic tables work at ${width}px`, async ({ page, mock }) => {
    expect(mock.parent).toBeDefined()
    const calls = await intercept(page, (studentId, operation) => {
      expect(studentId).toBe(child.b)
      if (operation === 'teachers') return { data: [
        allocation, { ...allocation, _id: id(4), subjectId: mathematics },
        { ...allocation, _id: id(5) }, { ...allocation, _id: id(6), teacherId: { ...chair, _id: id(16) }, subjectId: null },
        { ...allocation, _id: id(7), teacherId: null },
        { ...allocation, _id: id(8), teacherId: { ...chair, name: 'Archived allocation' }, archived: true },
      ] }
      if (operation === 'results') return { data: [{ ...publishedResult, name: 'Published report' }] }
      return { data: [
        { ...schedule, marksObtained: 'Hidden draft marks', publishedBy: 'Hidden publisher' },
        { ...schedule, _id: id(10), name: 'Published schedule', subjectId: null, published: true },
        { ...schedule, _id: id(14), name: 'Archived schedule', archived: true },
      ] }
    })
    await page.setViewportSize({ width, height: 820 })
    await signIn(page)
    await openChildren(page, width)
    await selector(page).selectOption(child.b)
    const navigation = academicLinks(page)
    for (const [name, path] of [['Attendance', 'attendance'], ['Timetable', 'timetable'], ['Results', 'results']]) {
      await expect(navigation.getByRole('link', { name, exact: true })).toHaveAttribute('href', '/parent/' + path)
    }
    const teachersLink = navigation.getByRole('link', { name: names.teachers.title, exact: true })
    await teachersLink.focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/parent\/teachers$/)
    await expect(selector(page)).toHaveValue(child.b)
    const teachers = page.getByRole('region', { name: names.teachers.table })
    await expect(teachers.getByRole('row', { name: /Alex Teacher/ })).toHaveCount(2)
    const grouped = teachers.getByRole('row', { name: /Alex Teacher.*Mathematics/ })
    await expect(grouped.getByText('Science', { exact: true })).toHaveCount(1)
    await expect(teachers.getByText('Subject unavailable', { exact: true })).toBeVisible()
    await expect(teachers.getByText('Archived allocation')).toHaveCount(0)
    await expect(page.getByText('Some teacher details are unavailable.')).toBeVisible()
    await verifyResponsiveTable(page, teachers)

    await openChildren(page, width)
    await academicLinks(page).getByRole('link', { name: names.exams.title, exact: true }).click()
    await expect(page).toHaveURL(/\/parent\/examinations$/)
    await expect(selector(page)).toHaveValue(child.b)
    const exams = page.getByRole('region', { name: names.exams.table })
    const unpublished = exams.getByRole('row', { name: /Leap Day Examination/ })
    await expect(unpublished).toContainText('Results not published')
    await expect(unpublished.locator('time')).toHaveText('2028-02-29')
    await expect(unpublished.getByRole('cell', { name: '50', exact: true })).toBeVisible()
    await expect(exams.getByRole('row', { name: /Published schedule/ })).toContainText('Results published')
    await expect(exams.getByText('Subject unavailable', { exact: true })).toBeVisible()
    await expect(exams.getByText(/Archived schedule|Hidden draft marks|Hidden publisher/)).toHaveCount(0)
    await verifyResponsiveTable(page, exams, { expectOverflow: width < 768 })
    await page.getByRole('link', { name: 'View Results', exact: true }).click()
    await expect(page).toHaveURL(/\/parent\/results$/)
    await expect(page.getByRole('row', { name: /Published report/ })).toBeVisible()
    await expect(page.getByText('Leap Day Examination')).toHaveCount(0)
    expect(new Set(calls.map(({ operation }) => operation))).toEqual(new Set(['teachers', 'exams', 'results']))
  })
}

for (const [operation, { path, title, table, empty }] of Object.entries(names)) {
  test(title + ' distinguishes loading, network failure, invalid responses, missing enrollment and empty lists', async ({ page, mock }) => {
    expect(mock.parent).toBeDefined()
    let reply = { networkError: true }
    const firstRead = pause([])
    let initial = true
    await intercept(page, (studentId, actual) => {
      expect({ studentId, actual }).toEqual({ studentId: child.a, actual: operation })
      if (initial) return firstRead.reply()
      return reply
    })
    try {
      await signIn(page)
      await openChildren(page)
      await academicLinks(page).getByRole('link', { name: title, exact: true }).click()
      await firstRead.started
      await expect(page.getByText('Loading ' + title.toLowerCase() + '…', { exact: true })).toBeVisible()
      initial = false
      firstRead.release()
      await expect(page.getByRole('heading', { name: empty })).toBeVisible()
      await openChildren(page)
      await academicLinks(page).getByRole('link', { name: title, exact: true }).click()
      await expect(page.getByRole('heading', { name: 'Unable to load ' + title.toLowerCase() })).toBeVisible()
      const retry = page.getByRole('button', { name: 'Try again' })
      reply = { json: { message: 'OK', data: [] } }
      await retry.click()
      await expect(page.getByRole('alert')).toContainText('The service returned an unexpected response.')
      reply = { data: [{ _id: 'invalid', archived: false }] }
      await retry.click()
      await expect(page.getByRole('alert')).toContainText('The service returned an unexpected response.')
      reply = failure(404, 'NOT_FOUND')
      await retry.click()
      await expect(page.getByRole('heading', { name: 'Academic enrollment unavailable' })).toBeVisible()
      await expect(page.getByRole('region', { name: table })).toHaveCount(0)
      reply = { data: [] }
      await retry.click()
      await expect(page.getByRole('heading', { name: empty })).toBeVisible()
      await expect(page).toHaveURL('/parent/' + path)
    } finally { firstRead.release() }
  })

  test(title + ' cancels obsolete child reads and recovers after a revoked link', async ({ page, mock }) => {
    const delayed = pause(records(operation, 'Obsolete Child B data'))
    let stage = 'switch'
    await intercept(page, (studentId, actual) => {
      expect(actual).toBe(operation)
      if (studentId === child.a) return { data: records(operation, 'Verified Child A data') }
      expect(studentId).toBe(child.b)
      if (stage === 'switch') return delayed.reply()
      return failure(403, 'FORBIDDEN')
    })
    try {
      await signIn(page)
      await openChildren(page)
      await academicLinks(page).getByRole('link', { name: title, exact: true }).click()
      await expect(page.getByRole('row', { name: /Verified Child A data/ })).toBeVisible()
      await selector(page).selectOption(child.b)
      await delayed.started
      await expect(page.getByRole('region', { name: table })).toHaveCount(0)
      const abort = canceled(page, child.b, operation)
      await selector(page).selectOption(child.a)
      expect((await abort).failure()?.errorText).toBe('net::ERR_ABORTED')
      delayed.release()
      await delayed.finished
      await expect(page.getByRole('row', { name: /Verified Child A data/ })).toBeVisible()
      await expect(page.getByText('Obsolete Child B data')).toHaveCount(0)
      stage = 'revoked'
      mock.parent.revoke(parentEmails.primary, child.b)
      await selector(page).selectOption(child.b)
      await expect(page.getByRole('heading', { name: 'Child access denied' })).toBeVisible()
      await expect(page.getByRole('region', { name: table })).toHaveCount(0)
      await page.getByRole('button', { name: 'Refresh linked children' }).click()
      await expect(selector(page)).toHaveValue(child.a)
      await expect(selector(page).getByRole('option', { name: new RegExp(childNames[child.b]) })).toHaveCount(0)
      await expect(page.getByRole('row', { name: /Verified Child A data/ })).toBeVisible()
    } finally { delayed.release() }
  })
}

test('both optional routes reject guest and non-parent access before academic reads', async ({ page, mock }) => {
  expect(mock).toBeDefined()
  const calls = await intercept(page, () => ({ data: [] }))
  for (const { path } of Object.values(names)) {
    await page.goto('/parent/' + path)
    await expect(page).toHaveURL(/\/login$/)
  }
  await logIn(page, 'admin@school.test', mockPassword)
  await expect(dashboardHeading(page, 'admin')).toBeVisible()
  for (const { path } of Object.values(names)) {
    await page.goto('/parent/' + path)
    await expect(page).toHaveURL(/\/forbidden$/)
  }
  expect(calls).toHaveLength(0)
})

test('sign-out cancels the prior account’s read and the next parent sees only their child', async ({ page, mock }) => {
  expect(mock.parent).toBeDefined()
  const delayed = pause(records('exams', 'Prior account schedule'))
  await intercept(page, (studentId, operation) => {
    expect(operation).toBe('exams')
    if (studentId === child.b) return delayed.reply()
    const name = studentId === child.unrelated ? 'Current account schedule' : 'Initial schedule'
    return { data: records(operation, name) }
  })
  try {
    await signIn(page)
    await openChildren(page)
    await academicLinks(page).getByRole('link', { name: names.exams.title, exact: true }).click()
    await expect(page.getByRole('row', { name: /Initial schedule/ })).toBeVisible()
    await selector(page).selectOption(child.b)
    await delayed.started
    const abort = canceled(page, child.b, 'exams')
    await signOut(page)
    expect((await abort).failure()?.errorText).toBe('net::ERR_ABORTED')
    await signIn(page, parentEmails.other)
    await openChildren(page)
    await academicLinks(page).getByRole('link', { name: names.exams.title, exact: true }).click()
    await expect(selector(page)).toHaveValue(child.unrelated)
    await expect(page.getByRole('row', { name: /Current account schedule/ })).toBeVisible()
    delayed.release()
    await delayed.finished
    await expect(page.getByText(/Prior account schedule|Initial schedule/)).toHaveCount(0)
  } finally { delayed.release() }
})
