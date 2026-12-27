import { Button, Pagination } from '../../../shared/components/ui/index.js'

// The inbox and history validators accept pages 1 through 10000.
const maxPage = 10000

export default function WorkflowPagination({ label, page, pagination, onPageChange, disabled }) {
  if (!pagination || page > Math.max(1, pagination.totalPages)) {
    return page > 1 && <Button variant="outline" disabled={disabled} onClick={() => onPageChange(1)}>Return to first page</Button>
  }

  function change(next) {
    if (!disabled && next >= 1 && next <= maxPage) onPageChange(next)
  }

  if (pagination.totalPages <= maxPage) {
    return <Pagination label={label} pagination={pagination} onPageChange={change} />
  }

  return <nav aria-label={label} className="space-y-2">
    <p aria-live="polite">{pagination.total} items · Page {page} of {pagination.totalPages}</p>
    <p>The service supports viewing the first {maxPage} pages.</p>
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={disabled || page <= 1} onClick={() => change(page - 1)}>Previous page</Button>
      <Button variant="outline" disabled={disabled || page >= maxPage} onClick={() => change(page + 1)}>Next page</Button>
      <Button variant="outline" disabled={disabled || page >= maxPage} onClick={() => change(maxPage)}>Last available page</Button>
    </div>
  </nav>
}
