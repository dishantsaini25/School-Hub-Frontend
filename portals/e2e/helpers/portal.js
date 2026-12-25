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

export async function createLiveNetworkGuard(context, addresses) {
  const portal = new URL(addresses.portalOrigin)
  const backend = new URL(addresses.apiBase)
  const createBlankPage = context.newPage.bind(context)
  let closing
  let failed = false
  let disposed = false
  let openingPage = false
  const stop = () => {
    closing ??= context.close({ reason: guardError }).catch(async () => {
      failed = true
      await context.browser()?.close({ reason: guardError }).catch(() => {})
    })
    return closing
  }
  const fail = () => {
    if (disposed) return
    failed = true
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
    context.on('page', () => {
      // Site-created popups are disabled before Chromium starts. Only the
      // guarded automation method below may create tabs in this context.
      if (!openingPage) fail()
      openingPage = false
    })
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

  async function newPage() {
    try {
      if (failed || disposed || openingPage) throw new Error(guardError)
      openingPage = true
      const page = await createBlankPage()
      if (page.url() !== 'about:blank' || await page.evaluate(() => typeof SharedWorker !== 'undefined')) {
        throw new Error(guardError)
      }
      const session = await context.newCDPSession(page)
      session.on('close', fail)
      const { frameTree } = await session.send('Page.getFrameTree')
      const mainFrameId = frameTree.frame.id
      session.on('Fetch.requestPaused', async (event) => {
        const { requestId, request, frameId, responseStatusCode, responseErrorReason } = event
        const redirect = responseStatusCode >= 300 && responseStatusCode < 400 && responseStatusCode !== 304
        try {
          if (failed || disposed || !allowed(request.url) || frameId !== mainFrameId || redirect || responseErrorReason) {
            await session.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
          } else if (responseStatusCode !== undefined) {
            await session.send('Fetch.continueResponse', { requestId })
          } else {
            await session.send('Fetch.continueRequest', { requestId })
          }
        } catch {
          fail()
        }
      })
      await session.send('Fetch.enable', { patterns: [
        { urlPattern: '*', requestStage: 'Request' },
        { urlPattern: '*', requestStage: 'Response' },
      ] })
      if (failed) throw new Error(guardError)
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
