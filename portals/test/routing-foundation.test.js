import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { globSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { prerenderToNodeStream } from 'react-dom/static'
import { Provider } from 'react-redux'
import { MemoryRouter } from 'react-router-dom'
import { transformWithOxc } from 'vite'
import { createPortalStore } from '../src/app/store.js'
import { createAuthService } from '../src/features/auth/authService.js'
import { authChanged } from '../src/features/auth/authSlice.js'
import { navigation } from '../src/shared/config/navigation.js'
import { portalRoles } from '../src/shared/constants/roles.js'
import { readSidebarCollapsed, saveSidebarCollapsed, sidebarChanged, sidebarCollapseChanged } from '../src/shared/state/uiSlice.js'

const src = new URL('../src/', import.meta.url)
const modules = new Map()
// SSR runs the real route tree. Record selected passive effects for a separate,
// controlled simulation of client commits and StrictMode replay.
const effectModule = 'data:text/javascript,' + encodeURIComponent(
  'export const effects = []; export function useEffect(setup) { effects.push(setup) }',
)
const { effects: registeredEffects } = await import(effectModule)
for (const file of globSync('**/*.jsx', { cwd: fileURLToPath(src) })) {
  const url = new URL(file.replaceAll('\\', '/'), src)
  const { code } = await transformWithOxc(readFileSync(url, 'utf8'), fileURLToPath(url))
  const observeEffects = ['providers.jsx', 'ProtectedRoute.jsx'].some((name) => url.pathname.endsWith('/' + name))
  modules.set(url.href, observeEffects
    ? code.replace(/from "react";/, `from "${effectModule}";`)
    : code)
}

registerHooks({
  load(url, context, nextLoad) {
    if (modules.has(url)) return { format: 'module', shortCircuit: true, source: modules.get(url) }
    return nextLoad(url, context)
  },
})

const { PortalRoutes } = await import('../src/app/router.jsx')
const { default: AppProviders } = await import('../src/app/providers.jsx')

async function render(path, status = 'unauthenticated', role, lifecycle) {
  const store = lifecycle?.store ?? createPortalStore()
  if (!lifecycle) {
    const user = role ? { id: 'synthetic-user', name: 'Test Reader', role } : null
    store.dispatch(authChanged({ status, user, error: null, reset: false }))
  }
  const { prelude } = await prerenderToNodeStream(createElement(AppProviders, null,
    createElement(Provider, { store }, createElement(MemoryRouter, { initialEntries: [path] },
      createElement(PortalRoutes, { initializeSession: lifecycle?.initializeSession })))))
  const chunks = []
  for await (const chunk of prelude) chunks.push(chunk)
  const effects = registeredEffects.splice(0)
  lifecycle?.effects.push(...effects)
  return Buffer.concat(chunks).toString('utf8')
}

for (const role of portalRoles) {
  test(`${role} owns its dashboard and navigation link exclusively`, async () => {
    const { label, dashboard } = navigation[role]
    assert.equal(dashboard, `/${role}/dashboard`)
    const allowed = await render(dashboard, 'authenticated', role)
    assert.ok(allowed.includes(`${label} dashboard`))
    assert.match(allowed, /Test Reader/)
    assert.match(allowed, new RegExp(`<a[^>]*aria-current="page"[^>]*href="${dashboard}"`))
    for (const otherRole of portalRoles.filter((value) => value !== role)) {
      const denied = await render(dashboard, 'authenticated', otherRole)
      assert.doesNotMatch(denied, /foundation placeholder|portal-navigation|Test Reader/)
    }
  })
}

test('protected dashboards withhold content during initialization and while signed out', async () => {
  const waiting = await render('/student/dashboard', 'initializing')
  assert.match(waiting, /Checking your session/)
  assert.doesNotMatch(waiting, /Student dashboard|portal-navigation/)
  const signedOut = await render('/student/dashboard')
  assert.doesNotMatch(signedOut, /Student dashboard|portal-navigation/)
})

test('sign-in offers only the action appropriate for the current session state', async () => {
  const signedOut = await render('/login')
  assert.match(signedOut, /autocomplete="username"/i)
  assert.match(signedOut, /autocomplete="current-password"/i)
  assert.match(signedOut, /Show password/)
  assert.doesNotMatch(signedOut, /Use this tab/)
  assert.doesNotMatch(signedOut, /role="alert"/)
  const displaced = await render('/login', 'displaced')
  assert.match(displaced, /Use this tab/)
  assert.doesNotMatch(displaced, /<form/)
  const unavailable = await render('/login', 'unavailable')
  assert.match(unavailable, /Reload portal/)
  assert.doesNotMatch(unavailable, /<form/)
  const recovery = await render('/login', 'recovery-required')
  assert.match(recovery, /separate cookie jar/)
  assert.doesNotMatch(recovery, /<form|Use this tab|Reload portal/)
  const authenticated = await render('/login', 'authenticated', 'parent')
  assert.doesNotMatch(authenticated, /<form/)
})

test('sign-in keeps an expected restoration skip quiet and exposes actionable failures', async () => {
  const store = createPortalStore()
  const lifecycle = { store, effects: [] }
  for (const [code, message, actionable] of [
    ['RESTORE_SUPPRESSED', 'Sign in explicitly to start a new session.', false],
    ['UNAUTHORIZED', 'Sign in again or check your credentials.', true],
    ['UNAUTHORIZED', 'Signed out on this tab. The server did not confirm sign-out.', true],
  ]) {
    store.dispatch(authChanged({
      status: 'unauthenticated', user: null, error: { code, message, actionable }, reset: false,
    }))
    const markup = await render('/login', undefined, undefined, lifecycle)
    assert.match(markup, /<form/)
    assert.equal(markup.includes('role="alert"'), actionable)
    assert.equal(markup.includes(message), actionable)
  }
})

test('the desktop rail keeps a named active link and a focus-visible tooltip when collapsed', async () => {
  const store = createPortalStore()
  store.dispatch(authChanged({
    status: 'authenticated', user: { id: 'u', name: 'Test Reader', role: 'student' }, error: null, reset: false,
  }))
  const lifecycle = { store, effects: [] }
  const expanded = await render('/student/dashboard', undefined, undefined, lifecycle)
  assert.match(expanded, /aria-label="Collapse sidebar"/)
  assert.match(expanded, /md:grid-cols-\[15rem_minmax\(0,1fr\)\]/)

  store.dispatch(sidebarCollapseChanged(true))
  const collapsed = await render('/student/dashboard', undefined, undefined, lifecycle)
  const desktopNavigation = collapsed.match(/<nav id="portal-desktop-navigation"[\s\S]*?<\/nav>/)?.[0]
  assert.ok(desktopNavigation)
  assert.match(collapsed, /aria-label="Expand sidebar"/)
  assert.match(collapsed, /md:grid-cols-\[4rem_minmax\(0,1fr\)\]/)
  assert.match(desktopNavigation, /aria-label="Dashboard"[^>]*aria-current="page"/)
  assert.match(desktopNavigation, /group-focus-visible\/route:visible/)
  assert.match(collapsed, /<dialog id="portal-mobile-navigation"/)
  assert.match(collapsed, /aria-label="Close navigation"/)
})

test('desktop preference persistence is isolated from mobile drawer state and tolerates denied storage', () => {
  const store = createPortalStore()
  const values = new Map()
  const storage = { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value) }
  store.dispatch(sidebarCollapseChanged(true))
  store.dispatch(sidebarChanged(true))
  assert.deepEqual(store.getState().ui, { sidebarOpen: true, sidebarCollapsed: true })
  store.dispatch(sidebarChanged(false))
  assert.deepEqual(store.getState().ui, { sidebarOpen: false, sidebarCollapsed: true })

  saveSidebarCollapsed(true, storage)
  assert.deepEqual([...values], [['schoolhub.portal.sidebar-collapsed', '1']])
  assert.equal(readSidebarCollapsed(storage), true)
  saveSidebarCollapsed(false, storage)
  assert.equal(readSidebarCollapsed(storage), false)
  const deny = () => { throw new Error('Storage disabled') }
  assert.equal(readSidebarCollapsed({ getItem: deny }), false)
  assert.doesNotThrow(() => saveSidebarCollapsed(true, { setItem: deny }))
})

test('root waits for the session and unknown routes reach the not-found page', async () => {
  assert.match(await render('/', 'initializing'), /Checking your session/)
  assert.match(await render('/missing'), /Page not found/)
  assert.match(await render('/teacher/unknown', 'authenticated', 'teacher'), /Page not found/)
  assert.match(await render('/forbidden', 'authenticated', 'parent'), /Access denied/)
})

test('cold public routes do not schedule restoration', async () => {
  const lifecycle = {
    store: createPortalStore(),
    effects: [],
    initializeSession: () => assert.fail('Public routes must not start refresh'),
  }
  for (const path of ['/unknown', '/teacher/unknown', '/forbidden']) {
    assert.match(await render(path, undefined, undefined, lifecycle), /Page not found|Access denied/)
    assert.deepEqual(lifecycle.effects, [])
    assert.equal(lifecycle.store.getState().auth.status, 'initializing')
  }
})

test('session-aware route commits share one restore across public visits and effect replay', async () => {
  const calls = []
  let completeRefresh
  let refreshSignal
  const pendingRefresh = new Promise((resolve) => { completeRefresh = resolve })
  const user = { _id: 'synthetic-user', name: 'Test Reader', role: 'student' }
  const store = createPortalStore()
  const service = createAuthService({
    store,
    getBaseUrl: () => 'http://localhost:5000/api/v1',
    coordinator: {
      onDisplaced() {},
      coordinate: (work) => work(),
      acquire: async () => 'test-epoch',
      assertOwner() {},
      restoreSuppressed: () => false,
      mutate: (_, __, dispatch) => dispatch(),
    },
    adapter: async (config) => {
      const path = new URL(config.url).pathname
      calls.push(path)
      if (path.endsWith('/refresh')) {
        refreshSignal = config.signal
        await pendingRefresh
      }
      const data = path.endsWith('/refresh') ? { user, accessToken: 'mock-bearer' } : user
      return { status: 200, data: { success: true, message: 'OK', data }, config }
    },
  })
  const lifecycle = { store, effects: [], initializeSession: service.initialize }
  const visit = (path) => render(path, undefined, undefined, lifecycle)
  const commit = () => {
    const effects = lifecycle.effects.splice(0)
    for (const effect of effects) assert.equal(effect(), undefined)
    return effects
  }

  await visit('/unknown')
  assert.deepEqual(commit(), [])
  assert.deepEqual(calls, [])
  assert.match(await visit('/student/dashboard'), /Checking your session/)
  const [setup] = commit()
  assert.equal(typeof setup, 'function')
  assert.equal(setup(), undefined)
  await visit('/teacher/unknown')
  assert.deepEqual(commit(), [])
  assert.equal(refreshSignal, undefined)
  assert.match(await visit('/login'), /Checking your session/)
  assert.equal(commit().length, 1)
  assert.match(await visit('/'), /Checking your session/)
  assert.equal(commit().length, 1)
  assert.deepEqual(calls, ['/api/v1/auth/refresh'])

  assert.match(await visit('/unknown'), /Page not found/)
  assert.deepEqual(commit(), [])
  completeRefresh()
  await service.initialize()
  assert.match(await visit('/unknown'), /Page not found/)
  assert.deepEqual(commit(), [])
  assert.equal(store.getState().auth.status, 'authenticated')
  assert.match(await visit('/student/dashboard'), /Student dashboard/)
  assert.deepEqual(commit(), [])
  assert.deepEqual(calls, ['/api/v1/auth/refresh', '/api/v1/auth/me'])
})
