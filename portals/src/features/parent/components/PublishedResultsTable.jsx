import StatusLabel from './StatusLabel.jsx'
import { DataTable } from '../../../shared/components/ui/DataTable.jsx'

const columns = [
  { key: 'name', header: 'Exam', rowHeader: true },
  { key: 'subject', header: 'Subject', render: ({ subject }) => subject ?? 'Unavailable' },
  { key: 'date', header: 'Date' },
  {
    key: 'marks', header: 'Marks',
    render: ({ isAbsent, marksObtained, maxMarks }) =>
      isAbsent ? <StatusLabel tone="warning">Absent · max {maxMarks}</StatusLabel> : `${marksObtained} / ${maxMarks}`,
  },
  { key: 'percentage', header: 'Percentage', render: ({ percentage }) => `${percentage}%` },
  { key: 'grade', header: 'Grade' },
]

export default function PublishedResultsTable({ data }) {
  return (
    <DataTable caption="Published examination results"
      rows={data.map((result, index) => ({ ...result, rowKey: index }))}
      columns={columns} getRowId={(row) => row.rowKey} emptyTitle="No published results"
      emptyDescription="Published examination results will appear here." />
  )
}
