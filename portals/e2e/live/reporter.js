export default class LiveReporter {
  onBegin(_config, suite) {
    console.log(`Running ${suite.allTests().length} local live checks with sensitive diagnostics disabled.`)
  }

  onTestEnd(test, result) {
    console.log(`${result.status}: ${test.title}`)
  }

  onError() {
    console.error('Live runner error. Check the approved local servers and Chromium installation.')
  }

  onEnd(result) {
    console.log(`Live suite: ${result.status}`)
  }

  // A reporter which prints stdout disables Playwright's default fallback reporter.
  printsToStdio() { return true }
}
