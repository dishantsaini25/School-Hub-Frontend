import { EmptyState } from '../common/EmptyState.jsx'
import { LoadingState } from '../common/LoadingState.jsx'

const rowId = (row) => row.id

export function DataTable({
  caption, columns, rows, getRowId = rowId, loading = false, renderActions,
  emptyTitle = 'No results', emptyDescription = 'There are no records to display.',
}) {
  const cellCount = columns.length + Number(Boolean(renderActions))

  return (
    <div role="region" aria-label={caption} tabIndex={0} className="max-w-full overflow-x-auto rounded-card border border-silver-linen">
      <table aria-busy={loading || undefined} className="w-full border-collapse bg-porcelain text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-ivory-mist text-royal-midnight">
          <tr>
            {columns.map(({ key, header }) => <th key={key} scope="col" className="px-4 py-3 whitespace-nowrap">{header}</th>)}
            {renderActions && <th scope="col" className="px-4 py-3">Actions</th>}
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
            <tr key={getRowId(row)}>
              {columns.map(({ key, render, rowHeader }) => {
                const content = render ? render(row) : row[key]
                return rowHeader
                  ? <th key={key} scope="row" className="px-4 py-3 font-semibold">{content}</th>
                  : <td key={key} className="px-4 py-3">{content}</td>
              })}
              {renderActions && <td className="px-4 py-3">{renderActions(row)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
