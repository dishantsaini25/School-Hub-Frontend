const prefix = 'SCHOOLHUB_LIVE_SUMMARY '
const states = new Set(['passed', 'failed', 'timedout', 'interrupted'])
const outcomes = ['passed', 'failed', 'timedOut', 'skipped', 'interrupted']

export function readSummary(output) {
  if (typeof output !== 'string') return null
  const lines = output.split(/\r?\n/).filter((line) => line.startsWith(prefix))
  if (lines.length !== 1) return null
  try {
    const parsed = JSON.parse(lines[0].slice(prefix.length))
    if (!states.has(parsed.state) || typeof parsed.infrastructure !== 'boolean') return null
    const counts = ['total', ...outcomes]
    if (counts.some((key) => !Number.isSafeInteger(parsed[key]) || parsed[key] < 0) ||
        outcomes.reduce((sum, key) => sum + parsed[key], 0) > parsed.total) return null
    return {
      state: parsed.state,
      infrastructure: parsed.infrastructure,
      ...Object.fromEntries(counts.map((key) => [key, parsed[key]])),
    }
  } catch {
    return null
  }
}

export default class LiveReporter {
  total = 0
  infrastructure = false
  counts = Object.fromEntries(outcomes.map((key) => [key, 0]))

  onBegin(_config, suite) { this.total = suite.allTests().length }

  onTestEnd(_test, result) {
    if (outcomes.includes(result.status)) this.counts[result.status] += 1
  }

  onError() { this.infrastructure = true }

  onEnd(result) {
    const state = states.has(result.status) ? result.status : 'interrupted'
    console.log(prefix + JSON.stringify({ state, infrastructure: this.infrastructure, total: this.total, ...this.counts }))
  }

  // Suppress Playwright's fallback reporter and all browser/worker output.
  printsToStdio() { return true }
  onStdOut() {}
  onStdErr() {}
}
