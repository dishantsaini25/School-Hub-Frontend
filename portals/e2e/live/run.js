import { spawnSync } from 'node:child_process'
import process from 'node:process'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { roles } from '../helpers/portal.js'

async function run() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error('Run the live suite from an interactive local terminal.')
    return 1
  }
  // Readline uses raw terminal input. Discard every byte of its echo and keep no history.
  const muted = new Writable({ write(_chunk, _encoding, callback) { callback() } })
  const prompt = createInterface({ input: process.stdin, output: muted, terminal: true, historySize: 0 })
  const cancel = new AbortController()
  prompt.once('SIGINT', () => cancel.abort())
  const credentials = {}
  try {
    process.stdout.write('Confirm both local servers are running and the effective database is schoolhub_dev_s1. Type the database name to continue: ')
    const confirmation = await prompt.question('', { signal: cancel.signal })
    process.stdout.write('\n')
    if (confirmation !== 'schoolhub_dev_s1') return 1
    for (const role of roles) {
      process.stdout.write(`Password for ${role}@school.test (hidden): `)
      const password = await prompt.question('', { signal: cancel.signal })
      process.stdout.write('\n')
      if (!password) return 1
      credentials[`SCHOOLHUB_LIVE_${role.toUpperCase()}_PASSWORD`] = password
    }
  } finally {
    prompt.close()
    muted.end()
  }

  const env = { ...process.env, ...credentials, SCHOOLHUB_PLAYWRIGHT_LIVE: '1', PLAYWRIGHT_BROWSERS_PATH: '0' }
  for (const key of ['DEBUG', 'PWDEBUG', 'NODE_DEBUG', 'NODE_OPTIONS', 'PW_TEST_CONNECT_WS_ENDPOINT']) delete env[key]
  const result = spawnSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test'], {
    env, stdio: 'inherit',
  })
  return result.status ?? 1
}

try {
  process.exitCode = await run()
} catch {
  console.error('\nLive test setup was cancelled or could not start.')
  process.exitCode = 1
}
