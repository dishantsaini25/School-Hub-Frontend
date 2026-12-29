import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformWithOxc } from 'vite'

const shared = new URL('../src/shared/components/', import.meta.url)
const modules = new Map()
for (const file of globSync('**/*.jsx', { cwd: fileURLToPath(shared) })) {
  const url = new URL(file.replaceAll('\\', '/'), shared)
  const { code } = await transformWithOxc(readFileSync(url, 'utf8'), fileURLToPath(url))
  modules.set(url.href, code)
}
registerHooks({
  load(url, context, nextLoad) {
    if (modules.has(url)) return { format: 'module', shortCircuit: true, source: modules.get(url) }
    return nextLoad(url, context)
  },
})

const { Button, DashboardCard, DataTable, Input, Modal, Pagination, Select, ToastProvider } =
  await import('../src/shared/components/ui/index.js')
const { EmptyState } = await import('../src/shared/components/common/EmptyState.jsx')
const { ErrorState } = await import('../src/shared/components/common/ErrorState.jsx')
const { LoadingState } = await import('../src/shared/components/common/LoadingState.jsx')
const { useToast } = await import('../src/shared/hooks/useToast.js')

function render(Component, props, children) {
  return renderToStaticMarkup(createElement(Component, props, children))
}

test('buttons render the five styles, default to button, and disable loading interaction', () => {
  for (const [variant, stylesheetClass] of [
    ['primary', 'bg-scholar-teal'], ['secondary', 'bg-ivory-mist'],
    ['outline', 'border-control-border'], ['ghost', 'hover:bg-ivory-mist'], ['destructive', 'bg-error'],
  ]) {
    const markup = render(Button, { variant }, 'Open')
    assert.match(markup, /type="button"/)
    assert.ok(markup.includes(stylesheetClass))
  }
  const loading = render(Button, { loading: true, type: 'submit', 'aria-label': 'Saving draft' })
  assert.match(loading, /type="submit" disabled="" aria-busy="true"/)
  assert.match(loading, /aria-label="Saving draft"/)
  assert.match(loading, /motion-safe:animate-spin/)
})

test('input and select link labels, help and errors while preserving native values and properties', () => {
  const input = render(Input, {
    id: 'class-code', label: 'Class code', value: 'A-1', required: true,
    maxLength: 10, helperText: 'Use the roster code.', error: 'Code already exists.',
    'aria-describedby': 'additional-help', onChange() {},
  })
  assert.match(input, /for="class-code"/)
  assert.match(input, /aria-describedby="additional-help class-code-help class-code-error"/)
  assert.match(input, /aria-invalid="true"/)
  assert.match(input, /maxLength="10"/i)
  assert.match(input, /value="A-1"/)
  const select = render(Select, {
    id: 'year', label: 'Year group', value: '7', disabled: true,
    placeholder: 'Choose a year', options: [{ value: '7', label: 'Grade 7' }], onChange() {},
  })
  assert.match(select, /for="year"/)
  assert.match(select, /<select disabled="" id="year"/)
  assert.match(select, /<option value="" disabled="">Choose a year/)
  assert.match(select, /<option value="7" selected="">Grade 7/)
})

test('closed modal renders a named native dialog and labelled close control', () => {
  const markup = render(Modal, { open: false, title: 'Review changes', description: 'Verify the new roster.', onClose() {} }, 'Review')
  assert.match(markup, /<dialog[^>]*aria-labelledby="[^"]+"[^>]*aria-describedby="[^"]+"/)
  assert.doesNotMatch(markup, /<dialog[^>]*\bopen(?:=|\s|>)/)
  assert.match(markup, /aria-label="Close dialog"/)
})

test('table uses caller row IDs, column and row headers, custom cells, and distinct result states', () => {
  const ids = []
  const props = {
    caption: 'Academic classes',
    columns: [{ key: 'name', header: 'Class', rowHeader: true },
      { key: 'level', header: 'Grade', render: (row) => `Grade ${row.level}` }],
    rows: [{ key: 'class-1', name: 'Maple', level: 6 }, { key: 'class-2', name: 'Oak', level: 7 }],
    getRowId: (row) => { ids.push(row.key); return row.key },
    renderActions: (row) => createElement(Button, { 'aria-label': `Open ${row.name}` }, 'Open'),
  }
  const table = render(DataTable, props)
  assert.deepEqual(ids, ['class-1', 'class-2'])
  assert.match(table, /role="region" aria-label="Academic classes" tabindex="0"/)
  assert.match(table, /scope="col"[^>]*>Grade/)
  assert.match(table, /scope="row"[^>]*>Maple/)
  assert.match(table, /Grade 7/)
  assert.match(table, /aria-label="Open Oak"/)
  assert.match(render(DataTable, { ...props, loading: true }), /aria-busy="true"[\s\S]*Loading rows/)
  assert.match(render(DataTable, { ...props, rows: [] }), /No results/)
})

test('pagination uses backend totals and correctly disables controls at both boundaries', () => {
  const props = { onPageChange() {}, onPageSizeChange() {} }
  const pagination = (page, total, totalPages) => render(Pagination, {
    ...props, pagination: { page, limit: 10, total, totalPages },
  })
  const first = pagination(1, 23, 3)
  assert.match(first, /23 items · Page 1 of 3/)
  assert.match(first, /aria-label="Previous page"[^>]*disabled=""/)
  assert.doesNotMatch(first, /aria-label="Next page"[^>]*disabled=""/)
  const last = pagination(3, 23, 3)
  assert.match(last, /aria-label="Next page"[^>]*disabled=""/)
  assert.doesNotMatch(last, /aria-label="Previous page"[^>]*disabled=""/)
  const empty = pagination(1, 0, 0)
  assert.match(empty, /0 items · Page 0 of 0/)
  assert.match(empty, /aria-label="Previous page"[^>]*disabled=""/)
  assert.match(empty, /aria-label="Next page"[^>]*disabled=""/)
})

test('pagination retains server totals without exposing page numbers past the backend ceiling', () => {
  for (const page of [10000, 11000, -1, 1.5]) {
    const result = render(Pagination, {
      showPageJump: true,
      pagination: { page, limit: 25, total: 250050, totalPages: 10002 },
      onPageChange() { assert.fail('rendering must not navigate') },
    })
    assert.match(result, /250050 items/)
    assert.match(result, /Only the first 10,000 pages are available/)
    assert.doesNotMatch(result, /aria-label="Page 1000[12]"/)
    if (page === 10000) assert.match(result, /aria-label="Next page"[^>]*disabled=""/)
    else assert.match(result, /Current page unavailable/)
  }
})

test('dashboard cards and content states have separate loading, empty and safe failure output', () => {
  assert.match(render(DashboardCard, { title: 'Classes', value: 0, description: 'Assigned classes.' }), />0<\/p>/)
  const loading = render(DashboardCard, { title: 'Classes', value: 99, loading: true })
  assert.match(loading, /role="status"[\s\S]*Loading Classes/)
  assert.doesNotMatch(loading, />99<\/p>/)
  assert.match(render(LoadingState, { page: true }), /min-h-48/)
  assert.match(render(EmptyState, { title: 'No students', description: 'Add a student to begin.' }), /No students/)
  const error = render(ErrorState, { message: new Error('private detail'), onRetry() {} })
  assert.match(error, /role="alert"[\s\S]*Please try again/)
  assert.match(error, /Try again/)
  assert.doesNotMatch(error, /private detail/)
})

test('notification provider exposes a scoped API and mounts both announcement regions', () => {
  function Consumer() {
    const { notify, dismiss } = useToast()
    assert.equal(typeof notify, 'function')
    assert.equal(typeof dismiss, 'function')
    return createElement('span', null, 'Feature screen')
  }
  const markup = render(ToastProvider, null, createElement(Consumer))
  assert.match(markup, /Feature screen/)
  assert.match(markup, /role="status" aria-live="polite"/)
  assert.match(markup, /role="alert" aria-live="assertive"/)
})
