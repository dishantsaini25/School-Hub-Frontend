import { expect } from '@playwright/test'
import { mockFailure, mockPassword, mockSuccess } from '../../../../e2e/fixtures/mock-api.js'
import { apiBase, logIn, portalOrigin } from '../../../../e2e/helpers/portal.js'

const id = (n) => n.toString(16).padStart(24, '0')
const user = (n, role, name) => ({ _id: id(n), role, name })
export const student = user(1, 'student', 'First learner')
export const sibling = user(2, 'student', 'Second learner')
export const parent = user(3, 'parent', 'Example guardian')
export const teacher = user(4, 'teacher', 'Science teacher')
export const otherTeacher = user(5, 'teacher', 'History teacher')
const date = '2026-12-20T10:00:00.000Z'
const api = new URL(apiBase)
const headers = {
  'Access-Control-Allow-Origin': portalOrigin,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Portal',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
}
const forbidden = () => mockFailure(403, 'FORBIDDEN')
const missing = () => mockFailure(404, 'NOT_FOUND')

export function chatWorld() {
  let nextId = 90
  const world = {
    linked: new Set([student._id, sibling._id]), enrollment: new Set([student._id, sibling._id]),
    teachers: new Map([[student._id, teacher], [sibling._id, otherTeacher]]), conversations: [], messages: [], calls: [],
    beforeCreate: null, afterCreate: null, afterSend: null, beforeRead: null,
    conversation(studentId, teacherId, otherId) {
      return { _id: id(++nextId), studentId, teacherId, otherId, createdAt: date, archived: false }
    },
    message(conversationId, senderId, payload) {
      const row = { _id: id(++nextId), conversationId, senderId, ...payload, read: false, archived: false, createdAt: date }
      world.messages.unshift(row)
      return row
    },
  }
  return world
}

async function respondChat(world, actor, { path, method, url, body }) {
  const canChat = (row) => (actor.role === 'teacher' ? row.teacherId === actor._id
    : row.otherId === actor._id && (actor.role === 'student' ? row.studentId === actor._id : world.linked.has(row.studentId))) &&
    world.enrollment.has(row.studentId) && world.teachers.get(row.studentId)?._id === row.teacherId

  if (path === '/parent/children' && actor.role === 'parent') {
    return mockSuccess([student, sibling].filter(({ _id }) => world.linked.has(_id))
      .map(({ _id, name }) => ({ studentId: { _id, name }, relation: 'Guardian', archived: false })))
  }
  const childId = /^\/parent\/children\/([a-f0-9]{24})\/teachers$/.exec(path)?.[1]
  if (path === '/student/teachers' || childId) {
    expect(method).toBe('GET')
    expect(url.search).toBe('')
    if (childId ? actor.role !== 'parent' || !world.linked.has(childId) : actor.role !== 'student') return forbidden()
    const idForDirectory = childId ?? actor._id
    if (!world.enrollment.has(idForDirectory)) return missing()
    const choice = world.teachers.get(idForDirectory)
    return mockSuccess(choice ? [{ _id: id(70), archived: false, sectionId: id(80),
      teacherId: { _id: choice._id, name: choice.name }, subjectId: { _id: id(81), name: 'Synthetic subject' } }] : [])
  }
  if (path === '/chat/conversations') {
    if (method === 'GET') {
      const { searchParams } = url
      expect(searchParams.get('limit')).toBe('25')
      const studentId = searchParams.get('studentId')
      const teacherId = searchParams.get('teacherId')
      if (actor.role === 'parent' && studentId && !world.linked.has(studentId)) return forbidden()
      const offset = Number(searchParams.get('cursor') ?? 0)
      const matches = world.conversations.filter((row) => canChat(row) &&
        (!studentId || studentId === row.studentId) && (!teacherId || teacherId === row.teacherId))
      const hasMore = matches.length > offset + 25
      return { status: 200, body: { ...mockSuccess(matches.slice(offset, offset + 25)).body,
        pagination: { limit: 25, hasMore, nextCursor: hasMore ? String(offset + 25) : null } } }
    }
    expect(url.search).toBe('')
    expect(method).toBe('POST')
    expect(Object.keys(body).sort()).toEqual(['studentId', 'teacherId'])
    if (actor.role === 'teacher') return forbidden()
    const existing = world.conversations.find((row) => row.studentId === body.studentId &&
      row.teacherId === body.teacherId && row.otherId === actor._id)
    const row = existing ?? world.conversation(body.studentId, body.teacherId, actor._id)
    if (!canChat(row)) return forbidden()
    const interruption = await world.beforeCreate?.(row)
    if (interruption) return interruption
    if (!existing) world.conversations.unshift(row)
    return world.afterCreate ? world.afterCreate(row) : { ...mockSuccess(row), status: 201 }
  }
  const match = /^\/chat\/conversations\/([a-f0-9]{24})\/(messages|read)$/.exec(path)
  if (match) {
    const row = world.conversations.find(({ _id }) => _id === match[1])
    if (!row) return missing()
    if (!canChat(row)) return forbidden()
    const rows = world.messages.filter(({ conversationId }) => conversationId === row._id)
    if (method === 'GET' && match[2] === 'messages') {
      const page = Number(url.searchParams.get('page'))
      expect([...url.searchParams.keys()].sort()).toEqual(['limit', 'page'])
      expect(url.searchParams.get('limit')).toBe('25')
      expect(page).toBeGreaterThanOrEqual(1)
      expect(page).toBeLessThanOrEqual(10000)
      return { status: 200, body: { ...mockSuccess(rows.slice((page - 1) * 25, page * 25)).body,
        pagination: { page, limit: 25, total: rows.length, totalPages: Math.ceil(rows.length / 25) } } }
    }
    if (method === 'PATCH' && match[2] === 'read') {
      expect(body).toEqual({})
      const unread = rows.filter((message) => message.senderId !== actor._id && !message.read)
      for (const message of unread) message.read = true
      return mockSuccess({ updated: unread.length })
    }
    expect(method).toBe('POST')
    expect(match[2]).toBe('messages')
    expect(Object.keys(body).sort()).toEqual(['clientMsgId', 'text'])
    expect(body.clientMsgId).toMatch(/^[\da-f-]{36}$/)
    expect(body.text.length).toBeGreaterThanOrEqual(1)
    expect(body.text.length).toBeLessThanOrEqual(2000)
    const existing = rows.find((message) => message.senderId === actor._id && message.clientMsgId === body.clientMsgId)
    if (existing && existing.text !== body.text) return mockFailure(409, 'CONFLICT')
    const sent = existing ?? world.message(row._id, actor._id, body)
    return world.afterSend ? world.afterSend(sent) : { ...mockSuccess(sent), status: 201 }
  }
  if (path === `/${actor.role}/dashboard`) return mockSuccess({ allocations: 0, pendingLeaves: 0, assignments: 0 })
  if (path === '/teacher/classes') return mockSuccess([])
  return missing()
}

export async function openRole(browser, world, actor, { width = 1440, home = 'communication', accounts = {} } = {}) {
  const context = await browser.newContext({ baseURL: portalOrigin, viewport: { width, height: 900 }, serviceWorkers: 'block' })
  try {
    let active = null
    const users = { ...accounts, [`${actor.role}@school.test`]: actor }
    const token = () => `fixture-${active._id}`
    await context.route('**/*', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin === portalOrigin) return route.continue()
      if (url.origin !== api.origin || !url.pathname.startsWith(api.pathname + '/')) return route.abort()
      const method = request.method()
      const path = url.pathname.slice(api.pathname.length)
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers }).catch((error) => {
        if (!request.failure() && !/cancell?ed|already handled/i.test(error.message)) throw error
      })
      const { status, body } = await (async () => {
        if (path === '/auth/login') {
          const { email, password } = request.postDataJSON()
          expect(password).toBe(mockPassword)
          active = users[email]
          expect(active).toBeTruthy()
          return mockSuccess({ user: active, accessToken: token() })
        }
        if (path === '/auth/refresh') return active ? mockSuccess({ user: active, accessToken: token() }) : mockFailure(401, 'UNAUTHORIZED')
        if (path === '/auth/logout') { active = null; return mockSuccess(null) }
        expect(await request.headerValue('authorization')).toBe(`Bearer ${token()}`)
        if (path === '/auth/me') return mockSuccess(active)
        const call = { actor: active.role, method, path, url, body: method === 'GET' ? null : request.postDataJSON() }
        world.calls.push(call)
        const reply = await respondChat(world, active, call)
        return method === 'GET' ? await world.beforeRead?.(call) ?? reply : reply
      })()
      if (request.failure()) return
      if (status === 0) return route.abort('failed')
      await route.fulfill({ status, json: body, headers })
    })
    const page = await context.newPage()
    await page.goto('/login')
    await logIn(page, `${actor.role}@school.test`, mockPassword)
    await expect(page).toHaveURL(new RegExp(`/${actor.role}/dashboard$`))
    if (home !== 'dashboard') await page.goto(`/${actor.role}/${home}`)
    return { page, context }
  } catch (error) {
    await context.close()
    throw error
  }
}
