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
  ['/teacher/exams', 'exams'], ['/teacher/marks', 'marks'], ['/teacher/marks/bulk', 'marksBulk'],
  ['/teacher/leaves', 'leaves'], ['/notifications', 'notifications'], ['/chat/conversations', 'conversations'],
])
const leavePath = /^\/teacher\/leaves\/[a-f0-9]{24}$/
const notificationPath = /^\/notifications\/[a-f0-9]{24}\/read$/
const messagePath = /^\/chat\/conversations\/[a-f0-9]{24}\/messages$/
const readConversationPath = /^\/chat\/conversations\/[a-f0-9]{24}\/read$/
const rosterPath = /^\/teacher\/classes\/([a-f0-9]{24})\/students$/
const correctionPath = /^\/teacher\/attendance\/([a-f0-9]{24})$/
const assignmentPath = /^\/teacher\/assignments\/([a-f0-9]{24})$/
const assignmentSubmissionsPath = /^\/teacher\/assignments\/([a-f0-9]{24})\/submissions$/
const submissionPath = /^\/teacher\/submissions\/([a-f0-9]{24})$/
const markPath = /^\/teacher\/marks\/([a-f0-9]{24})$/
const headers = {
  'Access-Control-Allow-Origin': portalOrigin,
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
}

function match(url) {
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname + '/')) return null
  const path = url.pathname.slice(base.pathname.length)
  return paths.get(path) ?? (rosterPath.test(path) ? 'roster' : correctionPath.test(path) ? 'correction'
    : assignmentSubmissionsPath.test(path) ? 'assignmentSubmissions' : submissionPath.test(path) ? 'submission' :
      markPath.test(path) ? 'mark' : assignmentPath.test(path) ? 'assignment' : leavePath.test(path) ? 'leave' :
        notificationPath.test(path) ? 'notification' : messagePath.test(path) ? 'messages' :
          readConversationPath.test(path) ? 'conversationRead' : null)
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
      exams: [f.exam()], marks: [], failNextGradeAfterWrite: false, failNextMarksBulkAfterWrite: false,
      failNextMarkCorrectionAfterWrite: false, rosters: {},
    }
    let nextId = 100
    const dailySections = (actorId) => actorId === f.teacherId ? state.dailySections : []
    const subjectAuthority = (section, subject) => state.allocations.some(({ sectionId, subjectId }) =>
      sectionId._id === section && subjectId._id === subject)
    const allocationsFor = (actorId) => actorId === f.otherTeacherId
      ? state.allocations.filter(({ sectionId, subjectId }) => subjectId._id === f.science._id &&
        [f.cedar._id, f.maple._id].includes(sectionId._id)).map((row) => ({ ...row, teacherId: actorId }))
      : state.allocations.filter(({ teacherId }) => teacherId === actorId)
    const actorHasPair = (actorId, section, subject) => allocationsFor(actorId).some(({ sectionId, subjectId }) =>
      sectionId._id === section && subjectId._id === subject)
    const authorized = (row, actorId) => row.period === 0
      ? dailySections(actorId).some(({ _id }) => _id === row.sectionId)
      : subjectAuthority(row.sectionId, row.subjectId)
    const rosterFor = (sectionId) => state.rosters[sectionId] ?? f.roster(sectionId)
    const eligible = (sectionId, studentId) => rosterFor(sectionId).some((row) => row.studentId._id === studentId)
    const validDate = (date) => isCalendarDate(date) && date <= todayIST() && date >= todayIST(Date.now() - 30 * 86400000)
    const replies = {
      leaves: workflowSuccess([]), notifications: workflowSuccess([]), conversations: workflowSuccess([]),
      leave: workflowFailure(404, 'NOT_FOUND'), notification: workflowFailure(404, 'NOT_FOUND'),
      messages: workflowFailure(404, 'NOT_FOUND'), conversationRead: workflowFailure(404, 'NOT_FOUND'),
      classes: ({ actorId }) => workflowSuccess(allocationsFor(actorId)),
      classTeacherSections: ({ actorId }) => workflowSuccess(dailySections(actorId)),
      classNames: () => workflowSuccess(f.classNames),
      roster: ({ actorId, path, query }) => {
        const classId = rosterPath.exec(path)[1]
        if (Object.keys(query).length !== 2 || (query.mode !== undefined ? query.mode !== 'daily' : !query.subjectId)) {
          return workflowFailure(400, 'INVALID')
        }
        const allowed = query.mode === 'daily'
          ? dailySections(actorId).some(({ _id, classId: subjectClass }) => _id === query.sectionId && subjectClass._id === classId)
          : allocationsFor(actorId).some(({ sectionId, subjectId }) =>
            sectionId.classId === classId && sectionId._id === query.sectionId && subjectId._id === query.subjectId)
        return allowed ? workflowSuccess(rosterFor(query.sectionId)) : workflowFailure(403, 'FORBIDDEN')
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
          const eligibleRows = state.assignments.filter((row) => !row.archived && row.teacherId === actorId &&
            actorHasPair(actorId, row.sectionId, row.subjectId))
          const rows = eligibleRows.slice((page - 1) * limit, page * limit)
          const total = eligibleRows.length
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
        if (row.teacherId !== actorId || !actorHasPair(actorId, row.sectionId, row.subjectId)) return workflowFailure(403, 'FORBIDDEN')
        if (method === 'GET') return workflowSuccess(row)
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
        if (row.teacherId !== actorId || !actorHasPair(actorId, row.sectionId, row.subjectId)) return workflowFailure(403, 'FORBIDDEN')
        return workflowSuccess(state.submissions.filter((item) => item.assignmentId === rowId && !item.archived))
      },
      submission: ({ method, path, body, actorId }) => {
        if (method !== 'PATCH') return workflowFailure(405, 'INVALID')
        const submissionId = submissionPath.exec(path)[1]
        const row = state.submissions.find((item) => item._id === submissionId && !item.archived)
        if (!row) return workflowFailure(404, 'NOT_FOUND')
        const assignment = state.assignments.find((item) => item._id === row.assignmentId && !item.archived)
        if (!assignment || assignment.teacherId !== actorId || !actorHasPair(actorId, assignment.sectionId, assignment.subjectId) ||
            !eligible(assignment.sectionId, row.studentId?._id ?? row.studentId)) return workflowFailure(403, 'FORBIDDEN')
        if (row.marks !== undefined && row.feedback !== undefined) return workflowFailure(409, 'CONFLICT')
        if (Object.keys(body).sort().join(',') !== 'feedback,marks' || !Number.isSafeInteger(body.marks) ||
            body.marks < 0 || body.marks > assignment.maxMarks || typeof body.feedback !== 'string' ||
            !body.feedback.trim() || body.feedback.trim().length > 2000) return workflowFailure(400, 'INVALID')
        row.marks = body.marks
        row.feedback = body.feedback.trim()
        if (state.failNextGradeAfterWrite) { state.failNextGradeAfterWrite = false; return 'network-failure' }
        return workflowSuccess({ ...row, studentId: row.studentId?._id ?? row.studentId })
      },
      exams: ({ actorId }) => workflowSuccess(state.exams.filter((row) => !row.archived &&
        actorHasPair(actorId, row.sectionId, row.subjectId))),
      marks: ({ actorId }) => workflowSuccess(state.marks.filter((row) => !row.archived && row.enteredBy === actorId &&
        state.exams.some((exam) => exam._id === row.examId && !exam.archived && actorHasPair(actorId, exam.sectionId, exam.subjectId)))),
      marksBulk: ({ method, body, actorId }) => {
        if (method !== 'POST') return workflowFailure(405, 'INVALID')
        const exam = state.exams.find((row) => row._id === body.examId && !row.archived)
        if (!exam || !actorHasPair(actorId, exam.sectionId, exam.subjectId)) return workflowFailure(403, 'FORBIDDEN')
        if (exam.published) return workflowFailure(409, 'CONFLICT')
        if (Object.keys(body).sort().join(',') !== 'entries,examId' || !Array.isArray(body.entries) ||
            body.entries.length < 1 || body.entries.length > 100 ||
            new Set(body.entries.map(({ studentId }) => studentId)).size !== body.entries.length ||
            body.entries.some(({ studentId, marksObtained, isAbsent }) => !eligible(exam.sectionId, studentId) ||
              !Number.isSafeInteger(marksObtained) || marksObtained < 0 || marksObtained > exam.maxMarks ||
              typeof isAbsent !== 'boolean' || (isAbsent && marksObtained !== 0))) return workflowFailure(400, 'INVALID')
        if (body.entries.some(({ studentId }) => state.marks.some((row) => !row.archived && row.examId === exam._id && row.studentId === studentId))) {
          return workflowFailure(409, 'CONFLICT')
        }
        const rows = body.entries.map((entry) => f.mark({ ...entry, _id: id(nextId++), examId: exam._id, enteredBy: actorId }))
        state.marks = [...state.marks, ...rows]
        if (state.failNextMarksBulkAfterWrite) { state.failNextMarksBulkAfterWrite = false; return 'network-failure' }
        return workflowSuccess(rows, 201)
      },
      mark: ({ method, path, body, actorId }) => {
        if (method !== 'PATCH') return workflowFailure(405, 'INVALID')
        const row = state.marks.find((item) => item._id === markPath.exec(path)[1] && !item.archived)
        if (!row) return workflowFailure(404, 'NOT_FOUND')
        const exam = state.exams.find((item) => item._id === row.examId && !item.archived)
        if (row.enteredBy !== actorId || !exam || exam.published || !actorHasPair(actorId, exam.sectionId, exam.subjectId) ||
            !eligible(exam.sectionId, row.studentId)) return workflowFailure(exam?.published ? 409 : 403, exam?.published ? 'CONFLICT' : 'FORBIDDEN')
        if (Object.keys(body).sort().join(',') !== 'isAbsent,marksObtained,reason' ||
            !Number.isSafeInteger(body.marksObtained) || body.marksObtained < 0 || body.marksObtained > exam.maxMarks ||
            typeof body.isAbsent !== 'boolean' || (body.isAbsent && body.marksObtained !== 0) ||
            typeof body.reason !== 'string' || !body.reason.trim() || body.reason.trim().length > 180) return workflowFailure(400, 'INVALID')
        Object.assign(row, { marksObtained: body.marksObtained, isAbsent: body.isAbsent })
        if (state.failNextMarkCorrectionAfterWrite) { state.failNextMarkCorrectionAfterWrite = false; return 'network-failure' }
        return workflowSuccess(row)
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
        assignment: ['GET', 'PATCH', 'DELETE'], assignmentSubmissions: ['GET'], submission: ['PATCH'],
        exams: ['GET'], marks: ['GET'], marksBulk: ['POST'], mark: ['PATCH'],
        leave: ['PATCH'], notification: ['PATCH'], messages: ['GET', 'POST'], conversationRead: ['PATCH'] }
      expect(methods[key] ?? ['GET']).toContain(method)
      const session = await issuedSession
      expect(Boolean(session?.accessToken) && await request.headerValue('authorization') === `Bearer ${session.accessToken}`).toBe(true)
      expect(session?.user?.role).toBe('teacher')
      const query = Object.fromEntries(url.searchParams)
      expect([...url.searchParams.keys()].sort()).toEqual(key === 'roster'
        ? query.mode === 'daily' ? ['mode', 'sectionId'] : ['sectionId', 'subjectId']
        : ['assignments', 'notifications', 'messages'].includes(key) && method === 'GET' ? ['limit', 'page'] : [])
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
