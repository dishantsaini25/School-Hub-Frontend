import { expect, test as base } from '@playwright/test'
import { classesResponses, dashboardResponses, workflowFixtures as teacherFixtures } from '../../src/features/teacher/tests/response-fixtures.js'
import { parentFixtures, studentDashboard } from './dashboard-data.js'
import { apiBase, portalOrigin, roles } from '../helpers/portal.js'

export const mockPassword = 'mock-password-only'
const clearRefreshCookie = 'school=; Path=/api/v1/auth; HttpOnly; SameSite=Strict; Max-Age=0'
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
  ['/auth/password', 'PATCH'],
])

const readRoles = new Map([
  ['/admin/dashboard', 'admin'],
  ['/admin/sessions', 'admin'],
  ['/admin/classes', 'admin'],
  ['/admin/sections', 'admin'],
  ['/admin/subjects', 'admin'],
  ['/student/dashboard', 'student'],
  ['/teacher/dashboard', 'teacher'],
  ['/teacher/classes', 'teacher'],
  ['/public/classes', 'teacher'],
  ['/parent/children', 'parent'],
])
const childDashboard = /^\/parent\/children\/([a-f0-9]{24})\/dashboard$/
const accountEndpoint = /^\/admin\/(users|students|teachers|parents)(?:\/([^/]+)(?:\/(restore|password))?)?$/
const linkEndpoint = /^\/admin\/parent-links(?:\/([a-f0-9]{24}))?$/
const accountRoles = { students: 'student', teachers: 'teacher', parents: 'parent' }
const accountTime = '2026-12-15T10:00:00.000Z'
const accountId = (index) => String(index).padStart(24, '0')

const academicSession = { _id: accountId(201), name: '2026–2027', startDate: '2026-04-01', endDate: '2027-03-31', isCurrent: true, archived: false }
const academicClass = { _id: accountId(202), name: 'Grade 7', archived: false }
const academicRows = new Map([
  ['/admin/sessions', [academicSession]],
  ['/admin/classes', [academicClass]],
  ['/admin/sections', [{
    _id: accountId(203), name: 'Section A', sessionId: academicSession._id,
    classId: academicClass._id, classTeacherId: accountId(3), capacity: 30, archived: false,
  }]],
  ['/admin/subjects', [{ _id: accountId(204), name: 'Mathematics', code: 'MATH7', classId: academicClass._id, archived: false }]],
])

function accountFixtures() {
  const rolesByIndex = ['student', 'parent', 'teacher', 'admin']
  return Array.from({ length: 11 }, (_, index) => {
    const suffix = String(index + 1).padStart(2, '0')
    return {
      _id: accountId(index + 1), name: 'Account ' + suffix,
      role: rolesByIndex[index % rolesByIndex.length], email: 'account' + suffix + '@school.test',
      code: 'CODE-' + suffix, archived: false,
      createdAt: new Date(Date.parse(accountTime) - index * 1000).toISOString(), updatedAt: accountTime,
    }
  })
}

function linkRecord(id, parentId, studentId, relation) {
  return { _id: accountId(id), parentId, studentId, relation, archived: false,
    createdAt: accountTime, updatedAt: accountTime }
}

function linkReply(links, accounts, { method, url, request, id, nextLink }) {
  if (url.search) return mockFailure(400, 'INVALID')
  if (method === 'GET') return mockSuccess(links.filter((link) => !link.archived))
  const body = request.postDataJSON()
  const validText = (value) => typeof value === 'string' && value.trim().length >= 1 && value.trim().length <= 180
  if (method === 'DELETE') {
    if (!validText(body?.reason) || Object.keys(body).length !== 1) return mockFailure(400, 'INVALID')
    const link = links.find((entry) => entry._id === id && !entry.archived)
    if (!link) return mockFailure(404, 'NOT_FOUND')
    return mockSuccess(Object.assign(link, { archived: true, archiveReason: body.reason.trim() }))
  }
  const activeAccount = (id, role) => accounts.some((entry) => entry._id === id && entry.role === role && !entry.archived)
  if (!validText(body?.relation) || Object.keys(body).length !== 3 ||
      !activeAccount(body.parentId, 'parent') || !activeAccount(body.studentId, 'student')) return mockFailure(400, 'INVALID')
  if (links.some((link) => !link.archived && link.parentId === body.parentId && link.studentId === body.studentId)) {
    return mockFailure(409, 'CONFLICT')
  }
  const created = linkRecord(nextLink(), body.parentId, body.studentId, body.relation.trim())
  links.push(created)
  return { status: 201, body: success(created) }
}

function paginatedReply(rows, url, extras = []) {
  const page = Number(url.searchParams.get('page') ?? 1)
  const limit = Number(url.searchParams.get('limit') ?? 25)
  if ([...url.searchParams.keys()].some((key) => !['page', 'limit', ...extras].includes(key)) ||
      !Number.isInteger(page) || page < 1 || page > 10000 ||
      !Number.isInteger(limit) || limit < 1 || limit > 100) return mockFailure(400, 'INVALID')
  const start = (page - 1) * limit
  return {
    status: 200,
    body: { ...success(rows.slice(start, start + limit)),
      pagination: { page, limit, total: rows.length, totalPages: Math.ceil(rows.length / limit) } },
  }
}

const rolesForAccounts = ['admin', 'teacher', 'student', 'parent']
const accountStates = ['active', 'archived', 'all']
const accountOrders = {
  newest: ['createdAt', -1], oldest: ['createdAt', 1], nameAsc: ['name', 1], nameDesc: ['name', -1],
}
const accountEmail = /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/
const accountText = (value) => typeof value === 'string' && value.trim().length >= 1 && value.trim().length <= 180
const validPassword = (value) => typeof value === 'string' && value.length >= 12 &&
  new globalThis.TextEncoder().encode(value).length <= 72
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0

function accountReply(accounts, { method, match, url, request, nextAccountId, actor, links, replacePassword }) {
  const [, scope, id, action] = match
  const restore = action === 'restore'
  const role = accountRoles[scope]
  const params = url.searchParams
  if (id && !/^[a-f0-9]{24}$/.test(id)) return mockFailure(400, 'INVALID')
  if (method === 'GET') {
    const extras = id ? ['status'] : ['status', 'q', 'sort', ...(!role ? ['role'] : [])]
    const keys = [...params.keys()]
    const allowed = id ? extras : [...extras, 'page', 'limit']
    const status = params.get('status') ?? 'active'
    const order = params.get('sort') ?? 'newest'
    const requestedRole = params.get('role')
    const q = params.get('q')?.trim()
    if (keys.some((key) => !allowed.includes(key)) || keys.length !== new Set(keys).size ||
        !accountStates.includes(status) || !Object.hasOwn(accountOrders, order) ||
        (requestedRole !== null && !rolesForAccounts.includes(requestedRole)) ||
        (q !== undefined && !accountText(q))) {
      return mockFailure(400, 'INVALID')
    }
    const effectiveRole = role ?? requestedRole
    const rows = accounts.filter((row) => (!effectiveRole || row.role === effectiveRole) &&
      (status === 'all' || row.archived === (status === 'archived')) &&
      (q === undefined || row.name.toLowerCase().startsWith(q.toLowerCase()) ||
        row.email === q.toLowerCase() || row.code === q))
    if (id) {
      const account = rows.find((row) => row._id === id)
      return account ? mockSuccess(account) : mockFailure(404, 'NOT_FOUND')
    }
    const [key, direction] = accountOrders[order]
    rows.sort((a, b) => direction * (compare(a[key], b[key]) || compare(a._id, b._id)))
    return paginatedReply(rows, url, extras)
  }

  const body = request.postDataJSON() ?? {}
  if (url.search || typeof body !== 'object' || Array.isArray(body)) return mockFailure(400, 'INVALID')
  const account = id && accounts.find((row) => row._id === id && (!role || row.role === role) &&
    (restore || !row.archived))
  if (action === 'password') {
    if (scope !== 'users') return mockFailure(404, 'NOT_FOUND')
    if (Object.keys(body).length !== 2 || !validPassword(body.newPassword) || !accountText(body.reason)) {
      return mockFailure(400, 'INVALID')
    }
    const credential = body.newPassword.trim()
    if (credential && body.reason.trim().includes(credential)) return mockFailure(400, 'INVALID')
    if (!account) return mockFailure(404, 'NOT_FOUND')
    if (!Object.values(accountRoles).includes(account.role)) return mockFailure(403, 'FORBIDDEN')
    replacePassword(account, body.newPassword)
    return mockSuccess(null)
  }
  if (restore || method === 'DELETE') {
    if (Object.keys(body).length !== 1 || !accountText(body.reason)) return mockFailure(400, 'INVALID')
    if (!account || (restore && role)) return mockFailure(404, 'NOT_FOUND')
    if (restore) {
      if (!account.archived) return mockFailure(409, 'CONFLICT')
      account.archived = false
      delete account.archiveReason
    } else {
      const linked = links.some((link) => !link.archived && [link.parentId, link.studentId].includes(id))
      if (actor._id === id || linked || academicRows.get('/admin/sections').some((section) => section.classTeacherId === id)) {
        return mockFailure(409, 'CONFLICT')
      }
      Object.assign(account, { archived: true, archiveReason: body.reason.trim() })
    }
    return mockSuccess(account)
  }

  const creating = method === 'POST'
  const allowed = ['name', 'email', 'code', 'phone']
  if (creating) {
    allowed.push('password')
    if (!role) allowed.push('role')
  }
  if (!Object.keys(body).length || Object.keys(body).some((key) => !allowed.includes(key)) ||
      (creating && (!accountText(body.name) || typeof body.email !== 'string' ||
        !validPassword(body.password) ||
        !rolesForAccounts.includes(role ?? body.role))) ||
      (Object.hasOwn(body, 'name') && !accountText(body.name)) ||
      (Object.hasOwn(body, 'email') && (typeof body.email !== 'string' || body.email.length > 160 || !accountEmail.test(body.email))) ||
      (Object.hasOwn(body, 'code') && !accountText(body.code)) ||
      (Object.hasOwn(body, 'phone') && (typeof body.phone !== 'string' || !/^\d{10}$/.test(body.phone)))) {
    return mockFailure(400, 'INVALID')
  }
  if (id && !account) return mockFailure(404, 'NOT_FOUND')
  const accountRole = account?.role ?? role ?? body.role
  const { name, email, code, phone } = {
    name: body.name?.trim(), email: body.email?.toLowerCase(), code: body.code?.trim(), phone: body.phone,
  }
  if (accounts.some((row) => row !== account && (row.email === email ||
      (code && row.role === accountRole && row.code === code)))) return mockFailure(409, 'CONFLICT')
  const profile = Object.fromEntries(Object.entries({ name, email, code, phone }).filter(([, value]) => value !== undefined))
  if (!creating) return mockSuccess(Object.assign(account, profile))
  const created = { ...profile, _id: nextAccountId(), role: accountRole, archived: false,
    createdAt: accountTime, updatedAt: accountTime }
  accounts.unshift(created)
  return { status: 201, body: success(created) }
}

export const test = base.extend({
  mock: async ({ context }, use) => {
    let activeSession
    let revision = 0
    let loginGate
    let refreshGate
    const passwords = new Map()
    const parent = parentFixtures()
    const accounts = accountFixtures()
    const links = [
      linkRecord(1001, accountId(2), accountId(1), 'Guardian'),
      linkRecord(1002, accountId(2), accountId(5), 'Parent'),
      linkRecord(1003, accountId(6), accountId(1), 'Family contact'),
    ]
    let nextLink = 1004
    let nextAccount = accounts.length + 1
    const accountCalls = []
    const linkCalls = []
    const pendingReads = new Map()
    const gates = new Set()
    const calls = []
    const unexpected = []
    const fail = { login: false, identity: false, logout: false }
    const originHeaders = {
      'Access-Control-Allow-Origin': portalOrigin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Portal',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    }

    function issue(user) {
      const accessToken = `mock-bearer-${++revision}`
      const cookie = `mock-cookie-${revision}`
      activeSession = { user, accessToken, cookie }
      return activeSession
    }

    function replacePassword(account, password) {
      passwords.set(account._id, password)
      if (activeSession?.user._id === account._id) activeSession = undefined
    }

    await context.route('**/*', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin === portalOrigin) return route.continue()
      const endpoint = url.href.startsWith(apiBase + '/') ? url.pathname.slice('/api/v1'.length) : ''
      const childId = childDashboard.exec(endpoint)?.[1]
      const accountMatch = accountEndpoint.exec(endpoint)
      const linkMatch = linkEndpoint.exec(endpoint)
      const readRole = accountMatch || linkMatch ? 'admin' : childId ? 'parent' : readRoles.get(endpoint)
      const expectedMethod = readRole ? 'GET' : authEndpoints.get(endpoint)
      if (!expectedMethod) {
        unexpected.push(url.origin + url.pathname)
        return route.abort('blockedbyclient')
      }
      const method = request.method()
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: originHeaders })
      const allowedMethods = accountMatch
        ? accountMatch[3] === 'password' ? ['PATCH'] : accountMatch[3] ? ['POST']
          : accountMatch[2] ? ['GET', 'PATCH', 'DELETE'] : ['GET', 'POST']
        : linkMatch ? linkMatch[1] ? ['DELETE'] : ['GET', 'POST'] : [expectedMethod]
      if (!allowedMethods.includes(method)) {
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
        const address = typeof email === 'string' ? email.toLowerCase() : ''
        const role = roles.find((candidate) => address === `${candidate}@school.test`)
        const seeded = parent.users[address] ?? (role && { _id: `mock-${role}`, name: `Mock ${role}`, role })
        const account = accounts.find((row) => row.email === address && !row.archived && passwords.has(row._id))
        const user = seeded ?? account
        return user && password === (passwords.get(user._id) ?? mockPassword) ? setSession(user) : unauthorized()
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
      const changingPassword = endpoint === '/auth/password'
      if (readRole || changingPassword) {
        const { user } = activeSession
        if ((readRole && user.role !== readRole) || (childId && !parent.linkedIds(user).includes(childId))) {
          return respond(403, failure('FORBIDDEN', 'Synthetic role or linked-child rejection'))
        }
        const defaults = {
          '/admin/dashboard': () => mockSuccess(adminDashboard),
          '/student/dashboard': () => mockSuccess(studentDashboard),
          '/teacher/dashboard': () => dashboardResponses.nonzero,
          '/teacher/classes': () => classesResponses.assigned,
          '/public/classes': () => mockSuccess(teacherFixtures.classNames),
          '/parent/children': () => mockSuccess(parent.children(user)),
        }
        if (accountMatch) accountCalls.push({ method, path: endpoint })
        if (linkMatch) linkCalls.push({ method, path: endpoint })
        const queue = pendingReads.get(accountMatch || linkMatch ? method + ' ' + endpoint : endpoint)
        const planned = queue?.[0]
        if (planned && !planned.untilCleared) queue.shift()
        const completed = planned && Promise.withResolvers()
        if (completed) planned.active.add(completed.promise)
        const defaultReply = () => {
          if (changingPassword) {
            const body = request.postDataJSON() ?? {}
            if (url.search || Object.keys(body).length !== 2 || !validPassword(body.currentPassword) ||
                !validPassword(body.newPassword)) return mockFailure(400, 'INVALID')
            if (body.currentPassword !== (passwords.get(user._id) ?? mockPassword)) {
              return { status: 400, body: failure('INVALID', 'Current password incorrect') }
            }
            replacePassword(user, body.newPassword)
            return { ...mockSuccess(null), cookie: clearRefreshCookie }
          }
          if (accountMatch) return accountReply(accounts, { method, match: accountMatch, url, request, actor: user, links,
            nextAccountId: () => accountId(nextAccount++), replacePassword })
          if (linkMatch) return linkReply(links, accounts, { method, url, request, id: linkMatch[1],
            nextLink: () => nextLink++ })
          if (academicRows.has(endpoint)) return paginatedReply(academicRows.get(endpoint), url)
          if (!childId) return defaults[endpoint]()
          return parent.missingEnrollment.has(childId)
            ? mockFailure(404, 'NOT_FOUND') : mockSuccess(parent.dashboard(childId))
        }
        const reply = !planned?.reply || planned.reply.commit ? defaultReply() : planned.reply
        planned?.started.resolve()
        try {
          if (planned?.hold) await planned.hold.promise
          if (!request.failure()) {
            if (planned?.reply?.disconnect) await route.abort('failed')
            else await respond(reply.status, reply.body, reply.cookie)
          }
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
      return respond(200, success(null), clearRefreshCookie)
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
        nextAccount: (method, path, reply, options) => nextRead(method + ' ' + path, reply, options),
        nextLink: (method, path, reply, options) => nextRead(method + ' ' + path, reply, options),
        linkCalls,
        addLinkOptions: (extra) => accounts.push(...extra),
        accountCalls,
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
