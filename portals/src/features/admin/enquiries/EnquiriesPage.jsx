import { useState } from 'react'
import { useSelector } from 'react-redux'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { Button } from '../../../shared/components/ui/Button.jsx'
import { DataTable } from '../../../shared/components/ui/DataTable.jsx'
import { Pagination } from '../../../shared/components/ui/Pagination.jsx'
import { useAdminList } from '../cms/api.js'
import { listEnquiries, maxEnquiryPage } from './api.js'

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const columns = [
  { key: 'name', header: 'Sender', rowHeader: true,
    render: ({ name }) => <span className="wrap-anywhere">{name}</span> },
  { key: 'email', header: 'Email', render: ({ email }) => <span className="wrap-anywhere">{email}</span> },
  { key: 'message', header: 'Message',
    render: ({ message }) => <p className="min-w-40 whitespace-pre-wrap wrap-anywhere">{message}</p> },
  { key: 'createdAt', header: 'Submitted',
    render: ({ createdAt }) => <time dateTime={createdAt}>{dateTime.format(new Date(createdAt))}</time> },
  { key: 'archived', header: 'Archive status', render: ({ archived, archiveReason }) => <>
    {archived ? 'Archived' : 'Active'}
    {archived && archiveReason && <p className="wrap-anywhere">{archiveReason}</p>}
  </> },
]

export default function EnquiriesPage() {
  const owner = useSelector((state) => state.auth.user?.id)
  return <Inbox key={owner} />
}

function Inbox() {
  const [query, setQuery] = useState({ page: 1, limit: 25 })
  const [version, setVersion] = useState(0)
  const result = useAdminList(listEnquiries, 'enquiries', query, version)
  const goToPage = (page) => setQuery((current) => ({ ...current, page }))
  const { pagination } = result
  const lastPage = Math.min(pagination?.totalPages ?? 0, maxEnquiryPage)
  const outside = pagination && result.rows.length === 0 && query.page > Math.max(1, lastPage)

  return <section className="min-w-0 space-y-4">
    <h1 className="text-3xl font-semibold">Enquiries</h1>
    {result.status === 'error' ? <ErrorState title="Enquiries unavailable" message={result.error.message}
      onRetry={() => setVersion((current) => current + 1)} /> : <>
      <DataTable caption="Enquiries" rows={result.rows} columns={columns} getRowId={(row) => row._id}
        loading={result.status === 'loading'} emptyTitle={outside ? 'Page unavailable' : 'No enquiries'}
        emptyDescription={outside ? 'This page no longer has any enquiries.' : 'There are no enquiries to display.'} />
      {outside ? <Button onClick={() => goToPage(1)}>Return to first page</Button> : pagination && <>
        {pagination.totalPages > maxEnquiryPage && <p>Only the first 10,000 pages are available.</p>}
        <Pagination pagination={{ ...pagination, totalPages: lastPage }} onPageChange={goToPage} />
      </>}
    </>}
  </section>
}
