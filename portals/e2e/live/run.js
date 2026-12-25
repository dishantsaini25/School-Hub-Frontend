import { Buffer } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { lookup } from 'node:dns'
import { get } from 'node:http'
import process from 'node:process'
import { createInterface } from 'node:readline/promises'
import { Readable, Writable } from 'node:stream'
import { pathToFileURL } from 'node:url'
import { apiBase, liveAddresses, roles } from '../helpers/portal.js'
import { readSummary } from './reporter.js'

const targets = new Map(['S1', 'S2', 'S3', 'S4'].map((slot) => [slot, `schoolhub_dev_${slot.toLowerCase()}`]))
const passwordKey = (role) => `SCHOOLHUB_LIVE_${role.toUpperCase()}_PASSWORD`
const failures = new Map([
  [400, ['invalid_request']],
  [403, ['local_connection_required']],
  [404, ['verification_disabled']],
  [409, ['target_mismatch', 'unsupported_connection']],
  [503, ['connection_unavailable']],
])

export function directRequest(url, { signal }, request = get) {
  return new Promise((resolve, reject) => {
    const req = request(url, {
      agent: false,
      autoSelectFamily: false,
      signal,
      headers: { 'Cache-Control': 'no-store' },
      lookup(host, options, callback) {
        lookup(host, options, (error, address, family) => {
          if (error || !['127.0.0.1', '::1'].includes(address)) {
            return callback(new Error('Local address resolution failed'))
          }
          return callback(null, address, family)
        })
      },
    }, (res) => resolve({
      url, status: res.statusCode, headers: { get: (name) => res.headers[name] }, body: Readable.toWeb(res),
    }))
    req.once('error', reject)
  })
}

async function readVerification(response) {
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') ||
      !response.headers.get('cache-control')?.split(',').some((value) => value.trim() === 'no-store')) {
    await response.body?.cancel()
    return null
  }
  let value = ''
  for await (const chunk of response.body ?? []) {
    if (chunk.byteLength + value.length > 512) return null
    value += Buffer.from(chunk).toString('latin1')
  }
  try { return JSON.parse(value) } catch { return null }
}

export async function verifyTarget(addresses, target, request = directRequest) {
  const nonce = randomBytes(16).toString('hex')
  const url = `${addresses.backendOrigin}/_schoolhub/live-target?target=${target}&nonce=${nonce}`
  const signal = globalThis.AbortSignal.timeout(3000)
  try {
    const response = await request(url, { redirect: 'manual', cache: 'no-store', signal })
    if (response.redirected || (response.status >= 300 && response.status < 400)) {
      await response.body?.cancel()
      return 'redirect_rejected'
    }
    if (response.url !== url) {
      await response.body?.cancel()
      return 'unexpected_response_origin'
    }
    const body = await readVerification(response)
    if (response.status === 200 && body?.verified === true && body.target === target && body.nonce === nonce &&
        Object.keys(body).length === 3) return 'verified'
    if (typeof body?.error === 'string' && Object.keys(body).length === 1 &&
        failures.get(response.status)?.includes(body.error)) return body.error
    return 'invalid_verification_response'
  } catch (error) {
    return signal.aborted || error?.name === 'TimeoutError' ? 'verification_timeout' : 'backend_unavailable'
  }
}

export function launchSmoke({ addresses, credentials, sourceEnv }, spawn = spawnSync) {
  // Keep private configuration and debug/instrumentation overrides out of the child environment.
  const env = {}
  for (const [key, value] of Object.entries(sourceEnv)) {
    if (/^(path|systemroot|windir|comspec|home|userprofile|appdata|localappdata|tmp|temp|tmpdir|lang)$/i.test(key)) {
      env[key] = value
    }
  }
  Object.assign(env, credentials, {
    SCHOOLHUB_LIVE_VERIFIED_API_BASE: addresses.apiBase,
    SCHOOLHUB_PLAYWRIGHT_LIVE: '1',
    PLAYWRIGHT_BROWSERS_PATH: '0',
  })
  try {
    const result = spawn(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--project=live'], {
      env, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', windowsHide: true,
    })
    return {
      status: result.error || result.signal ? null : result.status,
      summary: readSummary(result.stdout),
      launched: result.pid > 0,
    }
  } finally {
    for (const role of roles) delete env[passwordKey(role)]
  }
}

export async function runLive({
  ask, backend, request, sourceEnv = {}, launch = launchSmoke, report, closeInput = () => {},
}) {
  let slot
  let target
  let stage = 'target_selection'
  let verification = 'not_verified'
  let launched = false
  let summary = null
  let outcome = 'preflight_rejection'
  let category = 'invalid_student_slot'
  const credentials = {}
  let inputClosed = false
  function releaseInput() {
    if (!inputClosed) closeInput()
    inputClosed = true
  }
  report({ outcome: 'started' })
  try {
    const selection = await ask('Select student slot (S1, S2, S3, S4)')
    if (!targets.has(selection)) return 1
    slot = selection
    target = targets.get(slot)
    stage = 'target_confirmation'
    category = 'confirmation_mismatch'
    if (await ask(`Type ${target} to confirm`) !== target) return 1

    stage = 'backend_address'
    category = 'invalid_backend_address'
    const addresses = liveAddresses(backend)
    if (!addresses) return 1
    stage = 'target_preflight'
    category = await verifyTarget(addresses, target, request)
    if (category !== 'verified') {
      if (['backend_unavailable', 'verification_timeout'].includes(category)) outcome = 'infrastructure_failure'
      return 1
    }
    verification = 'verified'

    stage = 'credentials'
    category = 'missing_credentials'
    for (const role of roles) {
      const password = await ask(`Password for ${role}@school.test (hidden)`)
      if (!password) return 1
      credentials[passwordKey(role)] = password
    }
    releaseInput()

    stage = 'readiness'
    category = await verifyTarget(addresses, target, request)
    if (category !== 'verified') {
      verification = 'readiness_failed'
      if (['backend_unavailable', 'verification_timeout'].includes(category)) outcome = 'infrastructure_failure'
      return 1
    }
    stage = 'smoke'
    outcome = 'infrastructure_failure'
    category = 'smoke_process_failed'
    const result = await launch({ addresses, credentials, sourceEnv })
    launched = result.launched === true
    summary = result.summary
    if (!launched || !summary || ![0, 1].includes(result.status)) return 1
    if (summary.state === 'failed' && result.status === 1 && !summary.infrastructure) {
      outcome = 'test_failure'
      category = 'smoke_assertion_failed'
      return 1
    }
    if (result.status !== 0 || summary.state !== 'passed' || summary.infrastructure ||
        summary.passed !== summary.total || summary.total === 0) return 1
    outcome = 'success'
    category = null
    return 0
  } catch (error) {
    outcome = error?.name === 'AbortError' && ['target_selection', 'target_confirmation', 'credentials'].includes(stage)
      ? 'cancelled' : 'infrastructure_failure'
    category = outcome === 'cancelled' ? 'user_cancelled' : 'setup_failed'
    return 1
  } finally {
    for (const role of roles) delete credentials[passwordKey(role)]
    let runnerCleanup = 'complete'
    try { releaseInput() } catch { runnerCleanup = 'input_cleanup_failed' }
    report({ outcome, stage, category, slot, target, verification, launched, summary, runnerCleanup })
  }
}

function showReport(event) {
  // Only fixed messages and allowlisted targets/counts can enter these events.
  console.log(JSON.stringify(event))
  if (event.outcome !== 'started' && event.launched) {
    console.log('Authentication smoke checks can create or revoke sessions and record audit effects. Database cleanup is outside this runner.')
  }
}

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    showReport({ outcome: 'preflight_rejection', stage: 'terminal', category: 'interactive_terminal_required', launched: false })
    return 1
  }
  // Suppress readline echo and history for all prompts, including passwords.
  const muted = new Writable({ write(_chunk, _encoding, callback) { callback() } })
  const terminal = createInterface({ input: process.stdin, output: muted, terminal: true, historySize: 0 })
  const cancel = new AbortController()
  terminal.once('SIGINT', () => cancel.abort())
  terminal.once('close', () => cancel.abort())
  return runLive({
    sourceEnv: process.env,
    backend: process.env.VITE_API_BASE_URL ?? apiBase,
    report: showReport,
    async ask(label) {
      process.stdout.write(`${label}: `)
      try { return await terminal.question('', { signal: cancel.signal }) }
      finally { process.stdout.write('\n') }
    },
    closeInput() {
      terminal.close()
      muted.end()
    },
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { process.exitCode = await main() } catch {
    showReport({ outcome: 'infrastructure_failure', stage: 'runner', category: 'setup_failed', launched: false })
    process.exitCode = 1
  }
}
