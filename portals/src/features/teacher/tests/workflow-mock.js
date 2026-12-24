import { expect, mockPassword, test as authTest } from '../../../../e2e/fixtures/mock-api.js'
import { apiBase, dashboardHeading, logIn, portalOrigin } from '../../../../e2e/helpers/portal.js'
import { workflowFixtures as f, workflowFailure, workflowSuccess } from './response-fixtures.js'
import { todayIST } from '../attendance-data.js'

export const fixtureDate = todayIST(Date.now() - 86400000)
export const fixtureScope = { classId: f.classId, sectionId: f.cedar._id, subjectId: f.science._id, date: fixtureDate, period: 1 }
const base = new URL(apiBase)
const paths = new Map([
  ['/teacher/classes', 'classes'], ['/public/classes', 'classNames'], ['/teacher/attendance', 'attendance'],
  ['/teacher/attendance/bulk', 'bulk'], ['/teacher/timetable', 'timetable'],
])
const rosterPath = /^\/teacher\/classes\/([a-f0-9]{24})\/students$/
const headers = {
  'Access-Control-Allow-Origin': portalOrigin,
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}

function match(url) {
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname + '/')) return null
  const path = url.pathname.slice(base.pathname.length)
  return paths.get(path) ?? (rosterPath.test(path) ? 'roster' : null)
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
    const state = { records: [] }
    let nextId = 100
    const replies = {
      classes: ({ actorId }) => workflowSuccess(f.allocations.map((row) => ({ ...row, teacherId: actorId }))),
      classNames: () => workflowSuccess(f.classNames),
      roster: ({ path, query }) => {
        const classId = rosterPath.exec(path)[1]
        const allowed = f.allocations.some(({ sectionId, subjectId }) => sectionId.classId === classId &&
          sectionId._id === query.sectionId && subjectId._id === query.subjectId)
        return allowed ? workflowSuccess(f.roster(query.sectionId)) : workflowFailure(403, 'FORBIDDEN')
      },
      attendance: ({ actorId }) => workflowSuccess(state.records.filter((row) => row.markedBy === actorId)),
      bulk: ({ body, actorId }) => {
        const rows = body.entries.map(({ studentId, status }) => ({ ...f.attendance(body, studentId, status, nextId++), markedBy: actorId }))
        state.records = [...state.records, ...rows]
        return workflowSuccess(rows, 201)
      },
      timetable: ({ actorId }) => workflowSuccess(f.timetable.map((row) => ({ ...row, teacherId: actorId }))),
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
      expect(method).toBe(key === 'bulk' ? 'POST' : 'GET')
      const session = await issuedSession
      expect(Boolean(session?.accessToken) && await request.headerValue('authorization') === `Bearer ${session.accessToken}`).toBe(true)
      expect(session?.user?.role).toBe('teacher')
      const query = Object.fromEntries(url.searchParams)
      expect([...url.searchParams.keys()].sort()).toEqual(key === 'roster' ? ['sectionId', 'subjectId'] : [])
      const done = Promise.withResolvers()
      active.add(done.promise)
      const call = { key, method, actorId: session.user._id, path: url.pathname.slice(base.pathname.length), query, body: method === 'POST' ? request.postDataJSON() : undefined, settled: done.promise }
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

export async function openWorkflow(page, workflow, path) {
  workflow.mock.nextRead('/teacher/dashboard', workflowSuccess({ allocations: f.allocations.length, pendingLeaves: 2, assignments: 7 }))
  await page.goto('/login')
  await logIn(page, 'teacher@school.test', mockPassword)
  await expect(dashboardHeading(page, 'teacher')).toBeVisible()
  await expect(page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Active assignments', exact: true }) }).getByText('7', { exact: true })).toBeVisible()
  await expect(page.getByRole('rowheader', { name: f.maple.name, exact: true })).toBeVisible()
  await page.goto('/teacher/' + path)
  await expect(page.getByRole('heading', { name: path === 'attendance' ? 'Attendance' : 'Timetable', exact: true })).toBeVisible()
}

export async function expectNoPageOverflow(page) {
  await expect.poll(() => page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
}

export { expect }
