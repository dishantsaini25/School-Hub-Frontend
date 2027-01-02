import { mockPassword } from '../../../../e2e/fixtures/mock-api.js'
import { signOut, logIn } from '../../../../e2e/helpers/portal.js'
import { workflowFixtures as f, workflowFailure, workflowSuccess } from './response-fixtures.js'
import { test, expect } from './workflow-mock.js'
import { messageRecoveryKey } from '../message-recovery.js'

const id = (n) => n.toString(16).padStart(24, '0')
const createdAt = '2026-12-19T10:00:00.000Z'
const leave = { _id: id(100), studentId: id(101), parentId: id(102), sectionId: id(103), fromDate: '2026-12-19',
  toDate: '2026-12-20', reason: 'Family appointment', status: 'pending', archived: false }
const notice = { _id: id(104), userId: f.teacherId, text: 'School notice', read: false, createdAt, archived: false }
const conversation = { _id: id(105), teacherId: f.teacherId, studentId: leave.studentId, otherId: leave.studentId, createdAt, archived: false }
const other = { ...conversation, _id: id(106), otherId: leave.parentId }
const received = { _id: id(107), conversationId: conversation._id, senderId: conversation.otherId, text: '<script>test-only</script>',
  clientMsgId: 'received', read: false, createdAt, archived: false }
const forbidden = workflowFailure(403, 'FORBIDDEN')
const failed = workflowFailure(500, 'INTERNAL')
const pageOf = (rows, page = 1, total = rows.length) => ({
  status: 200, body: { ...workflowSuccess(rows).body, pagination: { page, limit: 25, total, totalPages: Math.ceil(total / 25) } },
})
const conversationPage = (rows) => ({ status: 200, body: { ...workflowSuccess(rows).body,
  pagination: { limit: 25, hasMore: false, nextCursor: null } } })
const writes = (workflow, key) => workflow.calls.filter((call) => call.key === key && call.method !== 'GET')

// The shared workflow fixture predates cursor paging. Validate the wire request
// here, then pass the original fixture path through its existing response hooks.
test.beforeEach(async ({ page, workflow }) => {
  await page.route((url) => url.pathname.endsWith('/chat/conversations'), async (route) => {
    const request = route.request()
    if (request.method() !== 'GET') return route.fallback()
    const url = new URL(request.url())
    expect([...url.searchParams.entries()]).toEqual([['limit', '25']])
    url.search = ''
    await route.fallback({ url: url.href })
  })
  expect(workflow.replies).toBeDefined()
})

async function open(page, route) {
  await page.goto('/login')
  await logIn(page, 'teacher@school.test', mockPassword)
  await expect(page).toHaveURL(/\/teacher\/dashboard$/)
  await page.goto('/teacher/' + route)
}

async function decision(page, button, note = ' Checked the request. ') {
  await page.getByRole('button', { name: button, exact: true }).click()
  await page.getByLabel('Decision remarks').fill(note)
  await page.getByRole('button', { name: 'Confirm decision' }).click()
}

for (const [button, status] of [['Approve', 'approved'], ['Reject', 'rejected']]) {
  test(`leave ${status} requires valid remarks and confirmation and writes once`, async ({ page, workflow }) => {
    workflow.replies.leaves = workflowSuccess([leave])
    const held = workflow.hold((call) => {
      workflow.replies.leaves = workflowSuccess([])
      return workflowSuccess({ ...leave, ...call.body })
    })
    workflow.replies.leave = held.reply
    await open(page, 'leaves')
    await expect(page.getByText(leave.reason)).toBeVisible()
    await expect(page.getByText(leave.studentId)).toBeVisible()
    await expect(page.getByText(leave.fromDate + ' to ' + leave.toDate)).toBeVisible()
    await page.getByRole('button', { name: button, exact: true }).click()
    const confirmation = page.getByRole('dialog')
    await expect(confirmation.getByText(leave.reason, { exact: true })).toBeVisible()
    await expect(confirmation.getByText(leave.fromDate + ' to ' + leave.toDate, { exact: true })).toBeVisible()
    for (const width of [320, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(page.getByLabel('Decision remarks')).toBeFocused()
      expect(await page.getByRole('dialog').evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth)).toBe(true)
    }
    expect(writes(workflow, 'leave')).toHaveLength(0)
    await page.getByLabel('Decision remarks').fill('   ')
    await page.getByRole('button', { name: 'Confirm decision' }).click()
    await expect(page.getByText('Enter remarks using 1 to 180 characters.')).toBeVisible()
    expect(writes(workflow, 'leave')).toHaveLength(0)
    await page.getByLabel('Decision remarks').fill(' Reviewed. ')
    await page.getByRole('button', { name: 'Confirm decision' }).dblclick()
    await held.started
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled()
    expect(writes(workflow, 'leave').map(({ body }) => body)).toEqual([{ status, note: 'Reviewed.' }])
    held.release()
    await expect(page.getByRole('heading', { name: 'No pending leave requests' })).toBeVisible()
    expect(writes(workflow, 'leave')).toHaveLength(1)
  })
}

test('leave conflict refreshes processed requests and uncertain decisions never replay', async ({ page, workflow }) => {
  workflow.replies.leaves = workflowSuccess([leave])
  workflow.replies.leave = () => 'network-failure'
  await open(page, 'leaves')
  await decision(page, 'Reject')
  await expect(page.getByText(/earlier request outcome is unknown/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reject', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Refresh leave requests' }).click()
  expect(writes(workflow, 'leave')).toHaveLength(1)
  await page.getByRole('button', { name: 'Acknowledge uncertainty and allow a new decision' }).click()
  workflow.replies.leave = () => {
    workflow.replies.leaves = workflowSuccess([])
    return workflowFailure(409, 'CONFLICT')
  }
  await decision(page, 'Approve')
  await expect(page.getByText(/server reported a conflict/)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'No pending leave requests' })).toBeVisible()
  expect(writes(workflow, 'leave')).toHaveLength(2)
})

test('leave decision denial suppresses protected data until fresh teacher authorization', async ({ page, workflow }) => {
  workflow.replies.leaves = failed
  await open(page, 'leaves')
  await expect(page.getByRole('heading', { name: 'Unable to load leave requests' })).toBeVisible()
  workflow.replies.leaves = workflowSuccess([leave])
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText(leave.reason)).toBeVisible()
  const held = workflow.hold(forbidden)
  workflow.replies.leaves = held.reply
  workflow.replies.leave = forbidden
  await decision(page, 'Approve')
  await held.started
  await expect(page.getByText(leave.reason)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)
  held.release()
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  await expect(page.getByText(leave.studentId)).toHaveCount(0)
  workflow.replies.leaves = workflowSuccess([leave])
  await page.getByRole('button', { name: 'Recheck access' }).click()
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeEnabled()
  expect(writes(workflow, 'leave')).toHaveLength(1)
})

test('notifications use server pagination and mark one notification read once', async ({ page, workflow }) => {
  let read = false
  const older = { ...notice, _id: id(109), text: 'Older school notice', read: true }
  workflow.replies.notifications = ({ query }) => query.page === '2' ? pageOf([older], 2, 26) : pageOf([{ ...notice, read }], 1, 26)
  const held = workflow.hold(() => { read = true; return workflowSuccess({ ...notice, read }) })
  workflow.replies.notification = held.reply
  await open(page, 'notifications')
  await expect(page.getByText('Unread', { exact: true })).toBeVisible()
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const mark = page.getByRole('button', { name: 'Mark as read' })
    await mark.focus()
    await expect(mark).toBeFocused()
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
  }
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByText(older.text)).toBeVisible()
  await expect(page.getByText('Read', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Previous page' }).click()
  await page.getByRole('button', { name: 'Mark as read' }).dblclick()
  await held.started
  await expect(page.getByRole('button', { name: 'Mark as read' })).toBeDisabled()
  expect(writes(workflow, 'notification')).toHaveLength(1)
  held.release()
  await expect(page.getByText('Read', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Mark as read' })).toHaveCount(0)
  expect(writes(workflow, 'notification')).toHaveLength(1)
})

test('notifications reject mismatched writes and use authorized read state after uncertainty', async ({ page, workflow }) => {
  workflow.replies.notifications = pageOf([notice])
  workflow.replies.notification = workflowSuccess({ ...notice, _id: id(999), read: true })
  await open(page, 'notifications')
  await page.getByRole('button', { name: 'Mark as read' }).click()
  await expect(page.getByText(/earlier request outcome is unknown/)).toBeVisible()
  await expect(page.getByText('Unread', { exact: true })).toBeVisible()
  expect(writes(workflow, 'notification')).toHaveLength(1)
  workflow.replies.notifications = pageOf([{ ...notice, read: true }])
  await page.getByRole('button', { name: 'Refresh notifications' }).click()
  await expect(page.getByText(/current server state is read/)).toBeVisible()
  await expect(page.getByRole('button', { name: /marking as read/ })).toHaveCount(0)
  expect(writes(workflow, 'notification')).toHaveLength(1)
})

test('notifications hide revoked and previous-recipient data and support an empty inbox', async ({ page, workflow }) => {
  workflow.replies.notifications = pageOf([notice])
  const held = workflow.hold(forbidden)
  workflow.replies.notification = forbidden
  await open(page, 'notifications')
  await expect(page.getByText(notice.text)).toBeVisible()
  workflow.replies.notifications = held.reply
  await page.getByRole('button', { name: 'Mark as read' }).click()
  await held.started
  await expect(page.getByText(notice.text)).toHaveCount(0)
  held.release()
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  await Promise.all([page.waitForURL(/\/login$/), signOut(page)])
  workflow.replies.notifications = ({ actorId }) => actorId === f.otherTeacherId ? pageOf([]) : pageOf([notice])
  await logIn(page, 'teacher2@school.test', mockPassword)
  await expect(page).toHaveURL(/\/teacher\/dashboard$/)
  await page.goto('/teacher/notifications')
  await expect(page.getByRole('heading', { name: 'No notifications on this page' })).toBeVisible()
  await expect(page.getByText(notice.text)).toHaveCount(0)
})

function select(page, row = conversation) {
  return page.getByRole('button', { name: new RegExp(row.otherId + '$') }).click()
}

for (const feature of ['notifications', 'communication']) {
  test(`${feature} offers a return to page one when an authorized later page disappears`, async ({ page, workflow }) => {
    const row = feature === 'notifications' ? notice : received
    workflow.replies.conversations = conversationPage([conversation])
    const listing = ({ query }) => query.page === '2' ? pageOf([], 2, 1) : pageOf([row], 1, 26)
    const resource = feature === 'notifications' ? 'notifications' : 'messages'
    workflow.replies[resource] = listing
    await open(page, feature)
    if (resource === 'messages') await select(page)
    await expect(page.getByText(row.text, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Next page' }).click()
    await expect(page.getByText(row.text, { exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Return to first page' }).click()
    await expect(page.getByText(row.text, { exact: true })).toBeVisible()
    expect(workflow.calls.filter(({ key }) => key === resource).map(({ query }) => query.page)).toEqual(['1', '2', '1'])
    expect(writes(workflow, resource)).toHaveLength(0)
  })

  test(`${feature} respects the page 10000 ceiling, shows server totals and recovers from failed pages`, async ({ page, workflow }) => {
    const row = feature === 'notifications' ? notice : received
    const key = feature === 'notifications' ? 'notifications' : 'messages'
    workflow.replies.conversations = conversationPage([conversation])
    workflow.replies[key] = ({ query }) => {
      const current = Number(query.page)
      if (current === 9999) return failed
      expect(current).toBeLessThanOrEqual(10000)
      const rows = Array.from({ length: 25 }, (_, i) => ({ ...row, _id: id(current * 25 + i) }))
      return pageOf(rows, current, 250001)
    }
    await open(page, feature)
    if (key === 'messages') await select(page)
    const pages = page.getByRole('navigation', { name: key === 'messages' ? 'Message pages' : 'Notification pages' })
    await expect(pages).toContainText('250001 items · Page 1 of 10001')
    await pages.getByRole('button', { name: 'Last available page' }).click()
    await expect(pages).toContainText('250001 items · Page 10000 of 10001')
    await expect(pages.getByRole('button', { name: 'Next page' })).toBeDisabled()
    await pages.getByRole('button', { name: 'Previous page' }).click()
    await expect(page.getByRole('heading', { name: key === 'messages' ? 'Unable to load message history' : 'Unable to load notifications' })).toBeVisible()
    await page.getByRole('button', { name: 'Return to first page' }).click()
    await expect(pages).toContainText('250001 items · Page 1 of 10001')
    expect(workflow.calls.filter((call) => call.key === key).map(({ query }) => query.page)).toEqual(['1', '10000', '9999', '1'])
    expect(writes(workflow, key)).toHaveLength(0)
  })
}

test('messages render safely, validate inputs, paginate and dispatch one send with an opaque ID', async ({ page, workflow }) => {
  workflow.replies.conversations = conversationPage([conversation])
  let sent
  let read = false
  const hold = workflow.hold((call) => {
    sent = { ...received, _id: id(108), senderId: f.teacherId, ...call.body }
    return { ...workflowSuccess(sent), status: 201 }
  })
  workflow.replies.messages = (call) => call.method === 'POST' ? hold.reply(call) :
    call.query.page === '2' ? pageOf([], 2, 26) : pageOf([...(sent ? [sent] : []), { ...received, read }], 1, 26)
  workflow.replies.conversationRead = () => { read = true; return workflowSuccess({ updated: 1 }) }
  await open(page, 'communication')
  await select(page)
  await expect(page.getByText(received.text, { exact: true })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Message history, newest first' }).locator('script')).toHaveCount(0)
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByRole('heading', { name: 'No messages on this page' })).toBeVisible()
  await page.getByRole('button', { name: 'Previous page' }).click()
  await page.getByRole('button', { name: 'Mark incoming messages as read' }).click()
  await expect(page.getByText('Read', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Send message' }).click()
  await page.getByLabel('Message', { exact: true }).fill('   ')
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByRole('alert')).toContainText('1 to 2000 characters')
  expect(writes(workflow, 'messages')).toHaveLength(0)
  await page.getByLabel('Message', { exact: true }).fill('  Teacher reply  ')
  await page.getByRole('button', { name: 'Send message' }).dblclick()
  const call = await hold.started
  expect(call.body.text).toBe('Teacher reply')
  expect(call.body.clientMsgId).toMatch(/^[\da-f-]{36}$/)
  await expect(page.getByRole('button', { name: 'Send message' })).toBeDisabled()
  expect(writes(workflow, 'messages')).toHaveLength(1)
  hold.release()
  await expect(page.getByText('Teacher reply', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('')
  expect(writes(workflow, 'messages')).toHaveLength(1)
})

const sectionFor = (section) => ({ ...section, classId: f.classNames[0], sessionId: f.sessionId })
const enrollment = (section, studentId, name, code, n = 600) => ({
  _id: id(n), sectionId: section._id, sessionId: f.sessionId, rollNo: '1', archived: false,
  studentId: { _id: studentId, name, code },
})

test('leave enrichment deduplicates authorized section rosters and joins by section and student', async ({ page, workflow }) => {
  const sameSection = { ...leave, _id: id(610), sectionId: f.cedar._id }
  const secondStudent = { ...sameSection, _id: id(611), studentId: id(612), reason: 'Unmatched student' }
  const secondSection = { ...sameSection, _id: id(613), sectionId: f.maple._id, reason: 'Second section request' }
  const outside = { ...leave, _id: id(614), studentId: id(615), reason: 'Undiscovered section' }
  workflow.replies.leaves = workflowSuccess([sameSection, secondStudent, secondSection, outside])
  workflow.replies.classTeacherSections = workflowSuccess([sectionFor(f.cedar), sectionFor(f.maple)])
  workflow.replies.roster = ({ query }) => workflowSuccess([query.sectionId === f.cedar._id
    ? enrollment(f.cedar, leave.studentId, 'Cedar Student', 'CED-01')
    : enrollment(f.maple, leave.studentId, 'Maple Student', 'MAP-01')])
  await open(page, 'leaves')
  await expect(page.getByText(/Cedar Student.*CED-01/)).toBeVisible()
  await expect(page.getByText(/Maple Student.*MAP-01/)).toBeVisible()
  await expect(page.getByText(secondStudent.studentId)).toBeVisible()
  await expect(page.getByText(outside.studentId)).toBeVisible()
  expect(workflow.count('classTeacherSections')).toBe(1)
  expect(workflow.calls.filter(({ key }) => key === 'roster').map(({ query }) => query.sectionId).sort())
    .toEqual([f.cedar._id, f.maple._id].sort())
})

test('leave enrichment hides stale names and safely falls back on denied, empty, malformed or wrong-scope rosters', async ({ page, workflow }) => {
  workflow.replies.leaves = workflowSuccess([{ ...leave, sectionId: f.cedar._id }])
  workflow.replies.classTeacherSections = workflowSuccess([sectionFor(f.cedar)])
  workflow.replies.roster = workflowSuccess([enrollment(f.cedar, leave.studentId, 'Previously authorized', 'OLD-01')])
  await open(page, 'leaves')
  await expect(page.getByText(/Previously authorized/)).toBeVisible()
  const reread = page.getByRole('button', { name: 'Refresh leave requests' })
  const denied = workflow.hold(forbidden)
  workflow.replies.roster = denied.reply
  await reread.click()
  const deniedCall = await denied.started
  await expect(page.getByText('Previously authorized', { exact: false })).toHaveCount(0)
  await expect(page.getByText(leave.studentId)).toBeVisible()
  denied.release()
  await deniedCall.settled
  for (const response of [
    workflowSuccess([]), failed, workflowSuccess([{ studentId: null }]),
    workflowSuccess([enrollment(f.maple, leave.studentId, 'Wrong section', 'WRONG')]),
    workflowSuccess([{ ...enrollment(f.cedar, leave.studentId, 'Wrong session', 'WRONG'), sessionId: id(900) }]),
  ]) {
    const held = workflow.hold(response)
    workflow.replies.roster = held.reply
    await reread.click()
    const call = await held.started
    held.release()
    await call.settled
    await expect(page.getByText(leave.studentId)).toBeVisible()
    await expect(page.getByText(/Wrong section|Wrong session|Previously authorized/)).toHaveCount(0)
  }
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeEnabled()
  expect(writes(workflow, 'leave')).toHaveLength(0)
})

test('an obsolete leave roster cannot add identities to a refreshed section', async ({ page, workflow }) => {
  workflow.replies.leaves = workflowSuccess([{ ...leave, sectionId: f.cedar._id }])
  workflow.replies.classTeacherSections = workflowSuccess([sectionFor(f.cedar), sectionFor(f.maple)])
  const held = workflow.hold(workflowSuccess([enrollment(f.cedar, leave.studentId, 'Obsolete roster name', 'OLD')]))
  workflow.replies.roster = ({ query }) => query.sectionId === f.cedar._id ? held.reply() :
    workflowSuccess([enrollment(f.maple, leave.studentId, 'New roster name', 'NEW')])
  await open(page, 'leaves')
  await held.started
  const oldCall = workflow.calls.find(({ key }) => key === 'roster')
  workflow.replies.leaves = workflowSuccess([{ ...leave, sectionId: f.maple._id }])
  await page.getByRole('button', { name: 'Refresh leave requests' }).click()
  await expect(page.getByText(/New roster name/)).toBeVisible()
  held.release()
  await oldCall.settled
  await expect(page.getByText(/Obsolete roster name/)).toHaveCount(0)
  await expect(page.getByText(/New roster name/)).toBeVisible()
})

for (const remount of ['reload', 'route remount']) {
  test(`message recovery survives ${remount} without replay or persisting content`, async ({ page, workflow }) => {
    workflow.replies.conversations = conversationPage([conversation, other])
    let posted
    let matchingPage = false
    const lookalike = 'Private test draft that must stay in memory'
    workflow.replies.messages = (call) => {
      if (call.method === 'POST') {
        posted = { ...received, _id: id(701), senderId: f.teacherId, ...call.body }
        return 'network-failure'
      }
      if (call.path.includes(other._id)) return pageOf([])
      if (!posted) return pageOf([])
      return call.query.page === '2'
        ? pageOf(matchingPage ? [posted] : [], 2, 26)
        : pageOf([{ ...posted, _id: id(702), clientMsgId: 'different-request' }], 1, 26)
    }
    await open(page, 'communication')
    await select(page)
    await page.getByLabel('Message', { exact: true }).fill(lookalike)
    await page.getByRole('button', { name: 'Send message' }).click()
    await expect(page.getByRole('button', { name: 'Retry with the same message ID' })).toBeVisible()
    const key = messageRecoveryKey(f.teacherId, conversation._id)
    const stored = () => page.evaluate((key) => globalThis.sessionStorage.getItem(key), key)
    expect(JSON.parse(await stored())).toEqual({
      version: 1, actorId: f.teacherId, conversationId: conversation._id, clientMsgId: posted.clientMsgId,
    })
    expect(await stored()).not.toContain(lookalike)
    if (remount === 'reload') await page.reload()
    else {
      await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
      await page.getByRole('link', { name: 'Communication', exact: true }).click()
    }
    await select(page)
    await expect(page.getByText(/previous send is unresolved/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Send message' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Retry with the same message ID' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Acknowledge history result' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Next page' }).click()
    await expect(page.getByRole('heading', { name: 'No messages on this page' })).toBeVisible()
    expect(JSON.parse(await stored()).clientMsgId).toBe(posted.clientMsgId)
    await select(page, other)
    await expect(page.getByRole('button', { name: 'Send message' })).toBeEnabled()
    await expect(page.getByText(/previous send is unresolved/)).toHaveCount(0)
    await select(page)
    matchingPage = true
    await page.getByRole('button', { name: 'Next page' }).click()
    await expect(page.getByText(/exact request identifier, sender and conversation/)).toBeVisible()
    await page.getByRole('button', { name: 'Acknowledge history result' }).click()
    await expect(page.getByRole('button', { name: 'Send message' })).toBeEnabled()
    expect(await stored()).toBeNull()
    expect(writes(workflow, 'messages')).toHaveLength(1)
  })
}

test('message recovery fails closed for unverified storage and malformed metadata', async ({ page, workflow }) => {
  workflow.replies.conversations = conversationPage([conversation])
  workflow.replies.messages = pageOf([])
  await open(page, 'communication')
  await select(page)
  const key = messageRecoveryKey(f.teacherId, conversation._id)
  await page.evaluate((key) => {
    const set = globalThis.Storage.prototype.setItem
    globalThis.Storage.prototype.setItem = function (name, value) {
      if (name !== key) return set.call(this, name, value)
    }
  }, key)
  await page.getByLabel('Message', { exact: true }).fill('Blocked message')
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByRole('alert')).toContainText('Sending is paused')
  expect(writes(workflow, 'messages')).toHaveLength(0)
  await page.reload()
  await page.evaluate((key) => globalThis.sessionStorage.setItem(key, '{bad metadata'), key)
  await select(page)
  await expect(page.getByRole('alert')).toContainText('Sending is paused')
  await expect(page.getByRole('button', { name: 'Send message' })).toHaveCount(0)
  expect(writes(workflow, 'messages')).toHaveLength(0)
})

test('failed pre-dispatch verification can clean its own marker without sending', async ({ page, workflow }) => {
  workflow.replies.conversations = conversationPage([conversation])
  workflow.replies.messages = pageOf([])
  await open(page, 'communication')
  await select(page)
  const key = messageRecoveryKey(f.teacherId, conversation._id)
  await page.evaluate((key) => {
    const storage = globalThis.Storage.prototype
    const get = storage.getItem
    storage.getItem = function (name) {
      const value = get.call(this, name)
      if (this === globalThis.sessionStorage && name === key && value !== null) {
        storage.getItem = get
        throw new Error('Controlled verification failure')
      }
      return value
    }
  }, key)
  await page.getByLabel('Message', { exact: true }).fill('Draft with no matching POST')
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByRole('alert')).toContainText('The message was not sent')
  await expect(page.getByRole('button', { name: 'Send message', exact: true })).toHaveCount(0)
  expect(await page.evaluate((key) => globalThis.sessionStorage.getItem(key), key)).not.toBeNull()
  await page.getByRole('button', { name: 'Retry recovery cleanup' }).click()
  expect(await page.evaluate((key) => globalThis.sessionStorage.getItem(key), key)).toBeNull()
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('Draft with no matching POST')
  await expect(page.getByRole('button', { name: 'Send message' })).toBeEnabled()
  expect(writes(workflow, 'messages')).toHaveLength(0)
})

test('a late send completion cannot clear a newer marker after a route remount', async ({ page, workflow }) => {
  workflow.replies.conversations = conversationPage([conversation])
  let rows = []
  const first = workflow.hold((call) => ({ ...workflowSuccess({ ...received, _id: id(703),
    senderId: f.teacherId, ...call.body }), status: 201 }))
  const second = workflow.hold('network-failure')
  workflow.replies.messages = (call) => {
    if (call.method === 'GET') return pageOf(rows)
    if (call.body.text === 'First pending send') {
      rows = [{ ...received, senderId: f.teacherId, ...call.body }]
      return first.reply(call)
    }
    return second.reply(call)
  }
  await open(page, 'communication')
  await select(page)
  await page.getByLabel('Message', { exact: true }).fill('First pending send')
  await page.getByRole('button', { name: 'Send message' }).click()
  const original = await first.started
  const key = messageRecoveryKey(f.teacherId, conversation._id)
  const read = () => page.evaluate((key) => JSON.parse(globalThis.sessionStorage.getItem(key)), key)
  expect((await read()).clientMsgId).toBe(original.body.clientMsgId)
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
  await page.getByRole('link', { name: 'Communication', exact: true }).click()
  await select(page)
  await page.getByRole('button', { name: 'Acknowledge history result' }).click()
  await page.getByLabel('Message', { exact: true }).fill('Second pending send')
  await page.getByRole('button', { name: 'Send message' }).click()
  const latest = await second.started
  const response = page.waitForResponse((response) => response.request().method() === 'POST' &&
    response.request().postDataJSON()?.clientMsgId === original.body.clientMsgId)
  first.release()
  expect(await (await response).finished()).toBeNull()
  await page.evaluate(() => new Promise((resolve) => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve))))
  expect((await read()).clientMsgId).toBe(latest.body.clientMsgId)
  expect(latest.body.clientMsgId).not.toBe(original.body.clientMsgId)
  second.release()
  await expect(page.getByRole('button', { name: 'Retry with the same message ID' })).toBeEnabled()
  expect((await read()).clientMsgId).toBe(latest.body.clientMsgId)
})

test('message recovery is isolated by account and survives membership denial without showing the composer', async ({ page, workflow }) => {
  workflow.replies.conversations = ({ actorId }) => conversationPage([{ ...conversation, teacherId: actorId }])
  let denied = false
  workflow.replies.messages = (call) => call.method === 'POST' ? 'network-failure' : denied ? forbidden : pageOf([])
  await open(page, 'communication')
  await select(page)
  await page.getByLabel('Message', { exact: true }).fill('Original teacher message')
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByRole('button', { name: 'Retry with the same message ID' })).toBeVisible()
  denied = true
  await page.reload()
  await select(page)
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send message' })).toHaveCount(0)
  denied = false
  await page.getByRole('button', { name: 'Recheck access' }).click()
  await expect(page.getByText(/previous send is unresolved/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send message' })).toHaveCount(0)
  await Promise.all([page.waitForURL(/\/login$/), signOut(page)])
  await logIn(page, 'teacher2@school.test', mockPassword)
  await expect(page).toHaveURL(/\/teacher\/dashboard$/)
  await page.goto('/teacher/communication')
  await select(page)
  await expect(page.getByRole('button', { name: 'Send message' })).toBeEnabled()
  await expect(page.getByText(/previous send is unresolved|Original teacher message/)).toHaveCount(0)
  expect(writes(workflow, 'messages')).toHaveLength(1)
})

test('an uncertain message needs an exact ID match or an explicit same-ID retry', async ({ page, workflow }) => {
  workflow.replies.conversations = conversationPage([conversation])
  let posted
  let rows = []
  workflow.replies.messages = (call) => {
    if (call.method === 'GET') return pageOf(rows)
    if (!posted) {
      posted = { ...received, _id: id(108), senderId: f.teacherId, ...call.body }
      rows = [{ ...posted, clientMsgId: 'different-request' }]
      return 'network-failure'
    }
    expect(call.body).toEqual({ text: posted.text, clientMsgId: posted.clientMsgId })
    rows = [posted]
    return { ...workflowSuccess(posted), status: 201 }
  }
  await open(page, 'communication')
  await select(page)
  await page.getByLabel('Message', { exact: true }).fill('A repeated sentence')
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByText(/earlier request outcome is unknown/)).toBeVisible()
  await expect(page.getByText(/exact request identifier/)).toHaveCount(0)
  const retry = page.getByRole('button', { name: 'Retry with the same message ID' })
  await expect(retry).toBeEnabled()
  expect(writes(workflow, 'messages')).toHaveLength(1)
  await retry.click()
  await expect(page.getByText(/server accepted the change/)).toBeVisible()
  expect(writes(workflow, 'messages')).toHaveLength(2)
})

test('switching conversations discards a delayed history response and keeps drafts separate', async ({ page, workflow }) => {
  workflow.replies.conversations = conversationPage([conversation, other])
  const slow = workflow.hold(pageOf([received]))
  const otherText = 'Parent conversation message'
  let delay = true
  workflow.replies.messages = (call) => call.path.includes(other._id)
    ? pageOf([{ ...received, conversationId: other._id, senderId: other.otherId, text: otherText }])
    : delay ? slow.reply(call) : pageOf([received])
  await open(page, 'communication')
  await select(page)
  const obsolete = await slow.started
  await select(page, other)
  await expect(page.getByText(otherText)).toBeVisible()
  await page.getByLabel('Message', { exact: true }).fill('Parent draft')
  delay = false
  slow.release()
  await obsolete.settled
  await expect(page.getByText(received.text, { exact: true })).toHaveCount(0)
  await expect(page.getByText(otherText)).toBeVisible()
  await select(page)
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('')
  await select(page, other)
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('Parent draft')
  expect(writes(workflow, 'messages')).toHaveLength(0)
})

test('authorized history can resolve a lost message response without replay', async ({ page, workflow }) => {
  workflow.replies.conversations = conversationPage([conversation])
  let rows = []
  workflow.replies.messages = (call) => {
    if (call.method === 'GET') return pageOf(rows)
    rows = [{ ...received, _id: id(108), senderId: f.teacherId, ...call.body }]
    return 'network-failure'
  }
  await open(page, 'communication')
  await select(page)
  await page.getByLabel('Message', { exact: true }).fill('Sent with an uncertain response')
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByText(/Authorized history contains a message with this exact request identifier and content/)).toBeVisible()
  await expect(page.getByText(/earlier request outcome is unknown/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Retry with the same message ID' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Acknowledge history result' }).click()
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('')
  expect(writes(workflow, 'messages')).toHaveLength(1)
})

async function controlCleanupStorage(page, key, { removeFails = false, verificationFails = false }) {
  return page.evaluateHandle(({ key, removeFails, verificationFails }) => {
    const storage = globalThis.Storage.prototype
    const get = storage.getItem
    const remove = storage.removeItem
    let failNextRead = false
    storage.removeItem = function (name) {
      if (this === globalThis.sessionStorage && name === key) {
        if (removeFails) throw new Error('Controlled removal failure')
        failNextRead = verificationFails
      }
      return remove.call(this, name)
    }
    storage.getItem = function (name) {
      if (this === globalThis.sessionStorage && name === key && failNextRead) {
        failNextRead = false
        throw new Error('Controlled verification failure')
      }
      return get.call(this, name)
    }
    return {
      read: () => get.call(globalThis.sessionStorage, key),
      restore() { storage.getItem = get; storage.removeItem = remove },
    }
  }, { key, removeFails, verificationFails })
}

test('message cleanup keeps sending paused when deletion succeeds but verification fails', async ({ page, workflow }) => {
  workflow.replies.conversations = conversationPage([conversation])
  let posted
  workflow.replies.messages = (call) => {
    if (call.method === 'GET') return pageOf(posted ? [posted] : [])
    const first = !posted
    posted = { ...received, _id: id(first ? 708 : 709), senderId: f.teacherId, ...call.body }
    return first ? 'network-failure' : workflowSuccess(posted, 201)
  }
  await open(page, 'communication')
  await select(page)
  await page.getByLabel('Message', { exact: true }).fill('First delivered message')
  await page.getByRole('button', { name: 'Send message' }).click()
  const acknowledge = page.getByRole('button', { name: 'Acknowledge history result' })
  await expect(acknowledge).toBeVisible()
  const storage = await controlCleanupStorage(page, messageRecoveryKey(f.teacherId, conversation._id), { verificationFails: true })
  await acknowledge.click()
  expect(await storage.evaluate((control) => control.read())).toBeNull()
  await expect(page.getByRole('button', { name: 'Send message', exact: true })).toHaveCount(0)
  await expect(page.getByRole('alert')).toContainText('Message delivery was verified')
  await page.getByRole('button', { name: 'Retry recovery cleanup' }).click()
  expect(writes(workflow, 'messages')).toHaveLength(1)
  await storage.evaluate((control) => control.restore())
  await page.getByLabel('Message', { exact: true }).fill('Second legitimate message')
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByText('Second legitimate message', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send message' })).toBeEnabled()
  expect(writes(workflow, 'messages').map(({ body }) => body.text)).toEqual(['First delivered message', 'Second legitimate message'])
})

test('an empty recovery slot cannot settle an uncertain send without authorized evidence', async ({ page, workflow }) => {
  workflow.replies.conversations = conversationPage([conversation])
  let rows = []
  workflow.replies.messages = (call) => call.method === 'GET' ? pageOf(rows) : 'network-failure'
  await open(page, 'communication')
  await select(page)
  await page.getByLabel('Message', { exact: true }).fill('Uncertain until exact match')
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByRole('button', { name: 'Retry with the same message ID' })).toBeVisible()
  const [{ body }] = writes(workflow, 'messages')
  const key = messageRecoveryKey(f.teacherId, conversation._id)
  await page.evaluate((key) => globalThis.sessionStorage.removeItem(key), key)
  await page.getByRole('button', { name: 'Recheck message recovery' }).click()
  await expect(page.getByRole('heading', { name: 'No messages on this page' })).toBeVisible()
  await expect(page.getByText(/previous send is unresolved/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send message', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Retry with the same message ID' })).toHaveCount(0)
  rows = [{ ...received, ...body, senderId: f.teacherId }]
  await page.getByRole('button', { name: 'Refresh message history' }).click()
  await page.getByRole('button', { name: 'Acknowledge history result' }).click()
  await expect(page.getByRole('button', { name: 'Send message' })).toBeEnabled()
  expect(writes(workflow, 'messages')).toHaveLength(1)
})

test('message cleanup retries a confirmed POST without history rediscovery or replay', async ({ page, workflow }) => {
  workflow.replies.conversations = conversationPage([conversation, other])
  let denied = false
  workflow.replies.messages = (call) => call.method === 'GET'
    ? denied ? forbidden : pageOf([])
    : workflowSuccess({ ...received, _id: id(710), senderId: f.teacherId, ...call.body }, 201)
  await open(page, 'communication')
  await select(page)
  const storage = await controlCleanupStorage(page, messageRecoveryKey(f.teacherId, conversation._id), { removeFails: true })
  await page.getByLabel('Message', { exact: true }).fill('Confirmed even off this page')
  await page.getByRole('button', { name: 'Send message' }).click()
  const cleanup = page.getByRole('button', { name: 'Retry recovery cleanup' })
  await expect(page.getByRole('alert')).toContainText('Message delivery was verified')
  await cleanup.click()
  await expect(cleanup).toBeVisible()
  expect(await storage.evaluate((control) => JSON.parse(control.read()).clientMsgId)).toBe(writes(workflow, 'messages')[0].body.clientMsgId)
  await expect(page.getByRole('button', { name: 'Send message', exact: true })).toHaveCount(0)
  await select(page, other)
  await expect(page.getByRole('button', { name: 'Send message' })).toBeEnabled()
  await select(page)
  await expect(cleanup).toBeVisible()
  denied = true
  await page.getByRole('button', { name: 'Refresh message history' }).click()
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  await expect(cleanup).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Send message', exact: true })).toHaveCount(0)
  denied = false
  await page.getByRole('button', { name: 'Recheck access' }).click()
  await expect(cleanup).toBeEnabled()
  expect(writes(workflow, 'messages')).toHaveLength(1)
  await storage.evaluate((control) => control.restore())
  await cleanup.click()
  await expect(page.getByRole('button', { name: 'Send message' })).toBeEnabled()
  expect(await storage.evaluate((control) => control.read())).toBeNull()
  expect(writes(workflow, 'messages')).toHaveLength(1)
})

test('a send completing after a conversation switch cannot change the current draft', async ({ page, workflow }) => {
  workflow.replies.conversations = conversationPage([conversation, other])
  const pending = workflow.hold((call) => ({ ...workflowSuccess({
    ...received, _id: id(108), senderId: f.teacherId, ...call.body,
  }), status: 201 }))
  workflow.replies.messages = (call) => call.method === 'POST' ? pending.reply(call) : pageOf([])
  await open(page, 'communication')
  await select(page)
  await page.getByLabel('Message', { exact: true }).fill('Student draft')
  await page.getByRole('button', { name: 'Send message' }).click()
  const request = await pending.started
  await select(page, other)
  await expect(page.getByRole('heading', { name: 'No messages on this page' })).toBeVisible()
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('')
  pending.release()
  await request.settled
  await expect(page.getByRole('button', { name: 'Send message' })).toBeEnabled()
  await page.getByLabel('Message', { exact: true }).fill('Parent draft after switch')
  await expect(page.getByText('Student draft', { exact: true })).toHaveCount(0)
  await expect(page.getByText(/server accepted the change/)).toHaveCount(0)
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('Parent draft after switch')
  expect(writes(workflow, 'messages')).toHaveLength(1)
})

test('a late send denial does not clear the newly selected conversation', async ({ page, workflow }) => {
  workflow.replies.conversations = conversationPage([conversation, other])
  const pending = workflow.hold(forbidden)
  workflow.replies.messages = (call) => call.method === 'POST' ? pending.reply(call) : pageOf([])
  await open(page, 'communication')
  await select(page)
  await page.getByLabel('Message', { exact: true }).fill('Unsettled conversation draft')
  await page.getByRole('button', { name: 'Send message' }).click()
  const request = await pending.started
  await select(page, other)
  await expect(page.getByRole('heading', { name: 'No messages on this page' })).toBeVisible()
  pending.release()
  await request.settled
  await expect(page.getByLabel('Message', { exact: true })).toBeEnabled()
  await expect(page.getByRole('heading', { name: 'Access denied' })).toHaveCount(0)
  expect(writes(workflow, 'messages')).toHaveLength(1)
})

test('direct send denial hides history and composer while membership is revoked or unchecked', async ({ page, workflow }) => {
  workflow.replies.conversations = conversationPage([conversation])
  workflow.replies.messages = pageOf([received])
  await open(page, 'communication')
  await select(page)
  await expect(page.getByText(received.text, { exact: true })).toBeVisible()
  const held = workflow.hold(forbidden)
  workflow.replies.messages = (call) => call.method === 'POST' ? forbidden : held.reply(call)
  await page.getByLabel('Message', { exact: true }).fill('Check membership')
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  await expect(page.getByText(received.text, { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Send message' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Recheck access' }).click()
  await held.started
  await expect(page.getByText(received.text, { exact: true })).toHaveCount(0)
  held.release()
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  workflow.replies.messages = failed
  await page.getByRole('button', { name: 'Recheck access' }).click()
  await expect(page.getByRole('heading', { name: 'Unable to load message history' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send message' })).toHaveCount(0)
  workflow.replies.messages = pageOf([received])
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('')
  await expect(page.getByRole('button', { name: 'Send message' })).toBeEnabled()
  expect(writes(workflow, 'messages')).toHaveLength(1)
})
