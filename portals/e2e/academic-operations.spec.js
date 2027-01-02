import { apiBase, logIn } from './helpers/portal.js'
import { expect, mockPassword, test } from './fixtures/mock-api.js'

const ids = { section: '1'.repeat(24), session: '2'.repeat(24), student: '3'.repeat(24), teacher: '4'.repeat(24),
  subject: '5'.repeat(24), klass: '6'.repeat(24), record: '7'.repeat(24), archived: '8'.repeat(24) }

async function fixture(page, { commitWithoutReply = false, publication } = {}) {
  const enrollment = { _id: ids.record, sectionId: ids.section, sessionId: ids.session, studentId: ids.student, rollNo: 'R-1', archived: false }
  const data = {
    teachers: [{ _id: ids.teacher, role: 'teacher', name: 'Teacher', email: 'teacher@school.test',
      archived: false, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }],
    students: [{ _id: ids.student, role: 'student', name: 'Student', email: 'student@school.test',
      archived: false, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }],
    sessions: [
      { _id: ids.session, name: 'Session', startDate: '2026-01-01', endDate: '2026-12-31', isCurrent: true, archived: false },
      { _id: 'a'.repeat(24), name: 'Prior session', startDate: '2025-01-01', endDate: '2025-12-31', isCurrent: false, archived: false },
    ],
    sections: [{ _id: ids.section, name: 'Section A', capacity: 10, sessionId: ids.session, classId: ids.klass, classTeacherId: ids.teacher, archived: false }],
    subjects: [{ _id: ids.subject, name: 'Maths', code: 'MAT', classId: ids.klass, archived: false }],
    enrollments: [enrollment, { ...enrollment, _id: ids.archived, rollNo: 'R-2', archived: true }],
    allocations: [{ _id: ids.record, sectionId: ids.section, subjectId: ids.subject, teacherId: ids.teacher, archived: false }],
    timetables: [{ _id: ids.record, sectionId: ids.section, subjectId: ids.subject, teacherId: ids.teacher, day: 1, period: 1, room: 'A', archived: false }],
    exams: [{ _id: ids.record, sectionId: ids.section, subjectId: ids.subject, name: 'Published exam', date: '2026-06-01', maxMarks: 20, published: true, archived: false }],
  }
  if (publication) data.exams.push({ ...data.exams[0], _id: ids.archived, name: 'Exam to publish', published: false })
  const calls = []
  await page.route((url) => url.href.startsWith(apiBase + '/admin/'), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const [, name, id, action] = url.pathname.slice('/api/v1'.length).split('/').slice(1)
    if (!Object.hasOwn(data, name)) return route.fallback()
    const body = request.method() === 'GET' ? undefined : request.postDataJSON()
    calls.push({ method: request.method(), name, id, query: Object.fromEntries(url.searchParams), body })
    if (publication && name === 'exams' && id === ids.archived) {
      const exam = data.exams.find((row) => row._id === id)
      if (request.method() === 'GET') {
        if (publication.readFails) return route.abort('failed')
        return route.fulfill({ json: { success: true, data: exam } })
      }
      if (request.method() === 'PATCH' && action === 'publish') {
        if (publication.release) await publication.release.promise
        if (publication.reject) return route.fulfill({ status: 409,
          json: { success: false, code: 'CONFLICT', message: 'Exam marks are incomplete for the active roster' } })
        if (publication.disconnect && !publication.commit) return route.abort('failed')
        Object.assign(exam, { published: true, publishedBy: 'mock-admin' })
        if (publication.disconnect) return route.abort('failed')
        return route.fulfill({ json: { success: true, data: exam } })
      }
    }
    if (request.method() === 'GET') {
      if (id && ['teachers', 'students'].includes(name)) {
        return route.fulfill({ json: { success: true, data: data[name].find((row) => row._id === id) } })
      }
      const visibility = url.searchParams.get('status') ?? 'active'
      const exactId = url.searchParams.get('id')
      const q = url.searchParams.get('q')?.toLowerCase()
      const rows = data[name].filter((row) => (visibility === 'all' || Boolean(row.archived) === (visibility === 'archived')) &&
        (!exactId || row._id === exactId) && (!q || [row.name, row.code, row.email].some((value) => value?.toLowerCase().includes(q))))
      const limit = Number(url.searchParams.get('limit') ?? 25)
      return route.fulfill({ json: { success: true, data: rows, pagination: { page: 1, limit, total: rows.length, totalPages: Math.ceil(rows.length / limit) } } })
    }
    if (request.method() === 'POST') {
      const created = { ...body, _id: data[name].length.toString(16).padStart(24, '9'), archived: false }
      data[name].push(created)
      return route.fulfill({ status: 201, json: { success: true, data: created } })
    }
    const record = data[name].find((row) => row._id === id)
    if (request.method() === 'DELETE') Object.assign(record, { archived: true, archiveReason: body.reason })
    else Object.assign(record, body)
    if (commitWithoutReply) return route.abort('failed')
    return route.fulfill({ json: { success: true, data: record } })
  })
  await page.goto('/login')
  await logIn(page, 'admin@school.test', mockPassword)
  await expect(page).toHaveURL(/\/admin\/dashboard$/)
  return calls
}

async function openPublication(page) {
  await page.goto('/admin/academics/exams')
  const row = page.getByRole('row').filter({ hasText: 'Exam to publish' })
  await row.getByRole('button', { name: 'Publish for Exam to publish' }).click()
  const dialog = page.getByRole('dialog', { name: 'Publish exam results' })
  await expect(dialog).toContainText('marks will be locked')
  return { row, dialog }
}

test('student lookup debounces, discards stale results, and handles empty and failed searches', async ({ page, mock }) => {
  const calls = await fixture(page)
  expect(mock.count('/auth/login')).toBe(1)
  const old = Promise.withResolvers()
  const started = Promise.withResolvers()
  await page.route((url) => url.pathname.endsWith('/admin/students') && url.searchParams.has('q'), async (route) => {
    const q = new URL(route.request().url()).searchParams.get('q')
    if (q === 'Stu') {
      started.resolve()
      await old.promise
    }
    if (q === 'fail') return route.fulfill({ status: 500,
      json: { success: false, code: 'INTERNAL', message: 'Unavailable' } })
    return route.fallback()
  })
  await page.goto('/admin/academics/enrollments')
  await page.getByRole('button', { name: 'Add record' }).click()
  const dialog = page.getByRole('dialog')
  const search = dialog.getByRole('combobox', { name: 'Student', exact: true })
  try {
    await search.fill('Stu')
    await started.promise
    await search.fill('no results')
    await expect(dialog.getByText('No matching options')).toBeVisible()
  } finally {
    old.resolve()
  }
  await expect(dialog.getByRole('option', { name: /student@school.test/ })).toHaveCount(0)
  await search.fill('fail')
  await expect(dialog.getByRole('button', { name: 'Retry student search' })).toBeVisible()
  await search.fill('student@school.test')
  await dialog.getByRole('option', { name: /student@school.test/ }).click()
  await expect(dialog.getByText('Selected: Student · student@school.test')).toBeVisible()
  expect(calls.filter(({ name, id }) => name === 'students' && !id).every(({ query }) => query.limit === '20')).toBe(true)
})

test('changing an enrollment session clears the dependent section', async ({ page, mock }) => {
  await fixture(page)
  expect(mock.count('/auth/login')).toBe(1)
  await page.goto('/admin/academics/enrollments')
  await page.getByRole('button', { name: 'Add record' }).click()
  const dialog = page.getByRole('dialog')
  const session = dialog.getByRole('combobox', { name: 'Session', exact: true })
  const section = dialog.getByRole('combobox', { name: 'Section', exact: true })
  await session.selectOption(ids.session)
  await section.selectOption(ids.section)
  await expect(section).toHaveValue(ids.section)
  await session.selectOption('a'.repeat(24))
  await expect(section).toHaveValue('')
  await expect(section.locator('option').filter({ hasText: 'Section A' })).toHaveCount(0)
})

test('publishes only after confirmation, dispatches once and locks the row', async ({ page, mock }) => {
  const release = Promise.withResolvers()
  const calls = await fixture(page, { publication: { release } })
  expect(mock.count('/auth/login')).toBe(1)
  const { row, dialog } = await openPublication(page)
  const writes = () => calls.filter(({ method }) => method === 'PATCH')
  expect(writes()).toHaveLength(0)
  try {
    await dialog.locator('form').evaluate((form) => { form.requestSubmit(); form.requestSubmit() })
    await expect.poll(() => writes().length).toBe(1)
    expect(writes()[0].body).toEqual({})
  } finally {
    release.resolve()
  }
  await expect(row.getByRole('cell', { name: 'Published', exact: true })).toBeVisible()
  await expect(row.getByRole('button')).toHaveCount(0)
})

test('explains a roster conflict and reconciles a committed publication after response loss', async ({ page, mock }) => {
  const publication = { reject: true }
  const calls = await fixture(page, { publication })
  expect(mock.count('/auth/login')).toBe(1)
  const { dialog, row } = await openPublication(page)
  await dialog.getByRole('button', { name: 'Confirm publication' }).click()
  await expect(dialog.getByRole('alert')).toContainText('every eligible student')
  Object.assign(publication, { reject: false, disconnect: true, commit: true })
  await dialog.getByRole('button', { name: 'Confirm publication' }).click()
  await expect(row.getByRole('cell', { name: 'Published', exact: true })).toBeVisible()
  expect(calls.filter(({ method }) => method === 'PATCH')).toHaveLength(2)
})

test('blocks another publication while the authoritative read fails', async ({ page, mock }) => {
  const publication = { disconnect: true, readFails: true }
  const calls = await fixture(page, { publication })
  expect(mock.count('/auth/login')).toBe(1)
  const { dialog } = await openPublication(page)
  const confirm = dialog.getByRole('button', { name: 'Confirm publication' })
  await confirm.click()
  await expect(dialog).toContainText('Publication could not be verified')
  await expect(confirm).toBeDisabled()
  publication.readFails = false
  await dialog.getByRole('button', { name: 'Check previous outcome' }).click()
  await expect(dialog).toContainText('currently unpublished')
  await expect(confirm).toBeDisabled()
  expect(calls.filter(({ method }) => method === 'PATCH')).toHaveLength(1)
})

test('academic operations replace all four placeholders and published and archived rows are read-only', async ({ page, mock }) => {
  await fixture(page)
  expect(mock.count('/auth/login')).toBe(1)
  for (const [route, value] of [['enrollments', 'R-1'], ['allocations', 'Maths (MAT)'], ['timetables', 'A'], ['exams', 'Published exam']]) {
    await page.goto('/admin/academics/' + route)
    await expect(page.getByRole('cell', { name: value, exact: true })).toBeVisible()
  }
  await expect(page.getByRole('button', { name: /^Edit for / })).toHaveCount(0)
  await page.goto('/admin/academics/enrollments')
  await page.getByLabel('Visibility').selectOption('archived')
  await expect(page.getByRole('cell', { name: 'R-2' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Archive' })).toHaveCount(0)
})

test('an uncertain archive reads exact scope and does not replay', async ({ page, mock }) => {
  const calls = await fixture(page, { commitWithoutReply: true })
  expect(mock.count('/auth/login')).toBe(1)
  await page.goto('/admin/academics/enrollments')
  await page.getByRole('button', { name: /^Archive for / }).click()
  await page.getByLabel('Reason').fill('Archive the placement')
  await page.getByRole('dialog').getByRole('button', { name: 'Archive', exact: true }).click()
  await expect(page.getByText('The exact record is currently archived.', { exact: false })).toBeVisible()
  expect(calls.filter(({ method }) => method === 'DELETE')).toHaveLength(1)
  expect(calls).toContainEqual(expect.objectContaining({ method: 'GET', name: 'enrollments',
    query: expect.objectContaining({ id: ids.record, status: 'all' }) }))
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Archive', exact: true })).toBeDisabled()
})

test('enrollment create and edit submit only existing contract fields', async ({ page, mock }) => {
  const calls = await fixture(page)
  expect(mock.count('/auth/login')).toBe(1)
  await page.goto('/admin/academics/enrollments')
  const studentReads = () => calls.filter(({ method, name, id }) =>
    method === 'GET' && name === 'students' && id === ids.student).length
  await expect(page.getByRole('cell', { name: 'Student', exact: true })).toBeVisible()
  const initialReads = studentReads()
  await page.getByRole('button', { name: 'Add record' }).click()
  let form = page.getByRole('dialog')
  await form.getByRole('combobox', { name: 'Student', exact: true }).click()
  await form.getByRole('option', { name: /student@school.test/ }).click()
  await form.getByRole('combobox', { name: 'Session', exact: true }).selectOption(ids.session)
  await form.getByRole('combobox', { name: 'Section', exact: true }).selectOption(ids.section)
  await form.getByLabel('Roll number').fill('R-3')
  await form.getByRole('button', { name: 'Save record' }).click()
  const added = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'R-3', exact: true }) })
  await expect(added.getByRole('cell', { name: 'Student', exact: true })).toBeVisible()
  expect(studentReads()).toBeGreaterThan(initialReads)
  await added.getByRole('button', { name: /^Edit for / }).click()
  form = page.getByRole('dialog')
  await expect(form.getByRole('combobox', { name: 'Session', exact: true })).toHaveCount(0)
  await form.getByLabel('Roll number').fill('R-4')
  await form.getByRole('button', { name: 'Save record' }).click()
  await expect(page.getByRole('cell', { name: 'R-4', exact: true })).toBeVisible()
  expect(calls.filter(({ method }) => method === 'POST' || method === 'PATCH').map(({ method, body }) => [method, body])).toEqual([
    ['POST', { studentId: ids.student, sessionId: ids.session, sectionId: ids.section, rollNo: 'R-3' }],
    ['PATCH', { rollNo: 'R-4' }],
  ])
})

test('enrollment label denial clears cached names and a list retry rereads the label', async ({ page, mock }) => {
  const calls = await fixture(page)
  expect(mock.count('/auth/login')).toBe(1)
  let denied = false
  let listFails = false
  await page.route((url) => url.pathname === `/api/v1/admin/students/${ids.student}`, async (route) => {
    if (!denied) return route.fallback()
    return route.fulfill({ status: 403, json: { success: false, code: 'FORBIDDEN', message: 'Fixture access denied' } })
  })
  await page.route((url) => url.pathname === '/api/v1/admin/enrollments', async (route) => {
    if (!listFails) return route.fallback()
    return route.fulfill({ status: 500, json: { success: false, code: 'INTERNAL', message: 'Fixture list failure' } })
  })
  await page.goto('/admin/academics/enrollments')
  const student = page.getByRole('cell', { name: 'Student', exact: true })
  await expect(student).toBeVisible()
  const initialReads = calls.filter(({ name, id }) => name === 'students' && id === ids.student).length
  await page.getByLabel('Visibility').selectOption('all')
  await expect(student).toHaveCount(2)
  expect(calls.filter(({ name, id }) => name === 'students' && id === ids.student)).toHaveLength(initialReads)

  denied = true
  const refusal = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/v1/admin/students/${ids.student}` && response.status() === 403)
  const refresh = page.getByRole('button', { name: 'Refresh records' })
  await refresh.click()
  await refusal
  await expect(page.getByRole('cell', { name: 'Student unavailable', exact: true })).toHaveCount(2)
  await expect(student).toHaveCount(0)
  await expect(page.getByLabel('Visibility')).toHaveValue('all')

  listFails = true
  await refresh.click()
  await expect(page.getByRole('heading', { name: 'Academic records unavailable' })).toBeVisible()
  denied = false
  listFails = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(student).toHaveCount(2)
  expect(calls.filter(({ name, id }) => name === 'students' && id === ids.student).length).toBeGreaterThan(initialReads)
})

test('reference reload disables stale options and retry uses the newly loaded choices', async ({ page, mock }) => {
  const calls = await fixture(page)
  expect(mock.count('/auth/login')).toBe(1)
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const newSection = 'a'.repeat(24)
  await page.goto('/admin/academics/enrollments')
  const add = page.getByRole('button', { name: 'Add record' })
  const filter = page.getByRole('combobox', { name: 'Filter by Section' })
  await expect(filter.locator('option').filter({ hasText: 'Section A' })).toHaveCount(1)
  let sectionReads = 0
  await page.route(`${apiBase}/admin/sections?*`, async (route) => {
    sectionReads += 1
    if (sectionReads === 1) {
      started.resolve()
      await release.promise
      return route.fulfill({ status: 500, json: { success: false, message: 'Fixture reference failure' } })
    }
    return route.fulfill({ json: { success: true,
      data: [{ _id: newSection, name: 'Section B', capacity: 12, archived: false,
        sessionId: ids.session, classId: ids.klass, classTeacherId: ids.teacher }],
      pagination: { page: 1, limit: 100, total: 1, totalPages: 1 },
    } })
  })
  try {
    const edit = page.getByRole('row').filter({ hasText: 'R-1' }).getByRole('button', { name: /^Edit for / })
    const dialog = page.getByRole('dialog')
    const fillEnrollment = async (section, rollNo) => {
      await dialog.getByRole('combobox', { name: 'Student', exact: true }).click()
      await dialog.getByRole('option', { name: /student@school.test/ }).click()
      await dialog.getByRole('combobox', { name: 'Session', exact: true }).selectOption(ids.session)
      await dialog.getByRole('combobox', { name: 'Section', exact: true }).selectOption(section)
      await dialog.getByLabel('Roll number').fill(rollNo)
      await dialog.getByRole('button', { name: 'Save record' }).click()
    }
    await add.click()
    await fillEnrollment(ids.section, 'R-3')
    await started.promise
    await expect(page.getByText('Loading active reference options…')).toBeVisible()
    await expect(add).toBeDisabled()
    await expect(edit).toBeDisabled()
    await expect(filter).toBeDisabled()
    await expect(filter.locator('option').filter({ hasText: 'Section A' })).toHaveCount(0)
    release.resolve()
    await expect(page.getByRole('heading', { name: 'Active reference options unavailable' })).toBeVisible()
    await expect(add).toBeDisabled()
    await expect(edit).toBeDisabled()
    await expect(filter).toBeDisabled()
    expect(calls.filter(({ method }) => method !== 'GET')).toHaveLength(1)
    await page.getByRole('button', { name: 'Retry references' }).click()
    await expect(edit).toBeEnabled()
    await add.click()
    const choices = dialog.getByRole('combobox', { name: 'Section', exact: true }).locator('option')
    await expect(choices).toHaveText(['Select', 'Section B'])
    await fillEnrollment(newSection, 'R-4')
    await expect(page.getByRole('cell', { name: 'R-4', exact: true })).toBeVisible()
    expect(calls.filter(({ method }) => method === 'POST').map(({ body }) => body.sectionId)).toEqual([ids.section, newSection])
  } finally {
    release.resolve()
  }
})

test('academic operations accept an exact record ID alongside visibility', async ({ page, mock }) => {
  const calls = await fixture(page)
  expect(mock.count('/auth/login')).toBe(1)
  await page.goto('/admin/academics/enrollments')
  await page.getByLabel('Visibility').selectOption('all')
  await expect(page.getByRole('cell', { name: 'R-2', exact: true })).toBeVisible()
  await page.getByLabel('Record ID').fill(ids.archived)
  await page.getByRole('button', { name: 'Apply ID filter' }).click()
  await expect(page.getByText('1 item · Page 1 of 1')).toBeVisible()
  await expect(page.getByRole('cell', { name: 'R-2', exact: true })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'R-1', exact: true })).toHaveCount(0)
  expect(calls.findLast(({ name }) => name === 'enrollments')).toMatchObject({ query: { id: ids.archived, status: 'all', page: '1' } })
})
