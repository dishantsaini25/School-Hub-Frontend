import { apiBase, logIn, signInButton } from './helpers/portal.js'
import { expect, mockPassword, test } from './fixtures/mock-api.js'

const ids = {
  session: 'a'.repeat(24),
  class: 'c'.repeat(24),
  teacher: 'd'.repeat(24),
  section: 'e'.repeat(24),
  subject: 'f'.repeat(24),
  student: '1'.repeat(24),
}
const originalSession = {
  _id: ids.session, name: '2026–2027', startDate: '2026-04-01', endDate: '2027-03-31', isCurrent: true,
}
const originalClass = { _id: ids.class, name: 'Grade 7' }
const teacher = { _id: ids.teacher, name: 'Teacher One', role: 'teacher' }

async function installAcademicApi(page, { sessions = [originalSession], classes = [originalClass], sections = [], subjects = [] } = {}) {
  const data = { sessions: [...sessions], classes: [...classes], sections: [...sections], subjects: [...subjects] }
  const counters = { sessions: 10, classes: 20, sections: 30, subjects: 40 }
  const calls = []
  const academicPath = /^\/api\/v1\/admin\/(?:(?:sessions|classes|sections|subjects)(?:\/[a-f0-9]{24})?|teachers)$/
  await page.route((url) => url.href.startsWith(apiBase + '/') && academicPath.test(url.pathname), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname.slice('/api/v1/admin/'.length).split('/')
    const kind = path[0]
    const resource = kind === 'teachers' ? null : kind
    calls.push({ method: request.method(), path: url.pathname, body: request.method() === 'GET' ? undefined : request.postDataJSON() })
    const respond = (status, body) => route.fulfill({ status, json: body })
    const success = (value, pagination) => respond(200, {
      success: true, message: 'OK', data: value, ...(pagination ? { pagination } : {}),
    })
    if (request.method() === 'GET' && kind === 'teachers') {
      return success([teacher], { page: 1, limit: 100, total: 1, totalPages: 1 })
    }
    if (!resource || !data[resource]) return respond(404, { success: false, code: 'NOT_FOUND', message: 'Not found' })
    const collection = data[resource]
    if (request.method() === 'GET' && path.length === 1) {
      const pageNumber = Number(url.searchParams.get('page') ?? 1)
      const limit = Number(url.searchParams.get('limit') ?? 25)
      const totalPages = Math.ceil(collection.length / limit)
      return success(collection.slice((pageNumber - 1) * limit, pageNumber * limit), {
        page: pageNumber, limit, total: collection.length, totalPages,
      })
    }
    if (request.method() === 'POST' && path.length === 1) {
      const body = request.postDataJSON()
      if (body.name === 'Duplicate') {
        return respond(409, { success: false, code: 'CONFLICT', message: 'Duplicate record', fieldErrors: {} })
      }
      const record = { _id: `${String(counters[resource]++).padStart(24, '0')}`, ...body, archived: false }
      collection.push(record)
      return respond(201, { success: true, message: 'OK', data: record })
    }
    if (path.length === 2) {
      const index = collection.findIndex((row) => row._id === path[1])
      if (index < 0) return respond(404, { success: false, code: 'NOT_FOUND', message: 'Not found' })
      if (request.method() === 'GET') return success({ ...collection[index], archived: false })
      if (request.method() === 'PATCH') {
        collection[index] = { ...collection[index], ...request.postDataJSON() }
        return success(collection[index])
      }
      if (request.method() === 'DELETE') {
        const [record] = collection.splice(index, 1)
        return success({ ...record, archived: true, archiveReason: request.postDataJSON().reason })
      }
    }
    return respond(405, { success: false, code: 'FORBIDDEN', message: 'Unsupported request' })
  })
  return { data, calls }
}

async function signInAs(page, role, mock) {
  await page.goto('/login')
  await expect(signInButton(page)).toBeEnabled()
  expect(mock.count('/auth/refresh')).toBe(1)
  await logIn(page, `${role}@school.test`, mockPassword)
  await expect(page).toHaveURL(new RegExp(`/${role}/dashboard$`))
}

async function archiveRecord(page, row) {
  await row.getByRole('button', { name: 'Archive' }).click()
  await page.getByLabel('Archive reason').fill('No longer required')
  await page.getByRole('dialog').getByRole('button', { name: 'Archive', exact: true }).click()
}

test('session management creates, edits and archives non-current sessions', async ({ page, mock }) => {
  await signInAs(page, 'admin', mock)
  const api = await installAcademicApi(page)
  await page.goto('/admin/academics/sessions')
  const currentRow = page.getByRole('row').filter({ hasText: '2026–2027' })
  await expect(currentRow).toContainText('Current session')
  await expect(currentRow.getByRole('button', { name: 'Archive' })).toBeDisabled()

  await page.getByRole('button', { name: 'Add academic session' }).click()
  await page.getByLabel('Session name').fill('2027–2028')
  await page.getByLabel('Start date').fill('2027-04-01')
  await page.getByLabel('End date').fill('2028-03-31')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  const nextRow = page.getByRole('row').filter({ hasText: '2027–2028' })
  await expect(nextRow).toContainText('Previous / upcoming')

  await nextRow.getByRole('button', { name: 'Edit' }).click()
  await page.getByLabel('Session name').fill('2027–2028 Updated')
  await page.getByRole('button', { name: 'Save changes' }).click()
  const updated = page.getByRole('row').filter({ hasText: '2027–2028 Updated' })
  await expect(updated).toBeVisible()
  await archiveRecord(page, updated)
  await expect(page.getByRole('row').filter({ hasText: '2027–2028 Updated' })).toHaveCount(0)
  expect(api.calls.some(({ method, path }) => method === 'POST' && path.endsWith('/sessions'))).toBe(true)
  expect(api.calls.some(({ method, path }) => method === 'PATCH' && path.endsWith('/sessions/' + '0'.repeat(22) + '10'))).toBe(true)
})

test('class management reports duplicate conflicts and supports edit and archive', async ({ page, mock }) => {
  await signInAs(page, 'admin', mock)
  await installAcademicApi(page)
  await page.goto('/admin/academics/classes')
  await page.getByRole('button', { name: 'Add class' }).click()
  await page.getByLabel('Class name').fill('Duplicate')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('This request conflicts with the current state.')
  await page.getByLabel('Class name').fill('Grade 8')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  const row = page.getByRole('row').filter({ hasText: 'Grade 8' })
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: 'Edit' }).click()
  await page.getByLabel('Class name').fill('Grade 8 Updated')
  await page.getByRole('button', { name: 'Save changes' }).click()
  const updated = page.getByRole('row').filter({ hasText: 'Grade 8 Updated' })
  await expect(updated).toBeVisible()
  await archiveRecord(page, updated)
  await expect(page.getByRole('row').filter({ hasText: 'Grade 8 Updated' })).toHaveCount(0)
})

test('section and subject forms load authorized options and submit selected dependencies', async ({ page, mock }) => {
  await signInAs(page, 'admin', mock)
  const api = await installAcademicApi(page)
  await page.goto('/admin/academics/sections')
  await page.getByRole('button', { name: 'Add section' }).click()
  const sectionDialog = page.getByRole('dialog')
  await sectionDialog.getByLabel('Academic session*').selectOption(ids.session)
  await sectionDialog.getByLabel('Class*').selectOption(ids.class)
  await page.getByLabel('Section name').fill('B')
  await page.getByLabel('Capacity').fill('24')
  await sectionDialog.getByLabel('Class teacher*').selectOption(ids.teacher)
  await sectionDialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByRole('row').filter({ hasText: 'Teacher One' })).toBeVisible()
  const sectionPost = api.calls.find(({ method, path }) => method === 'POST' && path.endsWith('/sections'))
  expect(sectionPost.body).toMatchObject({ sessionId: ids.session, classId: ids.class, classTeacherId: ids.teacher, capacity: 24 })

  await page.goto('/admin/academics/subjects')
  await page.getByRole('button', { name: 'Add subject' }).click()
  const subjectDialog = page.getByRole('dialog')
  await subjectDialog.getByLabel('Class*').selectOption(ids.class)
  await page.getByLabel('Subject name').fill('Science')
  await page.getByLabel('Subject code').fill('SCI')
  await subjectDialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByRole('row').filter({ hasText: 'SCI' })).toContainText('Grade 7')
  const subjectPost = api.calls.find(({ method, path }) => method === 'POST' && path.endsWith('/subjects'))
  expect(subjectPost.body).toEqual({ classId: ids.class, name: 'Science', code: 'SCI' })
})

test('student profile uses the verified profile contract and academic routes deny students', async ({ page, mock }) => {
  const profile = {
    student: { _id: ids.student, name: 'Mock Student', email: 'student@school.test', role: 'student', code: 'DEMO-STUDENT-001' },
    enrollment: { _id: '2'.repeat(24), studentId: ids.student, sessionId: ids.session, sectionId: ids.section, rollNo: 'S-001' },
    section: { _id: ids.section, sessionId: ids.session, classId: ids.class, classTeacherId: ids.teacher, name: 'A', capacity: 30 },
  }
  await signInAs(page, 'student', mock)
  await page.route(`${apiBase}/student/profile`, (route) => route.fulfill({
    status: 200, json: { success: true, message: 'OK', data: profile },
  }))
  await page.goto('/student/profile')
  await expect(page.getByRole('heading', { name: 'Student profile' })).toBeVisible()
  await expect(page.getByText('student@school.test')).toBeVisible()
  await expect(page.getByText('S-001')).toBeVisible()
  await page.goto('/admin/academics/subjects')
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
})

test('academic administration fits a narrow viewport without page overflow', async ({ page, mock }) => {
  await page.setViewportSize({ width: 375, height: 850 })
  await signInAs(page, 'admin', mock)
  await installAcademicApi(page)
  await page.goto('/admin/academics/sections')
  await expect(page.getByRole('heading', { name: 'Sections', exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
})

test('failed dependency loading displays retry and recovers', async ({ page, mock }) => {
  await signInAs(page, 'admin', mock)
  await installAcademicApi(page)
  let fail = true
  await page.route(/\/admin\/teachers(?:\?|$)/, (route) => {
    if (fail) return route.fulfill({
      status: 500, json: { success: false, code: 'INTERNAL', message: 'Unavailable' },
    })
    return route.fallback()
  })
  await page.goto('/admin/academics/sections')
  await expect(page.getByText('Unable to load sections')).toBeVisible()
  fail = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'Sections', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Add section' }).click()
  await expect(page.getByRole('dialog').getByLabel('Class teacher*')).toContainText('Teacher One')
})

test('synchronous form submissions dispatch only one create', async ({ page, mock }) => {
  await signInAs(page, 'admin', mock)
  const api = await installAcademicApi(page)
  let count = 0
  let release
  const gate = new Promise((resolve) => { release = resolve })
  await page.route(`${apiBase}/admin/classes`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    count += 1
    await gate
    return route.fallback()
  })
  await page.goto('/admin/academics/classes')
  await page.getByRole('button', { name: 'Add class' }).click()
  await page.getByLabel('Class name').fill('Grade 9')
  await page.locator('#academic-master-form').evaluate((form) => {
    form.dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }))
    form.dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }))
  })
  await expect.poll(() => count).toBe(1)
  release()
  await expect(page.getByRole('row').filter({ hasText: 'Grade 9' })).toBeVisible()
  expect(api.calls.filter(({ method }) => method === 'POST')).toHaveLength(1)
})

test('lost create response requires acknowledgement after closing and reopening', async ({ page, mock }) => {
  await signInAs(page, 'admin', mock)
  const api = await installAcademicApi(page)
  let writes = 0
  await page.route(`${apiBase}/admin/classes`, (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    writes += 1
    api.data.classes.push({ _id: '9'.repeat(24), ...route.request().postDataJSON(), archived: false })
    return route.abort('failed')
  })
  await page.goto('/admin/academics/classes')
  await page.getByRole('button', { name: 'Add class' }).click()
  await page.getByLabel('Class name').fill('Grade 10')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByText('An active record matches the submitted values.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('link', { name: 'Subjects' }).click()
  await expect(page.getByRole('heading', { name: 'Subjects', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Classes' }).click()
  await page.getByRole('button', { name: 'Add class' }).click()
  await page.getByLabel('Class name').fill('Grade 10')
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Check previous outcome' }).click()
  await expect(page.getByRole('checkbox')).toBeVisible()
  expect(writes).toBe(1)
})

test('a rejected acknowledged retry preserves the original uncertain create', async ({ page, mock }) => {
  await signInAs(page, 'admin', mock)
  const api = await installAcademicApi(page)
  let writes = 0
  let reads = 0
  await page.route((url) => url.pathname.endsWith('/admin/classes'), (route) => {
    if (route.request().method() === 'GET') {
      reads += 1
      return route.fallback()
    }
    if (route.request().method() !== 'POST') return route.fallback()
    writes += 1
    if (writes === 1) {
      api.data.classes.push({ _id: '9'.repeat(24), ...route.request().postDataJSON(), archived: false })
      return route.abort('failed')
    }
    return route.fulfill({ status: 409, json: {
      success: false, code: 'CONFLICT', message: 'Duplicate record',
    } })
  })
  await page.goto('/admin/academics/classes')
  await page.getByRole('button', { name: 'Add class' }).click()
  await page.getByLabel('Class name').fill('Grade 12')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByText('An active record matches the submitted values.', { exact: false })).toBeVisible()
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByText('This request conflicts with the current state.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Add class' }).click()
  await page.getByLabel('Class name').fill('Grade 12')
  await expect(page.getByText('An active record matches the submitted values.', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeDisabled()
  await page.locator('#academic-master-form').evaluate((form) => {
    form.dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }))
  })
  expect(writes).toBe(2)
  const previousReads = reads
  await page.getByRole('button', { name: 'Check previous outcome' }).click()
  await expect.poll(() => reads).toBeGreaterThan(previousReads)
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeDisabled()
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByText('This request conflicts with the current state.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeDisabled()
  expect(writes).toBe(3)
})

test('inconsistent edit response is reconciled using a read without replay', async ({ page, mock }) => {
  await signInAs(page, 'admin', mock)
  const api = await installAcademicApi(page)
  let writes = 0
  await page.route(`${apiBase}/admin/classes/${ids.class}`, (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    writes += 1
    Object.assign(api.data.classes[0], route.request().postDataJSON())
    return route.fulfill({ status: 200, json: {
      success: true, message: 'OK', data: { ...api.data.classes[0], _id: 'b'.repeat(24), archived: false },
    } })
  })
  await page.goto('/admin/academics/classes')
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.getByLabel('Class name').fill('Grade 11')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('The current record matches the submitted changes.')).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: 'Grade 11' })).toBeVisible()
  expect(writes).toBe(1)
})

test('lost archive response remains unconfirmed and blocks a related retry', async ({ page, mock }) => {
  await signInAs(page, 'admin', mock)
  const api = await installAcademicApi(page)
  let writes = 0
  await page.route(`${apiBase}/admin/classes/${ids.class}`, (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    writes += 1
    api.data.classes.splice(0, 1)
    return route.abort('failed')
  })
  await page.goto('/admin/academics/classes')
  await page.getByRole('button', { name: 'Archive' }).click()
  await page.getByLabel('Archive reason').fill('Retired')
  await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click()
  await expect(page.getByText('The record is unavailable in active details.', { exact: false })).toBeVisible()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Archive' })).toBeDisabled()
  await expect(page.getByRole('checkbox')).toBeVisible()
  expect(writes).toBe(1)
})
