import { DataTable } from '../../../shared/components/ui/DataTable.jsx'
import { getChildResults } from '../api.js'
import ChildAcademicPage from '../components/ChildAcademicPage.jsx'

const columns = [
  { key: 'name', header: 'Exam', rowHeader: true },
  { key: 'subject', header: 'Subject', render: ({ subject }) => subject ?? 'Unavailable' },
  { key: 'date', header: 'Date' },
  {
    key: 'marks', header: 'Marks',
    render: ({ isAbsent, marksObtained, maxMarks }) =>
      isAbsent ? `Absent · max ${maxMarks}` : `${marksObtained} / ${maxMarks}`,
  },
  { key: 'percentage', header: 'Percentage', render: ({ percentage }) => `${percentage}%` },
  { key: 'grade', header: 'Grade' },
]

export default function ResultsPage() {
  return (
    <ChildAcademicPage title="Results" load={getChildResults}>
      {(data) => (
        <DataTable caption="Published examination results"
          rows={data.map((result, index) => ({ ...result, rowKey: index }))}
          columns={columns} getRowId={(row) => row.rowKey} emptyTitle="No published results"
          emptyDescription="Published examination results will appear here." />
      )}
    </ChildAcademicPage>
  )
}
