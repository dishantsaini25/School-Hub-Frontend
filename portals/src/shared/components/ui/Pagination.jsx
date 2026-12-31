import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'
import { useState } from 'react'
import { Button } from './Button.jsx'
import { Input } from './Input.jsx'
import { Select } from './Select.jsx'

const maxBackendPage = 10_000
const defaultPageSizes = [10, 20, 50]

function PageJump({ current, totalPages, onPageChange }) {
  const [input, setInput] = useState('')
  const [error, setError] = useState(false)
  function jump() {
    const page = Number(input)
    if (!/^\d+$/.test(input.trim()) || !Number.isSafeInteger(page) || page < 1 || page > totalPages) {
      setError(true)
      return
    }
    setInput('')
    setError(false)
    if (page !== current) onPageChange(page)
  }
  return <div className="flex items-start gap-2">
    <Input label="Go to page" value={input} inputMode="numeric" className="w-28"
      error={error ? `Enter a page from 1 to ${totalPages}.` : undefined}
      onChange={(event) => { setInput(event.target.value); setError(false) }}
      onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); jump() } }} />
    <Button className="mt-6" variant="outline" onClick={jump}>Go</Button>
  </div>
}

export function Pagination({
  pagination: { page, limit, total, totalPages: reportedPages }, onPageChange, onPageSizeChange,
  pageSizes = defaultPageSizes, label = 'Pagination', showPageJump = false,
}) {
  if (total === 0) {
    return <nav aria-label={label}>
      <p className="text-sm text-accessible-muted" aria-live="polite">0 items</p>
    </nav>
  }

  // Some callers already cap totalPages. The original result count still reveals truncated pages.
  const totalPages = reportedPages === maxBackendPage && limit > 0
    ? Math.max(reportedPages, Math.ceil(total / limit))
    : reportedPages
  const last = Math.min(totalPages, maxBackendPage)
  const current = last === 0 ? 0 : Math.min(Math.max(1, Number.isSafeInteger(page) ? page : 1), last)
  const currentIsAvailable = current === page
  const navigate = (target) => {
    if (Number.isSafeInteger(target) && target >= 1 && target <= last && target !== page) onPageChange(target)
  }
  const sizes = [...new Set([limit, ...pageSizes])].sort((a, b) => a - b)
  const start = Math.max(1, Math.min(current - 1, last - 2))
  const pages = Array.from({ length: Math.min(3, last) }, (_, index) => start + index)

  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-accessible-muted" aria-live="polite">
        {`${total} ${total === 1 ? 'item' : 'items'}`} · {currentIsAvailable ? 'Page ' + current + ' of ' + totalPages : 'Current page unavailable'}
        {totalPages > last && <span className="block">Only the first 10,000 pages are available. Refine your search to find additional results.</span>}
      </p>
      <div className="flex flex-wrap items-end gap-2">
        {onPageSizeChange && (
          <Select label="Rows per page" value={limit}
            options={sizes.map((size) => ({ value: size, label: size }))}
            onChange={(event) => onPageSizeChange(Number(event.target.value))} />
        )}
        <div className="flex flex-wrap gap-1">
          {[[ChevronsLeft, 'First page', 1, last === 0 || (current === 1 && currentIsAvailable)], [ChevronLeft, 'Previous page', current - 1, current <= 1]].map(
            ([Icon, name, target, disabled]) => <Button key={name} variant="outline" aria-label={name} disabled={disabled}
              leadingIcon={<Icon className="size-4" />} onClick={() => navigate(target)} />,
          )}
          {pages.map((number) => <Button key={number} variant={number === page ? 'primary' : 'outline'}
            aria-label={`Page ${number}`} aria-current={number === page ? 'page' : undefined}
            onClick={() => navigate(number)}>{number}</Button>)}
          {[[ChevronRight, 'Next page', current + 1, current >= last], [ChevronsRight, 'Last page', last, last === 0 || (current === last && currentIsAvailable)]].map(
            ([Icon, name, target, disabled]) => <Button key={name} variant="outline" aria-label={name} disabled={disabled}
              leadingIcon={<Icon className="size-4" />} onClick={() => navigate(target)} />,
          )}
        </div>
        {showPageJump && last > 1 && <PageJump key={JSON.stringify([page, last])} current={page} totalPages={last} onPageChange={navigate} />}
      </div>
    </nav>
  )
}
