import { expect, test as base } from '@playwright/test'
import { apiBase, portalOrigin, roles } from '../helpers/portal.js'

export const mockPassword = 'mock-password-only'
const success = (data) => ({ success: true, message: 'OK', data })
const failure = (code, message) => ({ success: false, code, message, fieldErrors: {} })

export const test = base.extend({
  mock: async ({ context }, use) => {
    let activeSession
    let revision = 0
    let loginGate
    let refreshGate
    const calls = []
    const unexpected = []
    const fail = { login: false, identity: false, logout: false }
    const originHeaders = {
      'Access-Control-Allow-Origin': portalOrigin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Portal',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    }

    function issue(role) {
      const user = { _id: `mock-${role}`, name: `Mock ${role}`, role }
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
      if (!['/auth/login', '/auth/refresh', '/auth/me', '/auth/logout'].includes(endpoint)) {
        unexpected.push(url.origin + url.pathname)
        return route.abort('blockedbyclient')
      }
      const method = request.method()
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: originHeaders })
      if (method !== (endpoint === '/auth/me' ? 'GET' : 'POST')) {
        unexpected.push(`${method} ${endpoint}`)
        return route.abort('blockedbyclient')
      }

      calls.push(endpoint)
      const respond = (status, json, cookie) => route.fulfill({
        status, json, headers: cookie ? { ...originHeaders, 'Set-Cookie': cookie } : originHeaders,
      })
      const unauthorized = () => respond(401, failure('UNAUTHORIZED', 'Synthetic authentication rejection'))
      const setSession = (role) => {
        const { user, accessToken, cookie } = issue(role)
        return respond(200, success({ user, accessToken }), `school=${cookie}; Path=/api/v1/auth; HttpOnly; SameSite=Strict; Max-Age=604800`)
      }

      if (endpoint === '/auth/login') {
        if (loginGate) await loginGate.promise
        if (fail.login) return route.abort('failed')
        const { email, password } = request.postDataJSON()
        const role = roles.find((candidate) => email === `${candidate}@school.test`)
        return role && password === mockPassword ? setSession(role) : unauthorized()
      }
      if (endpoint === '/auth/refresh') {
        if (refreshGate) await refreshGate.promise
        const cookie = await request.headerValue('cookie')
        if (await request.headerValue('x-portal') !== '1') return respond(403, failure('FORBIDDEN', 'Portal header required'))
        if (!activeSession || !cookie?.split('; ').includes(`school=${activeSession.cookie}`)) return unauthorized()
        return setSession(activeSession.user.role)
      }

      const bearer = await request.headerValue('authorization')
      if (!activeSession || bearer !== `Bearer ${activeSession.accessToken}`) return unauthorized()
      if (endpoint === '/auth/me') {
        if (fail.identity) return route.abort('failed')
        return respond(200, success(activeSession.user))
      }
      if (fail.logout) return respond(401, failure('UNAUTHORIZED', 'Synthetic logout rejection'))
      activeSession = undefined
      return respond(200, success(null), 'school=; Path=/api/v1/auth; HttpOnly; SameSite=Strict; Max-Age=0')
    })

    function gate() {
      let release
      const promise = new Promise((resolve) => { release = resolve })
      return { promise, release }
    }

    try {
      await use({
        calls,
        fail,
        count: (endpoint) => calls.filter((call) => call === endpoint).length,
        pauseLogin: () => { loginGate = gate(); return loginGate.release },
        pauseRefresh: () => { refreshGate = gate(); return refreshGate.release },
      })
    } finally {
      loginGate?.release()
      refreshGate?.release()
      expect(unexpected).toEqual([])
    }
  },
})

export { expect }
