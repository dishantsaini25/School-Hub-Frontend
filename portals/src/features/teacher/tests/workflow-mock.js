import { expect, mockPassword, test as authTest } from '../../../../e2e/fixtures/mock-api.js'
import { apiBase, dashboardHeading, logIn, portalOrigin } from '../../../../e2e/helpers/portal.js'
import { workflowFixtures as f, workflowFailure, workflowSuccess } from './response-fixtures.js'
import { attendanceStatuses, isAttendanceRevision, isCalendarDate, todayIST } from '../attendance-data.js'

const id = (number) => number.toString(16).padStart(24, '0')

export const fixtureDate = todayIST(Date.now() - 86400000)
export const fixtureScope = { classId: f.classId, sectionId: f.cedar._id, subjectId: f.science._id, date: fixtureDate, period: 1 }
const base = new URL(apiBase)
const paths = new Map([
  ['/teacher/classes', 'classes'], ['/public/classes', 'classNames'], ['/teacher/attendance', 'attendance'],
  ['/teacher/attendance/bulk', 'bulk'], ['/teacher/timetable', 'timetable'],
  ['/teacher/class-teacher-sections', 'classTeacherSections'],
  ['/teacher/assignments', 'assignments'],
])
const rosterPath = /^\/teacher\/classes\/([a-f0-9]{24})\/students$/
const correctionPath = /^\/teacher\/attendance\/([a-f0-9]{24})$/
const assignmentPath = /^\/teacher\/assignments\/([a-f0-9]{24})$/
const assignmentSubmissionsPath = /^\/teacher\/assignments\/([a-f0-9]{24})\/submissions$/
const headers = {
  'Access-Control-Allow-Origin': portalOrigin,
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
}

function match(url) {
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname + '/')) return null
  const path = url.pathname.slice(base.pathname.length)
  return paths.get(path) ?? (rosterPath.test(path) ? 'roster' : correctionPath.test(path) ? 'correction'
    : assignmentSubmissionsPath.test(path) ? 'assignmentSubmissions' : assignmentPath.test(path) ? 'assignment' : null)
}

export const test = authTest.extend({
  workflow: async ({ page, mock }, use) => {
    // Supply contract-shaped teacher IDs through the per-test shared auth fixture.
    mock.parent.users['teacher@school.test'] = { _id: f.teacherId, name: 'Mock teacher', role: 'teacher' }
    mock.parent.users['teacher2@school.test'] = { _id: f.otherTeacherId, name: 'Mock other teacher', role: 'teacher' }
    let issuedSession
    const calls = []
    const holds = new Set()
    const active = new Set()
    const state = {
      records: [], allocations: f.allocations,
      dailySections: [{ ...f.cedar, classId: f.classNames[0], sessionId: f.sessionId }],
      assignments: [f.assignment()], submissions: [], notifications: [], failNextAssignmentCreate: false,
    }
    let nextId = 100
    const dailySections = (actorId) => actorId === f.teacherId ? state.dailySections : []
    const subjectAuthority = (section, subject) => state.allocations.some(({ sectionId, subjectId }) =>
      sectionId._id === section && subjectId._id === subject)
    const authorized = (row, actorId) => row.period === 0
      ? dailySections(actorId).some(({ _id }) => _id === row.sectionId)
      : subjectAuthority(row.sectionId, row.subjectId)
    const eligible = (sectionId, studentId) => f.roster(sectionId).some((row) => row.studentId._id === studentId)
    const validDate = (date) => isCalendarDate(date) && date <= todayIST() && date >= todayIST(Date.now() - 30 * 86400000)
    const replies = {
      classes: ({ actorId }) => workflowSuccess(state.allocations.map((row) => ({ ...row, teacherId: actorId }))),
      classTeacherSections: ({ actorId }) => workflowSuccess(dailySections(actorId)),
      classNames: () => workflowSuccess(f.classNames),
      roster: ({ actorId, path, query }) => {
        const classId = rosterPath.exec(path)[1]
        if (Object.keys(query).length !== 2 || (query.mode !== undefined ? query.mode !== 'daily' : !query.subjectId)) {
          return workflowFailure(400, 'INVALID')
        }
        const allowed = query.mode === 'daily'
          ? dailySections(actorId).some(({ _id, classId: subjectClass }) => _id === query.sectionId && subjectClass._id === classId)
          : state.allocations.some(({ sectionId, subjectId }) => sectionId.classId === classId &&
            sectionId._id === query.sectionId && subjectId._id === query.subjectId)
        return allowed ? workflowSuccess(f.roster(query.sectionId)) : workflowFailure(403, 'FORBIDDEN')
      },
      attendance: ({ actorId }) => workflowSuccess(state.records
        .filter((row) => row.markedBy === actorId && !row.archived && authorized(row, actorId))
        .map((row) => ({ ...row, revision: row.revision ?? 0 }))),
      bulk: ({ body, actorId }) => {
        const { period, subjectId, sectionId, date, entries } = body
        if (Object.keys(body).some((key) => !['period', 'subjectId', 'sectionId', 'date', 'entries'].includes(key)) ||
            !validDate(date) || !Number.isInteger(period) || period < 0 || period > 8 ||
            (period === 0 ? subjectId !== undefined : !subjectId) ||
            !Array.isArray(entries) || !entries.length || entries.length > 100 ||
            new Set(entries.map(({ studentId }) => studentId)).size !== entries.length ||
            entries.some(({ studentId, status }) => !eligible(sectionId, studentId) || !attendanceStatuses.includes(status))) {
          return workflowFailure(400, 'INVALID')
        }
        if (!authorized(body, actorId)) return workflowFailure(403, 'FORBIDDEN')
        if (entries.some(({ studentId }) => state.records.some((row) =>
          !row.archived && row.studentId === studentId && row.date === date && row.period === period))) {
          return workflowFailure(409, 'CONFLICT')
        }
        const rows = entries.map(({ studentId, status }) => ({
          ...f.attendance(body, studentId, status, nextId++), markedBy: actorId,
        }))
        state.records = [...state.records, ...rows]
        return workflowSuccess(rows, 201)
      },
      correction: ({ path, body, actorId }) => {
        const { status, reason, expectedRevision } = body
        if (Object.keys(body).some((key) => !['status', 'reason', 'expectedRevision'].includes(key)) ||
            typeof reason !== 'string' || !reason.trim() || reason.trim().length > 180 ||
            !attendanceStatuses.includes(status) || (expectedRevision !== undefined && !isAttendanceRevision(expectedRevision))) {
          return workflowFailure(400, 'INVALID')
        }
        const row = state.records.find((entry) => entry._id === correctionPath.exec(path)[1] && !entry.archived)
        if (!row) return workflowFailure(404, 'NOT_FOUND')
        if (row.markedBy !== actorId || !authorized(row, actorId)) return workflowFailure(403, 'FORBIDDEN')
        if (!eligible(row.sectionId, row.studentId) || !validDate(row.date)) return workflowFailure(400, 'INVALID')
        const revision = row.revision ?? 0
        if (expectedRevision !== undefined && expectedRevision !== revision) return workflowFailure(409, 'CONFLICT')
        const updated = { ...row, status, revision: revision + 1 }
        state.records = state.records.map((entry) => entry === row ? updated : entry)
        return workflowSuccess(updated)
      },
      timetable: ({ actorId }) => workflowSuccess(f.timetable.map((row) => ({ ...row, teacherId: actorId }))),
      assignments: ({ method, query, body, actorId }) => {
        if (method === 'GET') {
          const page = Number(query.page ?? 1)
          const limit = Number(query.limit ?? 25)
          const rows = state.assignments.filter((row) => !row.archived).slice((page - 1) * limit, page * limit)
          const total = state.assignments.filter((row) => !row.archived).length
          return { status: 200, body: { success: true, message: 'OK', data: rows,
            pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } } }
        }
        if (method !== 'POST') return workflowFailure(405, 'INVALID')
        if (state.failNextAssignmentCreate) return 'network-failure'
        const row = f.assignment({ ...body, _id: id(nextId++), teacherId: actorId })
        state.assignments = [row, ...state.assignments]
        if (row.status === 'published') state.notifications.push(row._id)
        return workflowSuccess(row, 201)
      },
      assignment: ({ method, path, body, actorId }) => {
        const rowId = assignmentPath.exec(path)[1]
        const row = state.assignments.find((item) => item._id === rowId && !item.archived)
        if (!row) return workflowFailure(404, 'NOT_FOUND')
        if (method === 'GET') return workflowSuccess(row)
        if (row.teacherId !== actorId) return workflowFailure(403, 'FORBIDDEN')
        if (method === 'PATCH') {
          if (state.submissions.some((item) => item.assignmentId === rowId) &&
              ((body.maxMarks !== undefined && body.maxMarks !== row.maxMarks) || body.status === 'draft')) return workflowFailure(409, 'CONFLICT')
          const previousStatus = row.status
          Object.assign(row, body, { updatedAt: '2026-08-03T00:00:00.000Z' })
          if (previousStatus !== 'published' && row.status === 'published') state.notifications.push(rowId)
          return workflowSuccess(row)
        }
        if (method === 'DELETE') {
          row.archived = true
          row.archiveReason = body.reason
          return workflowSuccess(row)
        }
        return workflowFailure(405, 'INVALID')
      },
      assignmentSubmissions: ({ path, actorId }) => {
        const rowId = assignmentSubmissionsPath.exec(path)[1]
        const row = state.assignments.find((item) => item._id === rowId && !item.archived)
        if (!row) return workflowFailure(404, 'NOT_FOUND')
        if (row.teacherId !== actorId || !state.allocations.some(({ sectionId, subjectId }) =>
          sectionId._id === row.sectionId && subjectId._id === row.subjectId)) return workflowFailure(403, 'FORBIDDEN')
        return workflowSuccess(state.submissions.filter((item) => item.assignmentId === rowId && !item.archived))
      },
    }

    page.on('response', (response) => {
      if (response.status() === 200 && response.request().method() === 'POST' &&
          [apiBase + '/auth/login', apiBase + '/auth/refresh'].includes(response.url())) {
        issuedSession = response.json().then((body) => body?.data, () => undefined)
      }
    })

    await page.route((url) => Boolean(match(url)), async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      const key = match(url)
      const method = request.method()
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers })
      const methods = { bulk: ['POST'], correction: ['PATCH'], assignments: ['GET', 'POST'],
        assignment: ['GET', 'PATCH', 'DELETE'], assignmentSubmissions: ['GET'] }
      expect(methods[key] ?? ['GET']).toContain(method)
      const session = await issuedSession
      expect(Boolean(session?.accessToken) && await request.headerValue('authorization') === `Bearer ${session.accessToken}`).toBe(true)
      expect(session?.user?.role).toBe('teacher')
      const query = Object.fromEntries(url.searchParams)
      expect([...url.searchParams.keys()].sort()).toEqual(key === 'roster'
        ? query.mode === 'daily' ? ['mode', 'sectionId'] : ['sectionId', 'subjectId']
        : key === 'assignments' && method === 'GET' ? ['limit', 'page'] : [])
      const done = Promise.withResolvers()
      active.add(done.promise)
      const call = { key, method, actorId: session.user._id, path: url.pathname.slice(base.pathname.length), query, body: method !== 'GET' ? request.postDataJSON() : undefined, settled: done.promise }
      calls.push(call)
      try {
        const selected = replies[key]
        const reply = typeof selected === 'function' ? await selected(call) : selected
        if (request.failure()) return
        if (reply === 'network-failure') await route.abort('failed')
        else await route.fulfill({ status: reply.status, json: reply.body, headers })
      } finally {
        done.resolve()
        active.delete(done.promise)
      }
    })

    function hold(reply) {
      const started = Promise.withResolvers()
      const release = Promise.withResolvers()
      holds.add(release.resolve)
      return {
        started: started.promise,
        reply: async (call) => {
          started.resolve(call)
          await release.promise
          return typeof reply === 'function' ? reply(call) : reply
        },
        release() { holds.delete(release.resolve); release.resolve() },
      }
    }

    try {
      await use({ replies, state, hold, calls, count: (key) => calls.filter((call) => call.key === key).length, mock })
    } finally {
      for (const release of holds) release()
      await Promise.all([...active])
    }
  },
})

export async function openWorkflow(page, workflow, path, beforeOpen) {
  workflow.mock.nextRead('/teacher/dashboard', workflowSuccess({ allocations: f.allocations.length, pendingLeaves: 2, assignments: 7 }))
  await page.goto('/login')
  await logIn(page, 'teacher@school.test', mockPassword)
  await expect(dashboardHeading(page, 'teacher')).toBeVisible()
  await expect(page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Active assignments', exact: true }) }).getByText('7', { exact: true })).toBeVisible()
  await expect(page.getByRole('rowheader', { name: f.maple.name, exact: true })).toBeVisible()
  beforeOpen?.()
  await page.goto('/teacher/' + path)
  await expect(page.getByRole('heading', { name: path === 'attendance' ? 'Attendance' : 'Timetable', exact: true })).toBeVisible()
}

export async function expectNoPageOverflow(page) {
  await expect.poll(() => page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
}

export { expect }
