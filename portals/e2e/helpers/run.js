import { spawn } from 'node:child_process'
import { once } from 'node:events'
import process from 'node:process'
import { createServer } from 'vite'
import { apiBase } from './portal.js'

async function runPlaywright(args) {
  const child = spawn(process.execPath, ['node_modules/@playwright/test/cli.js', ...args], {
    env: {
      ...process.env,
      PLAYWRIGHT_BROWSERS_PATH: '0',
      SCHOOLHUB_PLAYWRIGHT_LIVE: '0',
      SCHOOLHUB_PLAYWRIGHT_MOCK_SERVER: '1',
    },
    stdio: 'inherit',
  })
  const stop = () => child.kill()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    const [code] = await once(child, 'close')
    return code ?? 1
  } finally {
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
  }
}

if (process.argv[2] === 'install') {
  process.exitCode = await runPlaywright(['install', '--only-shell', 'chromium'])
} else {
  process.env.VITE_API_BASE_URL = apiBase
  const server = await createServer({ server: { host: 'localhost', port: 5173, strictPort: true } })
  try {
    await server.listen()
    process.exitCode = await runPlaywright(['test', ...process.argv.slice(2)])
  } finally {
    await server.close()
  }
}
