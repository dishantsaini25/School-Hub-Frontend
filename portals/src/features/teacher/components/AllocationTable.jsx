import { DataTable } from '../../../shared/components/ui/index.js'

const columns = [
  {
    key: 'sectionId', header: 'Section', rowHeader: true,
    render: (row) => <span className="break-words">{row.sectionId?.name ?? 'Section unavailable'}</span>,
  },
  {
    key: 'subjectId', header: 'Subject',
    render: (row) => <span className="break-words">{row.subjectId?.name ?? 'Subject unavailable'}</span>,
  },
]

export default function AllocationTable({ rows, loading }) {
  return (
    <DataTable
      caption="Assigned sections and subjects"
      columns={columns}
      rows={rows}
      getRowId={(row) => row._id}
      loading={loading}
      emptyTitle="No subject allocations"
      emptyDescription="No section and subject pairs are assigned to you in the current session."
    />
  )
}
