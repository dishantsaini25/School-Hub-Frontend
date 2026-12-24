const pageSize = 10

export function attendancePage(records, { from, to, status, page }) {
  const matches = records.filter((record) =>
    (!from || record.date >= from) && (!to || record.date <= to) &&
    (!status || record.status === status),
  )
  const total = matches.length
  const totalPages = Math.ceil(total / pageSize)
  const currentPage = totalPages ? Math.min(Math.max(page, 1), totalPages) : 1
  const start = (currentPage - 1) * pageSize
  return {
    rows: matches.slice(start, start + pageSize),
    pagination: { page: currentPage, limit: pageSize, total, totalPages },
  }
}
