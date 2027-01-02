import process from 'node:process'
import { test, expect } from '@playwright/test'
import { chatWorld, openRole, student, sibling, parent, teacher, otherTeacher } from './chat-mock.js'
import { mockFailure, mockPassword } from '../../../../e2e/fixtures/mock-api.js'
import { signOut, logIn } from '../../../../e2e/helpers/portal.js'
import { creationKey } from '../creation-recovery.js'
import { messageRecoveryKey } from '../message-recovery.js'

const writes = (world, suffix) => world.calls.filter(({ method, path }) => method !== 'GET' && path.endsWith(suffix))
const teacherSelect = (page) => page.getByRole('combobox', { name: 'Teacher', exact: true })
const openButton = (page) => page.getByRole('button', { name: 'Open conversation', exact: true })

async function expectTeacherOption(page, name, count = 1) {
  const input = teacherSelect(page)
  await input.click()
  const list = page.getByRole('listbox', { name: 'Teacher', exact: true })
  await expect(list).toBeVisible()
  await expect(list.getByRole('option', { name, exact: true })).toHaveCount(count)
  await input.press('Escape')
}

async function chooseTeacher(page, name) {
  const input = teacherSelect(page)
  await input.fill(name)
  const options = page.getByRole('listbox', { name: 'Teacher', exact: true })
  await expect(options.getByRole('option', { name, exact: true })).toBeVisible()
  await input.press('ArrowDown')
  await input.press('Enter')
  await expect(input).toHaveAccessibleDescription(`Selected: ${name}`)
}

async function send(page, text) {
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text)
  await page.getByRole('button', { name: 'Send message', exact: true }).click()
  await expect(page.getByText(text, { exact: true })).toBeVisible()
}

async function verifyComposerFit(page) {
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const composer = page.getByRole('textbox', { name: 'Message', exact: true })
    await expect(composer).toBeEnabled()
    await composer.focus()
    await expect(composer).toBeFocused()
    await expect.poll(() => page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
  }
}

for (const width of [320, 768, 1440]) {
  test(`conversation search and keyboard navigation at ${width}px`, async ({ browser }, testInfo) => {
    const world = chatWorld()
    const childConversation = world.conversation(student._id, teacher._id, parent._id)
    const siblingConversation = world.conversation(sibling._id, otherTeacher._id, parent._id)
    world.conversations.push(childConversation, siblingConversation)
    const longMessage = 'Long-message-'.repeat(120)
    world.message(childConversation._id, teacher._id, { text: longMessage, clientMsgId: 'long-fixture' })
    const { page, context } = await openRole(browser, world, parent, { width })
    try {
      const nav = page.getByRole('navigation', { name: 'Conversations', exact: true })
      const search = page.getByRole('searchbox', { name: 'Find a conversation' })
      const teacherInput = teacherSelect(page)
      await teacherInput.fill('Synthetic subject')
      await expect(page.getByRole('option', { name: teacher.name, exact: true })).toBeVisible()
      await teacherInput.press('ArrowDown')
      await teacherInput.press('Enter')
      await expect(page.getByText('Subjects: Synthetic subject', { exact: true })).toBeVisible()
      await search.fill(otherTeacher.name)
      await expect(nav.getByRole('button')).toHaveCount(0)
      await expect(page.getByText('No conversations on this page match your search.')).toBeVisible()
      await search.fill('SCIENCE')
      const result = nav.getByRole('button', { name: teacher.name, exact: true })
      await expect(result).toBeVisible()
      await page.screenshot({ path: testInfo.outputPath('conversation-list.png'), fullPage: true })
      await result.press('Enter')
      await expect(page.getByRole('heading', { name: 'Messages', exact: true })).toBeFocused()
      await expect(page.getByText(longMessage, { exact: true })).toBeVisible()
      if (width < 768) await expect(nav).toBeHidden()
      else await expect(result).toHaveAttribute('aria-pressed', 'true')
      const composer = page.getByRole('textbox', { name: 'Message', exact: true })
      await page.getByRole('button', { name: 'Jump to message composer' }).press('Enter')
      await expect(composer).toBeFocused()
      expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
      await page.screenshot({ path: testInfo.outputPath('message-history.png'), fullPage: true })
      await page.getByRole('button', { name: 'Back to conversations' }).press('Enter')
      await expect(page.getByRole('heading', { name: 'Conversations', exact: true })).toBeFocused()
      await expect(search).toHaveValue('SCIENCE')
      expect(world.calls.filter(({ path }) => path.includes(siblingConversation._id))).toHaveLength(0)
      expect(world.calls.filter(({ method }) => method !== 'GET')).toHaveLength(0)
    } finally {
      await context.close()
    }
  })
}

for (const actor of [student, parent]) {
  test(`${actor.role} initiates, messages a teacher, and acknowledges the reply in a separate role context`, async ({ browser }) => {
    const world = chatWorld()
    const sender = await openRole(browser, world, actor, { width: actor.role === 'parent' ? 320 : 768 })
    try {
      const page = sender.page
      await expectTeacherOption(page, teacher.name)
      await chooseTeacher(page, teacher.name)
      await openButton(page).evaluate((button) => { button.click(); button.click() })
      await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible()
      expect(writes(world, '/chat/conversations').map(({ body }) => body)).toEqual([{ studentId: student._id, teacherId: teacher._id }])
      await page.getByRole('textbox', { name: 'Message', exact: true }).fill('  ')
      await page.getByRole('button', { name: 'Send message', exact: true }).click()
      await expect(page.getByRole('alert')).toContainText('1 to 2000 characters')
      expect(writes(world, '/messages')).toHaveLength(0)
      await send(page, 'Synthetic opening message')
      await verifyComposerFit(page)

      const receiver = await openRole(browser, world, teacher)
      try {
        await expect(receiver.page.getByRole('heading', { name: 'Start a conversation' })).toHaveCount(0)
        await receiver.page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: new RegExp(actor._id) }).click()
        await expect(receiver.page.getByText('Synthetic opening message', { exact: true })).toBeVisible()
        await verifyComposerFit(receiver.page)
        await send(receiver.page, 'Synthetic teacher reply')
      } finally {
        await receiver.context.close()
      }
      await page.getByRole('button', { name: 'Refresh message history' }).click()
      await expect(page.getByText('Synthetic teacher reply', { exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'Mark incoming messages as read' }).click()
      await expect(page.getByRole('button', { name: 'Mark incoming messages as read' })).toHaveCount(0)
      expect(writes(world, '/read')).toHaveLength(1)
      expect(writes(world, '/messages')).toHaveLength(2)
      expect(world.messages.find(({ text }) => text === 'Synthetic teacher reply').read).toBe(true)
      expect(world.messages.find(({ text }) => text === 'Synthetic opening message').read).toBe(false)

      // Opening the known tuple again must use the authorized list rather than a new write.
      await page.getByRole('button', { name: 'Back to conversations' }).click()
      await openButton(page).click()
      await expect(page.getByText('Synthetic teacher reply', { exact: true })).toBeVisible()
      expect(writes(world, '/chat/conversations')).toHaveLength(1)
    } finally {
      await sender.context.close()
    }
  })
}

test('a signed-in student cannot load Teacher Communication', async ({ browser }) => {
  const world = chatWorld()
  const { page, context } = await openRole(browser, world, student, { home: 'dashboard' })
  try {
    await page.goto('/teacher/communication')
    await expect(page).toHaveURL(/\/forbidden$/)
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
    expect(world.calls.filter(({ path }) => path.startsWith('/chat/'))).toHaveLength(0)
  } finally {
    await context.close()
  }
})

test('Student discovers after missing enrollment and recovers from a stale teacher choice', async ({ browser }) => {
  const world = chatWorld()
  world.enrollment.clear()
  const { page, context } = await openRole(browser, world, student, { home: 'dashboard' })
  try {
    const link = page.getByRole('navigation', { name: 'Student navigation' }).getByRole('link', { name: 'Communication' })
    await expect(link).toHaveCount(1)
    await link.click()
    await expect(page.getByRole('heading', { name: 'Academic access unavailable' })).toBeVisible()
    await expect(openButton(page)).toBeDisabled()
    world.enrollment.add(student._id)
    await page.getByRole('button', { name: 'Try again' }).click()
    await chooseTeacher(page, teacher.name)
    world.teachers.delete(student._id)
    await openButton(page).click()
    await expect(page.getByRole('heading', { name: 'No teachers available' })).toBeVisible()
    await expect(openButton(page)).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Send message' })).toHaveCount(0)
    expect(world.conversations).toHaveLength(0)
    expect(writes(world, '/chat/conversations')).toHaveLength(1)
    await page.goto('/parent/communication')
    await expect(page).toHaveURL(/\/forbidden$/)
    expect(world.calls.some(({ path }) => path === '/parent/children')).toBe(false)
  } finally {
    await context.close()
  }
})

test('Student verifies the exact creation tuple after a lost reply and reload without replay', async ({ browser }) => {
  const world = chatWorld()
  world.afterCreate = () => ({ status: 0 })
  const { page, context } = await openRole(browser, world, student)
  try {
    await chooseTeacher(page, teacher.name)
    await openButton(page).click()
    await expect(page.getByText(/An authorized conversation is available/)).toBeVisible()
    const key = creationKey(student._id, student._id)
    const marker = await page.evaluate((key) => JSON.parse(globalThis.sessionStorage.getItem(key)), key)
    expect(marker).toEqual({ actorId: student._id, studentId: student._id, teacherId: teacher._id, attemptId: expect.any(String) })
    await page.reload()
    await page.getByRole('button', { name: 'Open available conversation' }).click()
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeEnabled()
    expect(await page.evaluate((key) => globalThis.sessionStorage.getItem(key), key)).toBeNull()
    expect(writes(world, '/chat/conversations')).toHaveLength(1)
  } finally {
    await context.close()
  }
})

test('Parent ignores obsolete child history and hides revoked links before another mutation', async ({ browser }) => {
  const world = chatWorld()
  const first = world.conversation(student._id, teacher._id, parent._id)
  const second = world.conversation(sibling._id, otherTeacher._id, parent._id)
  world.conversations.push(first, second)
  world.message(first._id, teacher._id, { text: 'First child private fixture', clientMsgId: 'fixture-first' })
  world.message(second._id, otherTeacher._id, { text: 'Second child private fixture', clientMsgId: 'fixture-second' })
  const held = Promise.withResolvers()
  const released = Promise.withResolvers()
  const settled = Promise.withResolvers()
  world.beforeRead = async ({ path }) => {
    if (path === `/chat/conversations/${first._id}/messages`) {
      held.resolve()
      await released.promise
      settled.resolve()
    }
  }
  const { page, context } = await openRole(browser, world, parent, { width: 390 })
  try {
    await page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: teacher.name }).click()
    await held.promise
    await page.getByRole('combobox', { name: 'Select child' }).selectOption(sibling._id)
    await page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: otherTeacher.name }).click()
    await expect(page.getByText('Second child private fixture')).toBeVisible()
    released.resolve()
    await settled.promise
    await expect(page.getByText('First child private fixture')).toHaveCount(0)
    await page.setViewportSize({ width: 768, height: 900 })
    await expectTeacherOption(page, teacher.name, 0)
    await expectTeacherOption(page, otherTeacher.name)
    await page.setViewportSize({ width: 390, height: 900 })

    world.linked.delete(sibling._id)
    await page.getByRole('button', { name: 'Refresh message history' }).click()
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
    await expect(page.getByText('Second child private fixture')).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Refresh linked children' }).click()
    await expect(page.getByRole('combobox', { name: 'Select child' })).toHaveValue(student._id)
    await expect(page.getByRole('combobox', { name: 'Select child' }).getByRole('option', { name: /Second learner/ })).toHaveCount(0)
    expect(writes(world, '/chat/conversations')).toHaveLength(0)
    expect(writes(world, '/messages')).toHaveLength(0)
  } finally {
    released.resolve()
    await context.close()
  }
})

test('Parent navigation uses only the selected child after late history and a switch back', async ({ browser }) => {
  const world = chatWorld()
  const first = world.conversation(student._id, teacher._id, parent._id)
  const second = world.conversation(sibling._id, otherTeacher._id, parent._id)
  world.conversations.push(first, second)
  world.message(first._id, teacher._id, { text: 'Private history for child A', clientMsgId: 'a' })
  world.message(second._id, otherTeacher._id, { text: 'Private history for child B', clientMsgId: 'b' })
  const { page, context } = await openRole(browser, world, parent)
  const nav = page.getByRole('navigation', { name: 'Conversations' })
  const child = page.getByRole('combobox', { name: 'Select child' })
  const held = Promise.withResolvers()
  const release = Promise.withResolvers()
  const settled = Promise.withResolvers()
  async function verifyScope(name, hiddenTeacher, text, hiddenText) {
    await expect(nav.getByRole('button')).toHaveText([name])
    await expectTeacherOption(page, name)
    await expectTeacherOption(page, hiddenTeacher, 0)
    await expect(teacherSelect(page)).toHaveValue('')
    await expect(teacherSelect(page)).not.toHaveAccessibleDescription(/^Selected:/)
    await expect(openButton(page)).toBeDisabled()
    await expect(page.getByText(hiddenText, { exact: true })).toHaveCount(0)
    await nav.getByRole('button', { name, exact: true }).click()
    await expect(page.getByText(text, { exact: true })).toBeVisible()
  }
  try {
    await verifyScope(teacher.name, otherTeacher.name, 'Private history for child A', 'Private history for child B')
    await chooseTeacher(page, teacher.name)
    world.beforeRead = async ({ path }) => {
      if (path === `/chat/conversations/${first._id}/messages`) {
        held.resolve()
        await release.promise
        settled.resolve()
      }
    }
    await page.getByRole('button', { name: 'Refresh message history' }).click()
    await held.promise
    await child.selectOption(sibling._id)
    await verifyScope(otherTeacher.name, teacher.name, 'Private history for child B', 'Private history for child A')
    release.resolve()
    await settled.promise
    await expect(nav.getByRole('button')).toHaveText([otherTeacher.name])
    await expect(page.getByText('Private history for child A', { exact: true })).toHaveCount(0)
    world.beforeRead = null
    await child.selectOption(student._id)
    await verifyScope(teacher.name, otherTeacher.name, 'Private history for child A', 'Private history for child B')
    expect(writes(world, '/chat/conversations')).toHaveLength(0)
  } finally {
    release.resolve()
    await context.close()
  }
})

test('Student retries a missing conversation only by explicit action using the original tuple', async ({ browser }) => {
  const world = chatWorld()
  world.beforeCreate = () => ({ status: 0 })
  const { page, context } = await openRole(browser, world, student)
  const key = creationKey(student._id, student._id)
  const retry = page.getByRole('button', { name: 'Retry original conversation' })
  const readMarker = () => page.evaluate((key) => globalThis.sessionStorage.getItem(key), key)
  const pendingOriginal = Promise.withResolvers()
  const releaseOriginal = Promise.withResolvers()
  try {
    await chooseTeacher(page, teacher.name)
    await openButton(page).click()
    await expect(retry).toBeEnabled()
    const original = await readMarker()
    expect(JSON.parse(original)).toMatchObject({ actorId: student._id, studentId: student._id, teacherId: teacher._id })
    expect(world.conversations).toHaveLength(0)
    expect(writes(world, '/chat/conversations')).toHaveLength(1)
    for (const path of ['/student/teachers', '/chat/conversations']) {
      const writeIndex = world.calls.findIndex((call) => call.method === 'POST' && call.path === '/chat/conversations')
      expect(world.calls.slice(writeIndex + 1).some((call) => call.method === 'GET' && call.path === path)).toBe(true)
    }

    world.beforeCreate = async () => {
      pendingOriginal.resolve()
      await releaseOriginal.promise
      return { status: 0 }
    }
    const uncertainty = page.waitForEvent('requestfailed', { predicate: (request) =>
      request.method() === 'POST' && request.url().endsWith('/chat/conversations') })
    await retry.evaluate((button) => { button.click(); button.click() })
    await pendingOriginal.promise
    await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
    await page.getByRole('link', { name: 'Communication', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'No conversations' })).toBeVisible()
    await expect(retry).toHaveCount(0)
    releaseOriginal.resolve()
    await uncertainty
    await page.getByRole('button', { name: 'Check for conversation' }).click()
    await expect(retry).toBeEnabled()
    expect(writes(world, '/chat/conversations')).toHaveLength(2)
    expect(await readMarker()).toBe(original)
    await page.reload()
    await expect(retry).toBeEnabled()
    expect(writes(world, '/chat/conversations')).toHaveLength(2)
    world.beforeCreate = null
    await retry.evaluate((button) => { button.click(); button.click() })
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeEnabled()
    expect(await readMarker()).toBeNull()
    expect(world.conversations).toHaveLength(1)
    expect(writes(world, '/chat/conversations').map(({ body }) => body))
      .toEqual(Array.from({ length: 3 }, () => ({ studentId: student._id, teacherId: teacher._id })))
  } finally {
    releaseOriginal.resolve()
    await context.close()
  }
})

test('Parent retry stays paused after failed reads, revoked eligibility or unavailable marker storage', async ({ browser }) => {
  const world = chatWorld()
  world.beforeCreate = () => ({ status: 0 })
  const { page, context } = await openRole(browser, world, parent)
  const retry = page.getByRole('button', { name: 'Retry original conversation' })
  const recheck = page.getByRole('button', { name: 'Check for conversation' })
  const child = page.getByRole('combobox', { name: 'Select child' })
  const key = creationKey(parent._id, student._id)
  const marker = () => page.evaluate((key) => globalThis.sessionStorage.getItem(key), key)
  try {
    await chooseTeacher(page, teacher.name)
    await openButton(page).click()
    await expect(retry).toBeEnabled()
    const original = await marker()
    const failure = mockFailure(500, 'INTERNAL')
    for (const [path, label] of [['/chat/conversations', 'conversations'], [`/parent/children/${student._id}/teachers`, 'available teachers']]) {
      world.beforeRead = (call) => call.path === path ? failure : undefined
      await recheck.click()
      await expect(page.getByRole('heading', { name: `Unable to load ${label}` })).toBeVisible()
      await expect(retry).toHaveCount(0)
      expect(await marker()).toBe(original)
    }
    world.beforeRead = null
    world.teachers.delete(student._id)
    await recheck.click()
    await expect(page.getByRole('heading', { name: 'No teachers available' })).toBeVisible()
    await expect(retry).toHaveCount(0)
    world.teachers.set(student._id, teacher)
    world.enrollment.delete(student._id)
    await recheck.click()
    await expect(page.getByRole('heading', { name: 'Academic access unavailable' })).toBeVisible()
    await expect(retry).toHaveCount(0)
    world.enrollment.add(student._id)
    world.linked.delete(student._id)
    await recheck.click()
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
    await expect(retry).toHaveCount(0)
    await child.selectOption(sibling._id)
    await expectTeacherOption(page, otherTeacher.name)
    await expect(retry).toHaveCount(0)
    expect(await marker()).toBe(original)
    expect(writes(world, '/chat/conversations')).toHaveLength(1)

    world.linked.add(student._id)
    await child.selectOption(student._id)
    await expect(retry).toBeEnabled()
    const storage = await page.evaluateHandle((key) => {
      const originalRead = globalThis.Storage.prototype.getItem
      globalThis.Storage.prototype.getItem = function (name) {
        if (name === key && this === globalThis.sessionStorage) throw new Error('Synthetic storage denial')
        return originalRead.call(this, name)
      }
      return () => { globalThis.Storage.prototype.getItem = originalRead }
    }, key)
    await retry.click()
    await expect(page.getByRole('alert')).toContainText('recovery storage could not be verified')
    await expect(retry).toHaveCount(0)
    expect(writes(world, '/chat/conversations')).toHaveLength(1)
    await storage.evaluate((restore) => restore())
    await storage.dispose()
    expect(await marker()).toBe(original)
    await page.getByRole('button', { name: 'Recheck conversation recovery' }).click()
    await expect(retry).toBeEnabled()
    world.beforeCreate = null
    await retry.click()
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeEnabled()
    expect(writes(world, '/chat/conversations').map(({ body }) => body))
      .toEqual(Array.from({ length: 2 }, () => ({ studentId: student._id, teacherId: teacher._id })))
    expect(await marker()).toBeNull()
  } finally {
    await context.close()
  }
})

test('Student account switching in the same tab keeps creation recovery with its original actor', async ({ browser }) => {
  const world = chatWorld()
  world.beforeCreate = () => ({ status: 0 })
  const { page, context } = await openRole(browser, world, student, { accounts: { 'sibling@school.test': sibling } })
  const key = creationKey(student._id, student._id)
  const retry = page.getByRole('button', { name: 'Retry original conversation' })
  async function switchAccount(email) {
    await Promise.all([page.waitForURL(/\/login$/), signOut(page)])
    await logIn(page, email, mockPassword)
    await expect(page).toHaveURL(/\/student\/dashboard$/)
    await page.goto('/student/communication')
  }
  try {
    await chooseTeacher(page, teacher.name)
    await openButton(page).click()
    await expect(retry).toBeEnabled()
    const original = await page.evaluate((key) => globalThis.sessionStorage.getItem(key), key)
    await switchAccount('sibling@school.test')
    await expectTeacherOption(page, otherTeacher.name)
    await expect(retry).toHaveCount(0)
    await expect(page.getByText(/earlier request outcome is unknown/)).toHaveCount(0)
    expect(await page.evaluate((key) => globalThis.sessionStorage.getItem(key), key)).toBe(original)
    await switchAccount('student@school.test')
    await expect(retry).toBeEnabled()
    expect(writes(world, '/chat/conversations')).toHaveLength(1)
  } finally {
    await context.close()
  }
})

test('Parent keeps a lost creation tied to its original child after switching', async ({ browser }) => {
  const world = chatWorld()
  const requested = Promise.withResolvers()
  const release = Promise.withResolvers()
  world.afterCreate = async (row) => {
    requested.resolve(row)
    await release.promise
    return { status: 0 }
  }
  const { page, context } = await openRole(browser, world, parent)
  try {
    await chooseTeacher(page, teacher.name)
    await openButton(page).click()
    expect((await requested.promise).studentId).toBe(student._id)
    const child = page.getByRole('combobox', { name: 'Select child' })
    await child.selectOption(sibling._id)
    await expectTeacherOption(page, otherTeacher.name)
    await expect(teacherSelect(page)).toHaveValue('')
    await expect(teacherSelect(page)).not.toHaveAccessibleDescription(/^Selected:/)
    await expect(openButton(page)).toBeDisabled()
    const failed = page.waitForEvent('requestfailed', { predicate: (request) => request.method() === 'POST' && request.url().endsWith('/chat/conversations') })
    release.resolve()
    await failed
    await expect(page.getByRole('button', { name: 'Open available conversation' })).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveCount(0)
    await child.selectOption(student._id)
    await page.getByRole('button', { name: 'Open available conversation' }).click()
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeEnabled()
    expect(writes(world, '/chat/conversations')).toHaveLength(1)
  } finally {
    release.resolve()
    await context.close()
  }
})

test('Parent cannot open a conversation when the previously linked child is revoked', async ({ browser }) => {
  const world = chatWorld()
  const { page, context } = await openRole(browser, world, parent)
  try {
    await chooseTeacher(page, teacher.name)
    world.linked.delete(student._id)
    await openButton(page).click()
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
    await expect(openButton(page)).toBeDisabled()
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveCount(0)
    expect(world.conversations).toHaveLength(0)
    expect(writes(world, '/chat/conversations')).toHaveLength(1)
    await page.getByRole('button', { name: 'Refresh linked children' }).click()
    await expect(page.getByRole('combobox', { name: 'Select child' })).toHaveValue(sibling._id)
    await expectTeacherOption(page, teacher.name, 0)
  } finally {
    await context.close()
  }
})

test('Student opens older authorized messages using the server page totals', async ({ browser }) => {
  const world = chatWorld()
  const conversation = world.conversation(student._id, teacher._id, student._id)
  world.conversations.push(conversation)
  for (let i = 0; i < 26; i += 1) {
    world.message(conversation._id, teacher._id, { text: 'Synthetic history ' + i, clientMsgId: 'fixture-' + i })
  }
  const { page, context } = await openRole(browser, world, student)
  try {
    await page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: teacher.name, exact: true }).click()
    const history = page.getByRole('list', { name: 'Message history, newest first' })
    await expect(history.getByRole('listitem').first()).toContainText('Synthetic history 25')
    await expect(page.getByText('Synthetic history 0', { exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Next page' }).click()
    await expect(history.getByRole('listitem')).toHaveCount(1)
    await expect(history.getByRole('listitem')).toContainText('Synthetic history 0')
    await expect(page.getByRole('button', { name: 'Next page' })).toBeDisabled()
    expect(world.calls.filter(({ path }) => path.endsWith('/messages')).map(({ url }) => url.searchParams.get('page'))).toEqual(['1', '2'])
  } finally {
    await context.close()
  }
})

test('Parent reconciles a lost send with its original opaque ID after reload', async ({ browser }) => {
  const world = chatWorld()
  const row = world.conversation(student._id, teacher._id, parent._id)
  world.conversations.push(row)
  world.afterSend = () => ({ status: 0 })
  const { page, context } = await openRole(browser, world, parent)
  const conversation = page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: teacher.name, exact: true })
  try {
    await conversation.click()
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Recover without storing this message')
    await page.getByRole('button', { name: 'Send message' }).click()
    await expect(page.getByRole('button', { name: 'Acknowledge history result' })).toBeVisible()
    const key = messageRecoveryKey(parent._id, row._id)
    expect(await page.evaluate((key) => JSON.parse(globalThis.sessionStorage.getItem(key)), key)).toEqual({
      version: 1, actorId: parent._id, conversationId: row._id, clientMsgId: writes(world, '/messages')[0].body.clientMsgId,
    })
    await page.reload()
    await conversation.click()
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Acknowledge history result' }).click()
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeEnabled()
    expect(writes(world, '/messages')).toHaveLength(1)
  } finally {
    await context.close()
  }
})

test('Teacher loads a bounded conversation page and deduplicates a shifted boundary', async ({ browser }) => {
  const world = chatWorld()
  const children = Array.from({ length: 27 }, (_, index) => (1000 + index).toString(16).padStart(24, '0'))
  for (const studentId of children) {
    world.enrollment.add(studentId)
    world.teachers.set(studentId, teacher)
    world.conversations.push(world.conversation(studentId, teacher._id, studentId))
  }
  const { context, page } = await openRole(browser, world, teacher)
  try {
    const list = page.getByRole('navigation', { name: 'Conversations', exact: true })
    await expect(list.getByRole('button')).toHaveCount(25)
    const additional = 'e'.repeat(24)
    world.enrollment.add(additional)
    world.teachers.set(additional, teacher)
    world.conversations.unshift(world.conversation(additional, teacher._id, additional))
    await page.getByRole('button', { name: 'Next conversations' }).click()
    await expect(list.getByRole('button')).toHaveCount(2)
    await expect(list.getByText(children[24], { exact: false })).toHaveCount(0)
    await expect(list.getByText(children[26], { exact: false })).toBeVisible()
    const reads = world.calls.filter(({ path, method }) => path === '/chat/conversations' && method === 'GET')
    expect(reads.map(({ url }) => url.searchParams.get('cursor'))).toEqual([null, '25'])
    await page.getByRole('button', { name: 'Previous conversations' }).click()
    await expect(list.getByText(additional, { exact: false })).toBeVisible()
  } finally {
    await context.close()
  }
})

test('realtime identifiers refresh visible history and revoked subscriptions clear it', async ({ browser }) => {
  test.skip(process.env.VITE_REALTIME_ORIGIN !== 'http://127.0.0.1:5391', 'Requires the loopback-only realtime mock origin')
  const world = chatWorld()
  const chat = world.conversation(student._id, teacher._id, parent._id)
  world.conversations.push(chat)
  const original = world.message(chat._id, teacher._id, { text: 'Previously authorized message', clientMsgId: 'previous' })
  const { context, page } = await openRole(browser, world, parent, { home: 'dashboard' })
  const sessions = new Map()
  const subscriptions = []
  let activeSid

  function enqueue(packet, sid = activeSid) {
    const session = sessions.get(sid)
    const next = session.waiting.shift()
    if (next) next(packet)
    else session.packets.push(packet)
  }
  try {
    await context.route('http://127.0.0.1:5391/socket.io/**', async (route) => {
      const http = route.request()
      const url = new URL(http.url())
      const headers = {
        'Access-Control-Allow-Origin': new URL(page.url()).origin,
        'Content-Type': 'text/plain; charset=UTF-8',
      }
      const sid = url.searchParams.get('sid')
      if (!sid) {
        activeSid = 'loopback-' + (sessions.size + 1)
        sessions.set(activeSid, { packets: [], waiting: [] })
        return route.fulfill({ status: 200, headers,
          body: '0' + JSON.stringify({ sid: activeSid, upgrades: [], pingInterval: 25000, pingTimeout: 20000, maxPayload: 8192 }) })
      }
      if (http.method() === 'POST') {
        for (const packet of http.postData().split(String.fromCharCode(30))) {
          if (packet.startsWith('40')) {
            expect(JSON.parse(packet.slice(2))).toEqual({ accessToken: 'fixture-' + parent._id })
            expect(url.search).not.toContain('fixture-')
            enqueue('40' + JSON.stringify({ sid: 'namespace-' + sid }), sid)
          }
          const event = /^42(\d+)(\[.*\])$/.exec(packet)
          if (event) {
            const [name, payload] = JSON.parse(event[2])
            subscriptions.push({ name, payload })
            enqueue('43' + event[1] + '[{"ok":true}]', sid)
          }
        }
        return route.fulfill({ status: 200, headers, body: 'ok' })
      }
      const { packets, waiting } = sessions.get(sid)
      const body = packets.length ? packets.shift() : await new Promise((resolve) => waiting.push(resolve))
      if (body !== null) await route.fulfill({ status: 200, headers, body })
    })

    await page.goto('/parent/communication')
    const nav = page.getByRole('navigation', { name: 'Conversations', exact: true })
    await nav.getByRole('button', { name: teacher.name, exact: true }).click()
    const path = '/chat/conversations/' + chat._id + '/messages'
    await expect.poll(() => subscriptions).toContainEqual({
      name: 'conversation:subscribe', payload: { conversationId: chat._id },
    })
    const composer = page.getByRole('textbox', { name: 'Message', exact: true })
    await expect(composer).toBeEnabled()
    await composer.fill('Draft during realtime reads')
    await composer.evaluate((element) => element.setAttribute('data-mounted', 'original'))
    const checkComposer = async () => {
      await expect(composer).toHaveAttribute('data-mounted', 'original')
      await expect(composer).toBeFocused()
      await expect(composer).toHaveValue('Draft during realtime reads')
      await expect(page.getByText(original.text, { exact: true })).toBeVisible()
    }
    const started = Promise.withResolvers()
    const release = Promise.withResolvers()
    world.beforeRead = async ({ path: resource }) => {
      if (resource === path) {
        started.resolve()
        await release.promise
      }
    }
    const stored = world.message(chat._id, teacher._id, { text: 'Read from REST after hint', clientMsgId: 'realtime-fixture' })
    const hint = '42' + JSON.stringify(['message:committed', { conversationId: chat._id, messageId: stored._id }])
    enqueue(hint)
    enqueue(hint)
    await started.promise
    try { await checkComposer() } finally { release.resolve() }
    await expect(page.getByText(stored.text, { exact: true })).toBeVisible()
    await checkComposer()
    const reconnectRead = Promise.withResolvers()
    const reconnectRelease = Promise.withResolvers()
    const previousSubscriptions = subscriptions.filter(({ name }) => name === 'conversation:subscribe').length
    world.beforeRead = async ({ path: resource }) => {
      if (resource === path) {
        reconnectRead.resolve()
        await reconnectRelease.promise
      }
    }
    enqueue('41')
    await reconnectRead.promise
    try {
      await expect.poll(() => subscriptions.filter(({ name }) => name === 'conversation:subscribe').length)
        .toBeGreaterThan(previousSubscriptions)
      await checkComposer()
    } finally { reconnectRelease.resolve() }
    world.beforeRead = null
    const beforeNotice = world.calls.filter((call) => call.path === path && call.method === 'GET').length
    enqueue('42' + JSON.stringify(['notification:committed', { notificationId: 'a'.repeat(24) }]))
    await expect.poll(() => world.calls.filter((call) => call.path === path && call.method === 'GET').length)
      .toBeGreaterThan(beforeNotice)
    await checkComposer()
    expect(world.calls.some((call) => call.path === path && call.method === 'GET')).toBe(true)
    world.linked.delete(student._id)
    enqueue('42' + JSON.stringify(['conversation:revoked', { conversationId: chat._id }]))
    await expect(page.getByText('This conversation is no longer in your authorized list.')).toBeVisible()
    await expect(page.getByText(stored.text, { exact: true })).toHaveCount(0)
    expect(world.calls.some((call) => call.method !== 'GET')).toBe(false)
  } finally {
    for (const { waiting } of sessions.values()) for (const resolve of waiting.splice(0)) resolve(null)
    await context.close()
  }
})

test('empty authorized pages allow one user-driven continuation at a time', async ({ browser }) => {
  const world = chatWorld()
  const chat = world.conversation(student._id, teacher._id, student._id)
  world.conversations.push(chat)
  world.beforeRead = ({ path, url }) => {
    if (path !== '/chat/conversations' || url.searchParams.has('cursor')) return
    return { status: 200, body: { success: true, data: [], pagination: { limit: 25, hasMore: true, nextCursor: '0' } } }
  }
  const { context, page } = await openRole(browser, world, student)
  try {
    await expect(page.getByRole('heading', { name: 'No authorized conversations on this page' })).toBeVisible()
    const reads = () => world.calls.filter(({ path }) => path === '/chat/conversations')
    expect(reads()).toHaveLength(1)
    await page.getByRole('button', { name: 'Next conversations' }).click()
    const list = page.getByRole('navigation', { name: 'Conversations', exact: true })
    await expect(list.getByRole('button', { name: teacher.name, exact: true })).toBeVisible()
    expect(reads()).toHaveLength(2)
  } finally {
    await context.close()
  }
})

for (const source of ['exact lookup', 'message history']) {
  test('revoked off-page recovery is cleared by ' + source + ' with realtime disabled', async ({ browser }) => {
    const world = chatWorld()
    world.afterCreate = () => ({ status: 0 })
    let denied = false
    const gate = Promise.withResolvers()
    const release = Promise.withResolvers()
    world.beforeRead = async ({ path, url }) => {
      if (path === '/chat/conversations') {
        if (!url.searchParams.has('teacherId')) return {
          status: 200, body: { success: true, data: [], pagination: { limit: 25, hasMore: false, nextCursor: null } },
        }
        if (denied && source === 'exact lookup') {
          await gate.promise
          return mockFailure(403, 'FORBIDDEN')
        }
      }
      if (denied && path.endsWith('/messages')) {
        gate.resolve()
        if (source === 'message history') return mockFailure(403, 'FORBIDDEN')
        await release.promise
      }
    }
    const { context, page } = await openRole(browser, world, parent)
    try {
      await chooseTeacher(page, teacher.name)
      await openButton(page).click()
      const recover = page.getByRole('button', { name: 'Open available conversation' })
      await expect(recover).toBeEnabled()
      const [chat] = world.conversations
      const entry = world.message(chat._id, teacher._id, { text: 'Off-page recovered history', clientMsgId: 'previous' })
      await recover.click()
      await expect(page.getByText(entry.text, { exact: true })).toBeVisible()
      await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Draft on the recovered conversation')
      denied = true
      // The normal recheck of an off-page selection reads both the exact tuple and history.
      await page.getByRole('button', { name: 'Refresh conversations' }).click()
      await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
      release.resolve()
      await expect(page.getByText(entry.text, { exact: true })).toHaveCount(0)
      await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveCount(0)
      expect(writes(world, '/chat/conversations')).toHaveLength(1)
    } finally {
      gate.resolve()
      release.resolve()
      await context.close()
    }
  })
}
