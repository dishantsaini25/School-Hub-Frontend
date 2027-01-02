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
const teacher = { _id: ids.teacher, name: 'Teacher One', role: 'teacher', email: 'teacher@school.test',
  archived: false, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }

async function installAcademicApi(page, { sessions = [originalSession], classes = [originalClass], sections = [], subjects = [] } = {}) {
  const data = Object.fromEntries(Object.entries({ sessions, classes, sections, subjects })
    .map(([kind, rows]) => [kind, rows.map((row) => ({ archived: false, ...row }))]))
  const counters = { sessions: 10, classes: 20, sections: 30, subjects: 40 }
  const calls = []
  const academicPath = /^\/api\/v1\/admin\/(?:(?:sessions|classes|sections|subjects)(?:\/[a-f0-9]{24}(?:\/restore)?)?|teachers(?:\/[a-f0-9]{24})?)$/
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
      const limit = Number(url.searchParams.get('limit') ?? 25)
      return path[1] ? success(teacher) : success([teacher], { page: 1, limit, total: 1, totalPages: 1 })
    }
    if (!resource || !data[resource]) return respond(404, { success: false, code: 'NOT_FOUND', message: 'Not found' })
    const collection = data[resource]
    if (request.method() === 'GET' && path.length === 1) {
      const pageNumber = Number(url.searchParams.get('page') ?? 1)
      const limit = Number(url.searchParams.get('limit') ?? 25)
      const visibility = url.searchParams.get('status') ?? 'active'
      const id = url.searchParams.get('id')
      const q = url.searchParams.get('q')?.toLowerCase()
      const rows = collection.filter((row) => (!id || row._id === id) &&
        (!q || row.name.toLowerCase().startsWith(q)) &&
        (visibility === 'all' || Boolean(row.archived) === (visibility === 'archived')))
      return success(rows.slice((pageNumber - 1) * limit, pageNumber * limit), {
        page: pageNumber, limit, total: rows.length, totalPages: Math.ceil(rows.length / limit),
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
    if (path.length >= 2) {
      const index = collection.findIndex((row) => row._id === path[1])
      if (index < 0) return respond(404, { success: false, code: 'NOT_FOUND', message: 'Not found' })
      if (request.method() === 'GET') return success({ ...collection[index], archived: false })
      if (request.method() === 'POST' && path[2] === 'restore') {
        collection[index] = { ...collection[index], archived: false }
        return success(collection[index])
      }
      if (request.method() === 'PATCH') {
        collection[index] = { ...collection[index], ...request.postDataJSON() }
        return success(collection[index])
      }
      if (request.method() === 'DELETE') {
        collection[index] = { ...collection[index], archived: true, archiveReason: request.postDataJSON().reason }
        return success(collection[index])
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

test('only a changed effective academic search resets pagination', async ({ page, mock }) => {
  const classes = Array.from({ length: 26 }, (_, index) => ({
    _id: index.toString(16).padStart(24, '0'), name: 'Fixture ' + index,
  }))
  const calls = []
  await signInAs(page, 'admin', mock)
  await installAcademicApi(page, { classes })
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname === '/api/v1/admin/classes') {
      calls.push(Object.fromEntries(url.searchParams))
    }
  })
  await page.clock.install({ time: new Date('2026-12-24T10:00:00Z') })
  await page.clock.pauseAt('2026-12-24T10:00:01Z')
  await page.getByRole('link', { name: 'Classes', exact: true }).click()
  await page.getByLabel('Visibility').selectOption('all')
  const next = page.getByRole('button', { name: 'Next page' })
  const secondPage = page.getByText('26 items · Page 2 of 2')
  await next.click()
  await expect(secondPage).toBeVisible()
  const beforeMountTimer = calls.length
  await page.clock.runFor(250)
  await expect(secondPage).toBeVisible()
  expect(calls).toHaveLength(beforeMountTimer)

  const search = page.getByLabel('Search', { exact: true })
  await search.fill('  Fixture  ')
  await page.clock.runFor(249)
  await expect(secondPage).toBeVisible()
  expect(calls).toHaveLength(beforeMountTimer)
  await page.clock.runFor(1)
  await expect(page.getByText('26 items · Page 1 of 2')).toBeVisible()
  expect(calls.at(-1)).toMatchObject({ page: '1', q: 'Fixture', status: 'all' })

  await next.click()
  await expect(secondPage).toBeVisible()
  const beforeWhitespace = calls.length
  await search.fill('Fixture ')
  await page.clock.runFor(250)
  await expect(secondPage).toBeVisible()
  expect(calls).toHaveLength(beforeWhitespace)
})

test('exact record ID validates, resets pagination and preserves the visibility filter', async ({ page, mock }) => {
  const calls = []
  const classes = Array.from({ length: 26 }, (_, index) => ({
    _id: index.toString(16).padStart(24, '0'), name: 'Fixture ' + index,
  }))
  const recordId = classes[0]._id
  await signInAs(page, 'admin', mock)
  await installAcademicApi(page, { classes })
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/v1/admin/classes') calls.push(Object.fromEntries(url.searchParams))
  })
  await page.goto('/admin/academics/classes')
  await page.getByLabel('Visibility').selectOption('all')
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByText('26 items · Page 2 of 2')).toBeVisible()
  const input = page.getByLabel('Record ID')
  const apply = page.getByRole('button', { name: 'Apply ID filter' })
  const before = calls.length
  await input.fill(recordId + '0')
  await apply.click()
  await expect(page.getByRole('alert')).toHaveText('Use a 24-character hexadecimal ID.')
  await expect(page.getByText('26 items · Page 2 of 2')).toBeVisible()
  expect(calls).toHaveLength(before)
  await input.fill(' ' + recordId + ' ')
  await apply.click()
  await expect(page.getByText('1 item · Page 1 of 1')).toBeVisible()
  await expect(page.getByRole('rowheader', { name: 'Fixture 0', exact: true })).toBeVisible()
  expect(calls.at(-1)).toMatchObject({ page: '1', id: recordId, status: 'all' })
  await input.clear()
  await apply.click()
  await expect(page.getByText('26 items · Page 1 of 2')).toBeVisible()
  expect(calls.at(-1)).toMatchObject({ page: '1', status: 'all' })
  expect(calls.at(-1)).not.toHaveProperty('id')
})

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
  await sectionDialog.getByRole('combobox', { name: 'Class teacher' }).click()
  await sectionDialog.getByRole('option', { name: /Teacher One/ }).click()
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

test('section visibility changes reuse the overlapping class teacher label', async ({ page, mock }) => {
  await signInAs(page, 'admin', mock)
  const active = { _id: ids.section, name: 'Section A', sessionId: ids.session, classId: ids.class,
    classTeacherId: ids.teacher, capacity: 20 }
  const archived = { ...active, _id: 'b'.repeat(24), name: 'Section B', archived: true }
  const api = await installAcademicApi(page, { sections: [active, archived] })
  const teacherReads = () => api.calls.filter(({ method, path }) =>
    method === 'GET' && path === `/api/v1/admin/teachers/${ids.teacher}`).length
  await page.goto('/admin/academics/sections')
  await expect(page.getByRole('cell', { name: teacher.name, exact: true })).toBeVisible()
  const before = teacherReads()
  expect(before).toBeGreaterThan(0)

  await page.getByLabel('Visibility').selectOption('all')
  await expect(page.getByRole('cell', { name: teacher.name, exact: true })).toHaveCount(2)
  expect(teacherReads()).toBe(before)
})

test('refresh picks up teacher rename, archive and restore and discards an obsolete label read', async ({ page, mock }) => {
  await signInAs(page, 'admin', mock)
  await installAcademicApi(page, { sections: [{
    _id: ids.section, name: 'Section A', sessionId: ids.session, classId: ids.class,
    classTeacherId: ids.teacher, capacity: 20,
  }] })
  const path = `/api/v1/admin/teachers/${ids.teacher}`
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  let account = teacher
  await page.route((url) => url.pathname === path, async (route) => {
    const data = account
    if (data.name === 'Obsolete teacher') {
      started.resolve()
      await release.promise
    }
    await route.fulfill({ json: { success: true, data } })
  })

  await page.goto('/admin/academics/sections')
  const label = (name) => page.getByRole('cell', { name, exact: true })
  const refresh = page.getByRole('button', { name: 'Refresh records' })
  await expect(label(teacher.name)).toBeVisible()
  account = { ...teacher, name: 'Renamed teacher' }
  await refresh.click()
  await expect(label('Renamed teacher')).toBeVisible()
  account = { ...account, archived: true }
  await refresh.click()
  await expect(label('Renamed teacher (archived)')).toBeVisible()

  account = { ...account, name: 'Obsolete teacher' }
  try {
    await refresh.click()
    await started.promise
    await expect(label('Renamed teacher (archived)')).toHaveCount(0)
    const cancelled = page.waitForEvent('requestfailed', {
      predicate: (request) => new URL(request.url()).pathname === path,
    })
    account = { ...teacher, name: 'Renamed teacher', archived: false }
    await refresh.click()
    await cancelled
    await expect(label('Renamed teacher')).toBeVisible()
  } finally {
    release.resolve()
  }
  await expect(label('Obsolete teacher (archived)')).toHaveCount(0)
})

test('academic master routes deny students before requests are sent', async ({ page, mock }) => {
  await signInAs(page, 'student', mock)
  for (const kind of ['sessions', 'classes', 'sections', 'subjects']) {
    await page.goto(`/admin/academics/${kind}`)
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
    expect(mock.count(`/admin/${kind}`)).toBe(0)
  }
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
  await page.route(/\/admin\/classes(?:\?|$)/, (route) => {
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
  await page.getByRole('dialog').getByRole('combobox', { name: 'Class teacher' }).click()
  await expect(page.getByRole('dialog').getByRole('option', { name: /Teacher One/ })).toBeVisible()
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
  const academicNav = page.getByRole('navigation', { name: 'Academic management' })
  await academicNav.getByRole('link', { name: 'Subjects' }).click()
  await expect(page.getByRole('heading', { name: 'Subjects', exact: true })).toBeVisible()
  await academicNav.getByRole('link', { name: 'Classes' }).click()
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
  await expect(page.getByText('The exact record is unavailable.', { exact: false })).toBeVisible()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Archive' })).toBeDisabled()
  await expect(page.getByRole('checkbox')).toBeVisible()
  expect(writes).toBe(1)
})

test('restoring a current section requires explicit confirmation of its stored teacher', async ({ page, mock }) => {
  await signInAs(page, 'admin', mock)
  const api = await installAcademicApi(page, {
    sections: [{ _id: ids.section, name: 'Archived section', sessionId: ids.session,
      classId: ids.class, classTeacherId: ids.teacher, capacity: 10, archived: true }],
  })
  await page.goto('/admin/academics/sections')
  await page.getByLabel('Visibility').selectOption('archived')
  await page.getByRole('button', { name: 'Restore' }).click()
  await page.getByLabel('Restore reason').fill('Return the section')
  const submit = page.getByRole('dialog').getByRole('button', { name: 'Restore' })
  await expect(submit).toBeDisabled()
  await page.getByRole('checkbox', { name: /Confirm class teacher Teacher One/ }).check()
  await submit.click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(api.calls.filter(({ path }) => path.endsWith('/restore')).map(({ body }) => body)).toEqual([
    { reason: 'Return the section', confirmedClassTeacherId: ids.teacher },
  ])
})

test('a lost restore response reconciles the exact ID without reporting success or replaying', async ({ page, mock }) => {
  await signInAs(page, 'admin', mock)
  const api = await installAcademicApi(page, { classes: [{ ...originalClass, archived: true }] })
  let restores = 0
  let exactReads = 0
  await page.route((url) => url.pathname === '/api/v1/admin/classes' && url.searchParams.get('id') === ids.class, (route) => {
    exactReads += 1
    if (exactReads > 1) return route.fallback()
    return route.fulfill({ json: { success: true, data: [{ ...originalClass, archived: 'false' }],
      pagination: { page: 1, limit: 2, total: 1, totalPages: 1 } } })
  })
  await page.route(`${apiBase}/admin/classes/${ids.class}/restore`, (route) => {
    restores += 1
    api.data.classes[0].archived = false
    return route.abort('failed')
  })
  await page.goto('/admin/academics/classes')
  await page.getByLabel('Visibility').selectOption('archived')
  await page.getByRole('button', { name: 'Restore' }).click()
  await page.getByLabel('Restore reason').fill('Restore the class')
  const button = page.getByRole('dialog').getByRole('button', { name: 'Restore' })
  await button.click()
  await expect(page.getByText('The reconciliation read failed. The outcome remains unconfirmed.')).toBeVisible()
  await expect(page.getByText('The exact record is currently active.', { exact: false })).toHaveCount(0)
  await expect(button).toBeDisabled()
  await page.getByRole('button', { name: 'Check previous outcome' }).click()
  await expect(page.getByText('The exact record is currently active.', { exact: false })).toBeVisible()
  await expect(button).toBeDisabled()
  expect(restores).toBe(1)
})

test('master discovery rejects missing and malformed archival state before showing actions', async ({ page, mock }) => {
  await signInAs(page, 'admin', mock)
  const states = [undefined, 'false', null, 0]
  let archived = false
  await page.route(`${apiBase}/admin/classes?*`, (route) => route.fulfill({ json: {
    success: true, data: [{ ...originalClass, archived }],
    pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
  } }))
  await page.goto('/admin/academics/classes')
  await page.getByLabel('Visibility').selectOption('all')
  await expect(page.getByRole('button', { name: /^Edit for / })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Archive for / })).toBeVisible()
  for (const state of states) {
    archived = state
    const reply = page.waitForResponse((response) => response.url().startsWith(`${apiBase}/admin/classes?`))
    if (state === undefined) await page.getByLabel('Sort').selectOption('oldest')
    else await page.getByRole('button', { name: 'Try again' }).click()
    await reply
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect(page.getByRole('button', { name: /^(Edit|Archive|Restore) for / })).toHaveCount(0)
    await expect(page.getByRole('rowheader', { name: originalClass.name })).toHaveCount(0)
  }
  archived = true
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('button', { name: /^Restore for / })).toBeVisible()
  await expect(page.getByRole('button', { name: /^(Edit|Archive) for / })).toHaveCount(0)
})
