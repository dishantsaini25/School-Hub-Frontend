import assert from 'node:assert/strict'
import console from 'node:console'
import { EventEmitter } from 'node:events'
import process from 'node:process'
import { Readable } from 'node:stream'
import test from 'node:test'
import { apiBase, liveAddresses, roles } from '../e2e/helpers/portal.js'
import { directRequest, launchSmoke, runLive, verifyTarget } from '../e2e/live/run.js'
import LiveReporter, { readSummary } from '../e2e/live/reporter.js'

const secret = 'fake-password-do-not-report'
const sourceEnv = { PATH: 'synthetic-path', NODE_OPTIONS: 'synthetic-override', DATABASE_URL: secret, CI: 'true' }
const counts = { total: 6, passed: 6, failed: 0, timedOut: 0, skipped: 0, interrupted: 0 }
const summary = { state: 'passed', infrastructure: false, ...counts }
const summaryLine = (value) => `SCHOOLHUB_LIVE_SUMMARY ${JSON.stringify(value)}\n`

function reply(url, { status = 200, body, location = url, headers = {} } = {}) {
  const { searchParams } = new URL(url)
  const response = new globalThis.Response(body ?? JSON.stringify({
    verified: true, target: searchParams.get('target'), nonce: searchParams.get('nonce'),
  }), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } })
  Object.defineProperty(response, 'url', { value: location })
  return response
}

function scenario({ slot = 'S1', confirmation = `schoolhub_dev_${slot.toLowerCase()}`, backend = apiBase,
  respond = reply, cancelAt, spawnResult = { status: 0, pid: 123, stdout: summaryLine(summary) },
  spawnError = false,
} = {}) {
  const events = []
  const reports = []
  const urls = []
  let stdinClosed = false
  let childEnv
  const launch = (input) => launchSmoke(input, (command, args, options) => {
    events.push('launch')
    assert.equal(command, process.execPath)
    assert.deepEqual(args, ['node_modules/@playwright/test/cli.js', 'test', '--project=live'])
    assert.ok(!args.includes(secret))
    assert.deepEqual(options.stdio, ['ignore', 'pipe', 'ignore'])
    childEnv = options.env
    assert.equal(childEnv.SCHOOLHUB_LIVE_VERIFIED_API_BASE, liveAddresses(backend).apiBase)
    assert.equal(childEnv.SCHOOLHUB_PLAYWRIGHT_LIVE, '1')
    assert.equal(childEnv.PLAYWRIGHT_BROWSERS_PATH, '0')
    assert.equal(childEnv.PATH, sourceEnv.PATH)
    for (const key of ['DATABASE_URL', 'NODE_OPTIONS', 'CI']) assert.equal(childEnv[key], undefined)
    for (const role of roles) assert.equal(childEnv[`SCHOOLHUB_LIVE_${role.toUpperCase()}_PASSWORD`], secret)
    if (spawnError) throw new Error(secret)
    return spawnResult
  })
  const result = runLive({
    backend, sourceEnv, launch,
    report(report) { reports.push(report) },
    closeInput() { events.push('close'); stdinClosed = true },
    async ask(label) {
      const step = label.startsWith('Select') ? 'slot' : label.startsWith('Type') ? 'confirmation' : 'password'
      events.push(step)
      if (step === cancelAt) throw new globalThis.DOMException(secret, 'AbortError')
      return step === 'slot' ? slot : step === 'confirmation' ? confirmation : secret
    },
    async request(url, options) {
      assert.equal(options.redirect, 'manual')
      assert.equal(options.cache, 'no-store')
      assert.ok(options.signal instanceof AbortSignal)
      events.push('verify')
      urls.push(url)
      return respond(url, {}, urls.length)
    },
  })
  return {
    events, reports, urls, result,
    get stdinClosed() { return stdinClosed },
    get childEnv() { return childEnv },
  }
}

test('all slots require exact confirmation and fresh target verification before credentials and launch', async () => {
  for (const number of [1, 2, 3, 4]) {
    const slot = `S${number}`
    const backend = 'http://127.0.0.1:5012/api/v1'
    const run = scenario({ slot, backend })
    assert.equal(await run.result, 0)
    assert.deepEqual(run.events, ['slot', 'confirmation', 'verify', ...roles.map(() => 'password'), 'close', 'verify', 'launch'])
    assert.equal(run.urls.length, 2)
    for (const url of run.urls.map((value) => new URL(value))) {
      assert.equal(url.origin, 'http://127.0.0.1:5012')
      assert.equal(url.pathname, '/_schoolhub/live-target')
      assert.equal(url.searchParams.get('target'), `schoolhub_dev_s${number}`)
      assert.match(url.searchParams.get('nonce'), /^[a-f0-9]{32}$/)
    }
    assert.notEqual(run.urls[0], run.urls[1])
    assert.deepEqual(run.reports.at(-1), {
      slot, target: `schoolhub_dev_s${number}`, outcome: 'success', stage: 'smoke', category: null,
      launched: true, verification: 'verified', summary, runnerCleanup: 'complete',
    })
    assert.equal(run.stdinClosed, true)
    for (const key of Object.keys(run.childEnv)) assert.ok(!key.endsWith('_PASSWORD'))
    assert.ok(!JSON.stringify(run.reports).includes(secret))
  }
})

test('invalid selection, wrong confirmation and cancellation stop before credentials or execution', async () => {
  for (const [options, outcome, category] of [
    [{ slot: 'S5' }, 'preflight_rejection', 'invalid_student_slot'],
    [{ slot: 's1' }, 'preflight_rejection', 'invalid_student_slot'],
    [{ confirmation: 'schoolhub_dev_s1 ' }, 'preflight_rejection', 'confirmation_mismatch'],
    [{ confirmation: 'schoolhub_dev_s2' }, 'preflight_rejection', 'confirmation_mismatch'],
    [{ cancelAt: 'slot' }, 'cancelled', 'user_cancelled'],
    [{ cancelAt: 'confirmation' }, 'cancelled', 'user_cancelled'],
  ]) {
    const run = scenario(options)
    assert.equal(await run.result, 1)
    assert.ok(!run.events.some((event) => ['verify', 'password', 'launch'].includes(event)))
    assert.equal(run.stdinClosed, true)
    assert.equal(run.reports.at(-1).outcome, outcome)
    assert.equal(run.reports.at(-1).category, category)
    assert.ok(!JSON.stringify(run.reports).includes(secret))
  }
})

test('only canonical local HTTP API bases are eligible, with a same-site portal on its existing port', async () => {
  for (const value of [apiBase, 'http://[::1]:5010/api/v1', 'http://127.0.0.1/api/v1']) {
    const addresses = liveAddresses(value)
    assert.equal(addresses.apiBase, value)
    assert.equal(new URL(addresses.portalOrigin).hostname, new URL(value).hostname)
    assert.equal(new URL(addresses.portalOrigin).port, '5173')
  }
  for (const backend of [
    'http://192.0.2.1:5000/api/v1', 'http://localhost.evil.test:5000/api/v1',
    'https://localhost:5000/api/v1', 'file:///api/v1', 'http://user:fake@localhost:5000/api/v1',
    'http://localhost:65536/api/v1', 'http://localhost:5000/path/api/v1', 'http://localhost:5000/api/v1/',
    'http://localhost:5000/api/v1?x=1', 'http://localhost:5000/api/v1#x', 'http://127.1:5000/api/v1',
    'http://localhost:5000/api/v1\n', 'http://localhost:5173/api/v1', '', '//localhost:5000/api/v1',
  ]) {
    const run = scenario({ backend })
    assert.equal(await run.result, 1)
    assert.deepEqual(run.events, ['slot', 'confirmation', 'close'])
    assert.equal(run.reports.at(-1).category, 'invalid_backend_address')
  }
})

test('verification rejects redirects, unexpected responses, stale proofs and reported connection failures', async () => {
  for (const [respond, category] of [
    [(url) => reply(url, { status: 307 }), 'redirect_rejected'],
    [(url) => reply(url, { location: 'http://localhost:5001/' }), 'unexpected_response_origin'],
    [(url) => reply(url, { body: secret }), 'invalid_verification_response'],
    [(url) => reply(url, { body: 'x'.repeat(513) }), 'invalid_verification_response'],
    [(url) => reply(url, { headers: { 'cache-control': 'max-age=3600' } }), 'invalid_verification_response'],
    [(url) => reply(url, { body: '{"verified":true,"target":"schoolhub_dev_s1","nonce":"old"}' }), 'invalid_verification_response'],
    [(url) => reply(url, { status: 404, body: '{"error":"verification_disabled"}' }), 'verification_disabled'],
    [(url) => reply(url, { status: 503, body: '{"error":"connection_unavailable"}' }), 'connection_unavailable'],
    [(url) => reply(url, { status: 409, body: '{"error":"target_mismatch"}' }), 'target_mismatch'],
    [(url) => reply(url, { status: 409, body: '{"error":"unsupported_connection"}' }), 'unsupported_connection'],
    [(url) => reply(url, { status: 409, body: JSON.stringify({ error: secret }) }), 'invalid_verification_response'],
    [() => { throw new Error(secret) }, 'backend_unavailable'],
    [() => { throw new globalThis.DOMException(secret, 'TimeoutError') }, 'verification_timeout'],
  ]) {
    const run = scenario({ respond })
    assert.equal(await run.result, 1)
    assert.deepEqual(run.events, ['slot', 'confirmation', 'verify', 'close'])
    assert.equal(run.reports.at(-1).category, category)
    assert.equal(run.reports.at(-1).verification, 'not_verified')
    assert.ok(!JSON.stringify(run.reports).includes(secret))
  }
})

test('failed readiness or credential cancellation keeps the suite from launching', async () => {
  const run = scenario({
    respond: (url, _, call) => call === 1
      ? reply(url) : reply(url, { status: 409, body: '{"error":"target_mismatch"}' }),
  })
  assert.equal(await run.result, 1)
  assert.equal(run.events.filter((event) => event === 'password').length, roles.length)
  assert.equal(run.events.at(-1), 'verify')
  assert.equal(run.reports.at(-1).verification, 'readiness_failed')
  assert.equal(run.reports.at(-1).launched, false)
  assert.equal(run.reports.at(-1).runnerCleanup, 'complete')
  assert.ok(!JSON.stringify(run.reports).includes(secret))
  const cancelled = scenario({ cancelAt: 'password' })
  assert.equal(await cancelled.result, 1)
  assert.equal(cancelled.reports.at(-1).outcome, 'cancelled')
  assert.equal(cancelled.reports.at(-1).launched, false)
  assert.equal(cancelled.stdinClosed, true)
})

test('subprocess and Playwright failures remain sanitized and clear child credentials', async () => {
  const failed = { ...summary, state: 'failed', passed: 0, failed: 1 }
  for (const [options, outcome, launched] of [
    [{ spawnResult: { error: new Error(secret) } }, 'infrastructure_failure', false],
    [{ spawnError: true }, 'infrastructure_failure', false],
    [{ spawnResult: { status: null, signal: 'SIGTERM', pid: 123, stdout: secret } }, 'infrastructure_failure', true],
    [{ spawnResult: { status: 1, pid: 123, stdout: secret } }, 'infrastructure_failure', true],
    [{ spawnResult: { status: 1, pid: 123, stdout: secret + '\n' + summaryLine(failed) } }, 'test_failure', true],
  ]) {
    const run = scenario(options)
    assert.equal(await run.result, 1)
    assert.equal(run.reports.at(-1).outcome, outcome)
    assert.equal(run.reports.at(-1).launched, launched)
    assert.equal(run.reports.at(-1).runnerCleanup, 'complete')
    assert.ok(!JSON.stringify(run.reports).includes(secret))
    assert.ok(Object.keys(run.childEnv).every((key) => !key.endsWith('_PASSWORD')))
  }
})

test('reporter emits counts without test names, errors or stdout and discards extra fields', (t) => {
  const reporter = new LiveReporter()
  const log = t.mock.method(console, 'log', () => {})
  reporter.onBegin({}, { allTests: () => [{ title: secret }] })
  reporter.onStdOut(secret)
  reporter.onStdErr(secret)
  reporter.onTestEnd({ title: secret }, { status: 'failed', errors: [new Error(secret)] })
  reporter.onError(new Error(secret))
  reporter.onEnd({ status: 'failed' })
  assert.equal(log.mock.callCount(), 1)
  const output = log.mock.calls[0].arguments[0]
  assert.ok(!output.includes(secret))
  const expected = { ...summary, state: 'failed', infrastructure: true, total: 1, failed: 1, passed: 0 }
  assert.deepEqual(readSummary(output), expected)
  assert.deepEqual(readSummary(summaryLine({ ...expected, extraneous: secret })), expected)
  assert.equal(readSummary(output + '\n' + output), null)
})

test('live Playwright configuration preserves serial isolated browser safeguards', async () => {
  const values = {
    SCHOOLHUB_PLAYWRIGHT_LIVE: '1', SCHOOLHUB_LIVE_VERIFIED_API_BASE: 'http://127.0.0.1:5012/api/v1',
    PLAYWRIGHT_BROWSERS_PATH: '0',
  }
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]))
  Object.assign(process.env, values)
  try {
    const { default: config } = await import('../playwright.config.js')
    assert.deepEqual(config.projects.map(({ name }) => name), ['live'])
    assert.equal(config.workers, 1)
    assert.equal(config.fullyParallel, false)
    assert.equal(config.retries, 0)
    assert.equal(config.use.baseURL, 'http://127.0.0.1:5173')
    for (const artifact of ['screenshot', 'video', 'trace']) assert.equal(config.use[artifact], 'off')
    assert.equal(config.use.serviceWorkers, 'block')
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('the request proof is bound to its fresh nonce even when the target is the same', async () => {
  const addresses = liveAddresses(apiBase)
  let first
  const request = (url) => {
    first ??= JSON.stringify({
      verified: true, target: 'schoolhub_dev_s1', nonce: new URL(url).searchParams.get('nonce'),
    })
    return reply(url, { body: first })
  }
  assert.equal(await verifyTarget(addresses, 'schoolhub_dev_s1', request), 'verified')
  assert.equal(await verifyTarget(addresses, 'schoolhub_dev_s1', request), 'invalid_verification_response')
})

test('the real request adapter uses direct HTTP and sends no browser, proxy or credential headers', async () => {
  const backend = liveAddresses(apiBase)
  const request = (url, options) => directRequest(url, options, (actualUrl, httpOptions, receive) => {
    assert.equal(new URL(actualUrl).origin, backend.backendOrigin)
    assert.equal(httpOptions.agent, false)
    assert.equal(httpOptions.autoSelectFamily, false)
    assert.equal(httpOptions.signal, options.signal)
    assert.deepEqual(httpOptions.headers, { 'Cache-Control': 'no-store' })
    const { searchParams } = new URL(actualUrl)
    const body = JSON.stringify({
      verified: true, target: searchParams.get('target'), nonce: searchParams.get('nonce'),
    })
    const incoming = Readable.from([globalThis.Buffer.from(body)])
    incoming.statusCode = 200
    incoming.headers = { 'content-type': 'application/json', 'cache-control': 'no-store' }
    receive(incoming)
    return new EventEmitter()
  })
  assert.equal(await verifyTarget(backend, 'schoolhub_dev_s1', request), 'verified')
})
