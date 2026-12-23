import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from './Button.jsx'
import { Select } from './Select.jsx'

const defaultPageSizes = [10, 20, 50]

export function Pagination({
  pagination: { page, limit, total, totalPages }, onPageChange, onPageSizeChange,
  pageSizes = defaultPageSizes, label = 'Pagination',
}) {
  const current = totalPages === 0 ? 0 : Math.min(Math.max(1, page), totalPages)
  const sizes = [...new Set([limit, ...pageSizes])].sort((a, b) => a - b)

  return (
    <nav aria-label={label} className="flex flex-wrap items-end justify-between gap-4">
      <p className="text-sm text-accessible-muted" aria-live="polite">
        {total === 0 ? '0 items' : `${total} ${total === 1 ? 'item' : 'items'}`} · Page {current} of {totalPages}
      </p>
      <div className="flex flex-wrap items-end gap-2">
        {onPageSizeChange && (
          <Select
            label="Rows per page" value={limit}
            options={sizes.map((size) => ({ value: size, label: size }))}
            onChange={(event) => onPageSizeChange(Number(event.target.value))}
          />
        )}
        <Button variant="outline" aria-label="Previous page" disabled={current <= 1}
          leadingIcon={<ChevronLeft className="size-4" />} onClick={() => onPageChange(current - 1)}
        />
        <Button variant="outline" aria-label="Next page" disabled={current >= totalPages}
          leadingIcon={<ChevronRight className="size-4" />} onClick={() => onPageChange(current + 1)}
        />
      </div>
    </nav>
  )
}
