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

export default function AllocationTable({ rows, loading, classNames }) {
  const displayColumns = classNames ? [{
    key: 'class', header: 'Class',
    render: ({ sectionId }) => classNames.get(sectionId?.classId) ?? (sectionId ? `Class ID: ${sectionId.classId}` : 'Class unavailable'),
  }, ...columns] : columns
  return (
    <DataTable
      caption="Assigned sections and subjects"
      columns={displayColumns}
      rows={rows}
      getRowId={(row) => row._id}
      loading={loading}
      emptyTitle="No subject allocations"
      emptyDescription="No section and subject pairs are assigned to you in the current session."
    />
  )
}
