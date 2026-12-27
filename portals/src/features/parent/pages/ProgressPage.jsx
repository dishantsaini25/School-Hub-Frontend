import { Link } from 'react-router-dom'
import { DataTable } from '../../../shared/components/ui/DataTable.jsx'
import { getChildProgress } from '../api.js'
import ChildAcademicPage from '../components/ChildAcademicPage.jsx'
import PublishedResultsTable from '../components/PublishedResultsTable.jsx'

const attendanceColumns = [
  { key: 'month', header: 'Month', rowHeader: true },
  { key: 'percentage', header: 'Attendance', render: ({ percentage }) => `${percentage}%` },
]

function Progress({ data }) {
  return (
    <div className="min-w-0 space-y-5">
      <nav aria-label="Related academic views" className="flex flex-wrap gap-x-5 gap-y-2">
        <Link className="font-semibold text-scholar-teal underline" to="/parent/attendance">Attendance</Link>
        <Link className="font-semibold text-scholar-teal underline" to="/parent/timetable">Timetable</Link>
        <Link className="font-semibold text-scholar-teal underline" to="/parent/results">Results</Link>
      </nav>
      <section className="space-y-2">
        <h3 className="text-lg font-semibold">Monthly attendance</h3>
        <DataTable caption="Monthly attendance" columns={attendanceColumns} rows={data.monthly}
          getRowId={(row) => row.month} emptyTitle="No monthly attendance"
          emptyDescription="Monthly attendance appears when daily records are available." />
      </section>
      <section className="space-y-2">
        <h3 className="text-lg font-semibold">Published marks by subject</h3>
        <PublishedResultsTable data={data.results.toSorted((a, b) =>
          (a.subject ?? '').localeCompare(b.subject ?? '') || a.date.localeCompare(b.date),
        )} />
      </section>
    </div>
  )
}

export default function ProgressPage() {
  return <ChildAcademicPage title="Academic Progress" load={getChildProgress}>
    {(data) => <Progress data={data} />}
  </ChildAcademicPage>
}
