import { expect, test as base } from '@playwright/test'
import { classesResponses, dashboardResponses } from '../../src/features/teacher/tests/response-fixtures.js'
import { parentFixtures, studentDashboard } from './dashboard-data.js'
import { apiBase, portalOrigin, roles } from '../helpers/portal.js'

export const mockPassword = 'mock-password-only'
const success = (data) => ({ success: true, message: 'OK', data })
const failure = (code, message) => ({ success: false, code, message, fieldErrors: {} })
export const mockSuccess = (data) => ({ status: 200, body: success(data) })
export const mockFailure = (status, code) => ({ status, body: failure(code, 'Synthetic ' + code) })

export const adminDashboard = {
  students: 12,
  pending: 2,
  unpaid: 5,
  recent: [
    {
      _id: '000000000000000000000002',
      actorId: '000000000000000000000010',
      actorLabel: 'Synthetic administrator',
      action: 'POST /admin/users',
      target: '000000000000000000000020',
      createdAt: '2026-12-15T10:00:00.000Z',
    },
    {
      _id: '000000000000000000000001',
      actorId: null,
      actorLabel: 'Anonymous / System',
      action: 'POST /admissions/applications',
      target: null,
      createdAt: '2026-12-15T09:00:00.000Z',
    },
  ],
}

const authEndpoints = new Map([
  ['/auth/login', 'POST'],
  ['/auth/refresh', 'POST'],
  ['/auth/logout', 'POST'],
  ['/auth/me', 'GET'],
])

const readRoles = new Map([
  ['/admin/dashboard', 'admin'],
  ['/student/dashboard', 'student'],
  ['/teacher/dashboard', 'teacher'],
  ['/teacher/classes', 'teacher'],
  ['/parent/children', 'parent'],
])
const childDashboard = /^\/parent\/children\/([a-f0-9]{24})\/dashboard$/

export const test = base.extend({
  mock: async ({ context }, use) => {
    let activeSession
    let revision = 0
    let loginGate
    let refreshGate
    const parent = parentFixtures()
    const pendingReads = new Map()
    const gates = new Set()
    const calls = []
    const unexpected = []
    const fail = { login: false, identity: false, logout: false }
    const originHeaders = {
      'Access-Control-Allow-Origin': portalOrigin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Portal',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    }

    function issue(user) {
      const accessToken = `mock-bearer-${++revision}`
      const cookie = `mock-cookie-${revision}`
      activeSession = { user, accessToken, cookie }
      return activeSession
    }

    await context.route('**/*', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin === portalOrigin) return route.continue()
      const endpoint = url.href.startsWith(apiBase + '/') ? url.pathname.slice('/api/v1'.length) : ''
      const childId = childDashboard.exec(endpoint)?.[1]
      const readRole = childId ? 'parent' : readRoles.get(endpoint)
      const expectedMethod = readRole ? 'GET' : authEndpoints.get(endpoint)
      if (!expectedMethod) {
        unexpected.push(url.origin + url.pathname)
        return route.abort('blockedbyclient')
      }
      const method = request.method()
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: originHeaders })
      if (method !== expectedMethod) {
        unexpected.push(`${method} ${endpoint}`)
        return route.abort('blockedbyclient')
      }

      calls.push(endpoint)
      const respond = (status, json, cookie) => route.fulfill({
        status, json, headers: cookie ? { ...originHeaders, 'Set-Cookie': cookie } : originHeaders,
      })
      const unauthorized = () => respond(401, failure('UNAUTHORIZED', 'Synthetic authentication rejection'))
      const setSession = (identity) => {
        const { user, accessToken, cookie } = issue(identity)
        return respond(200, success({ user, accessToken }), `school=${cookie}; Path=/api/v1/auth; HttpOnly; SameSite=Strict; Max-Age=604800`)
      }

      if (endpoint === '/auth/login') {
        if (loginGate) await loginGate.promise
        if (fail.login) return route.abort('failed')
        const { email, password } = request.postDataJSON()
        const role = roles.find((candidate) => email === `${candidate}@school.test`)
        const user = parent.users[email] ?? (role && { _id: `mock-${role}`, name: `Mock ${role}`, role })
        return user && password === mockPassword ? setSession(user) : unauthorized()
      }
      if (endpoint === '/auth/refresh') {
        if (refreshGate) await refreshGate.promise
        const cookie = await request.headerValue('cookie')
        if (await request.headerValue('x-portal') !== '1') return respond(403, failure('FORBIDDEN', 'Portal header required'))
        if (!activeSession || !cookie?.split('; ').includes(`school=${activeSession.cookie}`)) return unauthorized()
        return setSession(activeSession.user)
      }

      const bearer = await request.headerValue('authorization')
      if (!activeSession || bearer !== `Bearer ${activeSession.accessToken}`) return unauthorized()
      if (readRole) {
        const { user } = activeSession
        if (user.role !== readRole || (childId && !parent.linkedIds(user).includes(childId))) {
          return respond(403, failure('FORBIDDEN', 'Synthetic role or linked-child rejection'))
        }
        const defaults = {
          '/admin/dashboard': () => mockSuccess(adminDashboard),
          '/student/dashboard': () => mockSuccess(studentDashboard),
          '/teacher/dashboard': () => dashboardResponses.nonzero,
          '/teacher/classes': () => classesResponses.assigned,
          '/parent/children': () => mockSuccess(parent.children(user)),
        }
        const queue = pendingReads.get(endpoint)
        const planned = queue?.[0]
        if (planned && !planned.untilCleared) queue.shift()
        const completed = planned && Promise.withResolvers()
        if (completed) planned.active.add(completed.promise)
        const { status, body } = planned?.reply ?? (childId
          ? parent.missingEnrollment.has(childId)
            ? mockFailure(404, 'NOT_FOUND')
            : mockSuccess(parent.dashboard(childId))
          : defaults[endpoint]())
        planned?.started.resolve()
        try {
          if (planned?.hold) await planned.hold.promise
          if (!request.failure()) await respond(status, body)
        } finally {
          if (completed) {
            completed.resolve()
            planned.active.delete(completed.promise)
          }
        }
        return
      }
      if (endpoint === '/auth/me') {
        if (fail.identity) return route.abort('failed')
        return respond(200, success(activeSession.user))
      }
      if (fail.logout) return respond(401, failure('UNAUTHORIZED', 'Synthetic logout rejection'))
      activeSession = undefined
      return respond(200, success(null), 'school=; Path=/api/v1/auth; HttpOnly; SameSite=Strict; Max-Age=0')
    })

    function gate() {
      const { promise, resolve } = Promise.withResolvers()
      gates.add(resolve)
      return {
        promise,
        release() {
          gates.delete(resolve)
          resolve()
        },
      }
    }

    function nextRead(endpoint, reply, { pause = false, untilCleared = false } = {}) {
      const started = Promise.withResolvers()
      const hold = pause ? gate() : undefined
      const plan = { reply, hold, started, untilCleared, active: new Set() }
      if (!pendingReads.has(endpoint)) pendingReads.set(endpoint, [])
      const queue = pendingReads.get(endpoint)
      queue.push(plan)
      return {
        started: started.promise,
        get settled() { return Promise.all(plan.active) },
        release: hold?.release,
        clear() {
          const index = queue.indexOf(plan)
          if (index !== -1) queue.splice(index, 1)
        },
      }
    }

    try {
      await use({
        calls,
        fail,
        nextRead,
        parent,
        count: (endpoint) => calls.filter((call) => call === endpoint).length,
        pauseLogin: () => { loginGate = gate(); return loginGate.release },
        pauseRefresh: () => { refreshGate = gate(); return refreshGate.release },
      })
    } finally {
      for (const release of gates) release()
      expect(unexpected).toEqual([])
    }
  },
})

export { expect }
