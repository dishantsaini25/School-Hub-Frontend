import process from 'node:process'
import { defineConfig } from '@playwright/test'
import { liveAddresses, portalOrigin } from './e2e/helpers/portal.js'

const live = process.env.SCHOOLHUB_PLAYWRIGHT_LIVE === '1'
const addresses = live && liveAddresses(process.env.SCHOOLHUB_LIVE_VERIFIED_API_BASE)
if (live && !addresses) throw new Error('Use npm run test:live to verify the local backend first.')
process.env.PLAYWRIGHT_BROWSERS_PATH = '0'
if (!live && process.env.SCHOOLHUB_PLAYWRIGHT_MOCK_SERVER !== '1') {
  throw new Error('Use npm run test:browser to start a dedicated mock test frontend.')
}

export default defineConfig({
  projects: live ? [{
    name: 'live',
    testDir: './e2e',
    testMatch: '**/live/*.spec.js',
  }] : [{
    name: 'mocked',
    testMatch: [/(?:^|[\\/])e2e[\\/].*\.spec\.js$/, /[\\/]src[\\/]features[\\/].*\.spec\.js$/],
    testIgnore: '**/live/**',
  }],
  reporter: live ? './e2e/live/reporter.js' : 'list',
  timeout: 30000,
  expect: { timeout: 5000 },
  workers: live ? 1 : 2,
  fullyParallel: !live,
  retries: 0,
  maxFailures: live ? 1 : 0,
  use: {
    browserName: 'chromium',
    headless: true,
    baseURL: live ? addresses.portalOrigin : portalOrigin,
    viewport: { width: 1440, height: 900 },
    actionTimeout: 5000,
    navigationTimeout: 8000,
    screenshot: 'off',
    video: 'off',
    trace: 'off',
    serviceWorkers: 'block',
  },
})
