const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export default function NotificationList({ rows, renderAction }) {
  if (!rows.length) return null

  return <ul aria-label="School notifications" className="space-y-3">
    {rows.map((row) => <li key={row._id}
      className={`min-w-0 space-y-3 rounded-card border border-silver-linen bg-porcelain p-4 sm:p-5 ${row.read ? '' : 'border-l-4 border-l-scholar-teal'}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
        <time className="text-accessible-muted" dateTime={row.createdAt}>{timestamp.format(new Date(row.createdAt))}</time>
        <span className={`rounded-control px-2 py-1 font-semibold ${row.read ? 'bg-ivory-mist text-royal-midnight' : 'bg-scholar-teal text-porcelain'}`}>
          {row.read ? 'Read' : 'Unread'}
        </span>
      </div>
      <p className={`whitespace-pre-wrap [overflow-wrap:anywhere] ${row.read ? '' : 'font-medium'}`}>{row.text}</p>
      {!row.read && <div className="flex flex-wrap justify-end gap-2">{renderAction(row)}</div>}
    </li>)}
  </ul>
}
