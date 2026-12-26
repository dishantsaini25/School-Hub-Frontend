export const portalOrigin = 'http://localhost:5173'
export const apiBase = 'http://localhost:5000/api/v1'
export const roles = ['admin', 'student', 'teacher', 'parent']

export function liveAddresses(value) {
  if (typeof value !== 'string' || value.trim() !== value ||
      !/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::[1-9][0-9]{0,4})?\/api\/v1$/.test(value) ||
      !URL.canParse(value)) return null
  const backend = new URL(value)
  // Keep portal and API same-site for the existing Strict cookie, on distinct ports.
  if (backend.port === '5173') return null
  return {
    apiBase: `${backend.origin}/api/v1`,
    backendOrigin: backend.origin,
    portalOrigin: `http://${backend.hostname}:5173`,
  }
}

// Popups and shared workers can initiate requests outside a page's Fetch session.
// Chromium also handles WebSocket upgrades outside Fetch. Its proxy rules use the
// SOCKS entry for sockets and DIRECT for HTTP(S). The SOCKS host fails inside
// Chromium's resolver, without a proxy process, DNS query, or destination socket.
export const liveChromiumArgs = [
  '--enable-automation',
  '--block-new-web-contents',
  '--disable-shared-workers',
  '--proxy-server=http=direct://;https=direct://;socks=socks5://schoolhub-denied.invalid:1080',
  '--proxy-bypass-list=<-loopback>',
  '--host-resolver-rules=MAP schoolhub-denied.invalid ~NOTFOUND',
]
const guardError = 'Native verification network guard failed.'
const lifecycleBudget = 16_384

export async function createLiveNetworkGuard(context, addresses) {
  const portal = new URL(addresses.portalOrigin)
  const backend = new URL(addresses.apiBase)
  const createBlankPage = context.newPage.bind(context)
  let closing
  let failed = false
  let disposed = false
  let openingPage = false
  const pageCleanups = new Set()
  const onPage = () => {
    // Site-created popups are disabled before Chromium starts. Only the
    // guarded automation method below may create tabs in this context.
    if (!openingPage) fail()
    openingPage = false
  }
  const clearPages = () => {
    for (const clean of pageCleanups) clean()
    context.off('page', onPage)
    context.off('close', onContextClose)
  }
  const onContextClose = () => {
    if (!disposed) failed = true
    clearPages()
  }
  const stop = () => {
    closing ??= context.close({ reason: guardError }).catch(async () => {
      failed = true
      await context.browser()?.close({ reason: guardError }).catch(() => {})
    })
    return closing
  }
  const fail = () => {
    if (failed || disposed) return
    failed = true
    clearPages()
    void stop()
  }

  function allowed(value) {
    if (!URL.canParse(value)) return false
    const url = new URL(value)
    return url.protocol === 'http:' && !url.username && !url.password &&
      (url.origin === portal.origin ||
        (url.origin === backend.origin && url.pathname.startsWith(backend.pathname + '/')))
  }

  try {
    if (context.pages().length || context.serviceWorkers().length) throw new Error(guardError)
    context.on('page', onPage)
    context.on('close', onContextClose)
    const browserSession = await context.browser().newBrowserCDPSession()
    try {
      const { arguments: actual } = await browserSession.send('Browser.getBrowserCommandLine')
      for (const option of liveChromiumArgs) {
        const name = option.split('=', 1)[0]
        const matches = actual.filter((argument) => argument === name || argument.startsWith(name + '='))
        if (matches.length !== 1 || matches[0] !== option) throw new Error(guardError)
      }
    } finally {
      await browserSession.detach()
    }
    if (failed) throw new Error(guardError)
  } catch {
    fail()
    await closing
    throw new Error(guardError)
  }

  async function armPage(session) {
    const fetches = new Map()
    const network = new Map()
    const subscriptions = []
    let active = true
    const isActive = () => active && !failed && !disposed
    const listen = (event, handler) => {
      subscriptions.push([event, handler])
      session.on(event, handler)
    }
    const cleanup = () => {
      active = false
      for (const [event, handler] of subscriptions) session.off(event, handler)
      subscriptions.length = 0
      fetches.clear()
      network.clear()
      pageCleanups.delete(cleanup)
    }
    pageCleanups.add(cleanup)
    listen('close', fail)

    function record(map, id) {
      if (!isActive()) return null
      if (!map.has(id)) {
        if (map.size >= lifecycleBudget) {
          fail()
          return null
        }
        map.set(id, {})
      }
      return map.get(id)
    }

    function compact(entry) {
      // A terminal event can arrive before its first Fetch pause. Keep the
      // start available until that pause is claimed and its command settles.
      if (entry?.terminal && entry.owner?.request && !entry.owner.pending) delete entry.start
    }

    function markTerminal(event, terminal) {
      const entry = record(network, event.requestId)
      if (!entry) return
      if (entry.terminal || !entry.started) entry.ambiguous = true
      entry.terminal = terminal
      compact(entry)
    }

    const { frameTree } = await session.send('Page.getFrameTree')
    if (!isActive()) throw new Error(guardError)
    const mainFrameId = frameTree.frame.id
    listen('Network.requestWillBeSent', ({ requestId, frameId, request, redirectResponse }) => {
      const entry = record(network, requestId)
      if (!entry) return
      if (entry.started || entry.terminal || redirectResponse) entry.ambiguous = true
      entry.started = true
      if (!entry.ambiguous) entry.start = { frameId, url: request.url, method: request.method }
    })
    listen('Network.responseReceived', ({ requestId }) => {
      const entry = record(network, requestId)
      if (entry) entry.response = true
    })
    listen('Network.loadingFinished', (event) => markTerminal(event, 'completed'))
    listen('Network.loadingFailed', (event) => markTerminal(event,
      event.canceled === true && event.errorText === 'net::ERR_ABORTED' &&
      !event.blockedReason && !event.corsErrorStatus ? 'cancelled' : 'failed'))

    listen('Fetch.requestPaused', async (event) => {
      const { requestId, networkId, request, frameId, responseStatusCode, responseErrorReason, redirectedRequestId } = event
      const stage = responseStatusCode !== undefined || responseErrorReason !== undefined ? 'response' : 'request'
      const interception = record(fetches, requestId)
      if (!interception) return
      if (interception[stage] || interception.cancelled || (stage === 'response' && !interception.request) ||
          (interception.networkId && networkId && interception.networkId !== networkId)) {
        fail()
        return
      }
      const entry = networkId ? record(network, networkId) : undefined
      if (!isActive()) return
      if (entry?.owner && entry.owner !== interception) {
        fail()
        return
      }
      if (entry) {
        entry.owner = interception
        interception.networkId = networkId
      }
      interception[stage] = true
      interception.pending = (interception.pending ?? 0) + 1
      const redirect = responseStatusCode >= 300 && responseStatusCode < 400 && responseStatusCode !== 304
      const permit = allowed(request.url) && frameId === mainFrameId && !redirect && !responseErrorReason
      const command = !permit ? 'Fetch.failRequest' : stage === 'request' ? 'Fetch.continueRequest' : 'Fetch.continueResponse'
      const method = request.method
      const url = request.url
      try {
        await session.send(command, permit ? { requestId } : { requestId, errorReason: 'BlockedByClient' })
      } catch (error) {
        const start = entry?.start
        const cancelled = isActive() && command === 'Fetch.continueRequest' &&
          (method === 'GET' || method === 'HEAD') && !redirectedRequestId &&
          /(?:^|: )Invalid InterceptionId\.?$/.test(error?.message ?? '') &&
          entry?.owner === interception && entry.terminal === 'cancelled' && !entry.ambiguous &&
          !entry.response && !interception.response && start?.frameId === frameId &&
          start.url === url && start.method === method
        if (cancelled) interception.cancelled = true
        else fail()
      } finally {
        interception.pending -= 1
        compact(entry ?? network.get(interception.networkId))
      }
    })

    await session.send('Network.enable')
    if (!isActive()) throw new Error(guardError)
    await session.send('Fetch.enable', { patterns: [
      { urlPattern: '*', requestStage: 'Request' },
      { urlPattern: '*', requestStage: 'Response' },
    ] })
    if (!isActive()) throw new Error(guardError)
  }

  async function newPage() {
    try {
      if (failed || disposed || openingPage) throw new Error(guardError)
      openingPage = true
      const page = await createBlankPage()
      if (failed || disposed || page.url() !== 'about:blank' || await page.evaluate(() => typeof SharedWorker !== 'undefined')) {
        throw new Error(guardError)
      }
      const session = await context.newCDPSession(page)
      if (failed || disposed) throw new Error(guardError)
      await armPage(session)
      return page
    } catch {
      fail()
      await closing
      throw new Error(guardError)
    }
  }

  // Also guard any tab opened through page.context().newPage(), before the
  // caller receives a Page and can navigate it.
  context.newPage = newPage

  return {
    newPage,
    async close() {
      disposed = true
      clearPages()
      await stop()
      if (failed) throw new Error(guardError)
    },
  }
}

export const roleLabel = (role) => role === 'admin' ? 'Administrator' : role[0].toUpperCase() + role.slice(1)
export const dashboardHeading = (page, role) => page.getByRole('heading', { name: `${roleLabel(role)} dashboard` })
export const signInButton = (page) => page.getByRole('button', { name: 'Sign in', exact: true })

export async function fillLogin(page, email, password) {
  await page.getByLabel('Email address').fill(email)
  await page.locator('#portal-password').fill(password)
}

export async function logIn(page, email, password) {
  await fillLogin(page, email, password)
  await signInButton(page).click()
}
