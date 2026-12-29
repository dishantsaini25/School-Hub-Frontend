import { EmptyState } from '../common/EmptyState.jsx'
import { LoadingState } from '../common/LoadingState.jsx'

const rowId = (row) => row.id

export function DataTable({
  caption, columns, rows, getRowId = rowId, loading = false, renderActions,
  emptyTitle = 'No results', emptyDescription = 'There are no records to display.',
}) {
  const cellCount = columns.length + Number(Boolean(renderActions))

  return (
    <div role="region" aria-label={caption} tabIndex={0} className="min-w-0 max-w-full overflow-x-auto rounded-card border border-silver-linen">
      <table aria-busy={loading || undefined} className="w-full border-collapse bg-porcelain text-left text-[0.8125rem] sm:text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-ivory-mist text-royal-midnight">
          <tr>
            {columns.map(({ key, header }) => <th key={key} scope="col" className="px-3 py-2 whitespace-nowrap">{header}</th>)}
            {renderActions && <th scope="col" className="px-3 py-2">Actions</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-silver-linen">
          {loading || !rows.length ? (
            <tr>
              <td colSpan={cellCount} className="p-4">
                {loading ? <LoadingState label="Loading rows…" /> : <EmptyState title={emptyTitle} description={emptyDescription} />}
              </td>
            </tr>
          ) : rows.map((row) => (
            <tr key={getRowId(row)} className="hover:bg-ivory-mist/60">
              {columns.map(({ key, render, rowHeader }) => {
                const content = render ? render(row) : row[key]
                return rowHeader
                  ? <th key={key} scope="row" className="px-3 py-2 font-semibold">{content}</th>
                  : <td key={key} className="px-3 py-2">{content}</td>
              })}
              {renderActions && <td className="px-3 py-2">{renderActions(row)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
