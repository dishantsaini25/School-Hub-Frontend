import { useState } from 'react'
import { DashboardCard } from '../../../shared/components/ui/DashboardCard.jsx'
import { DataTable } from '../../../shared/components/ui/DataTable.jsx'
import { Input } from '../../../shared/components/ui/Input.jsx'
import { Pagination } from '../../../shared/components/ui/Pagination.jsx'
import { Select } from '../../../shared/components/ui/Select.jsx'
import { attendanceStatuses } from '../academicData.js'
import { getChildAttendance } from '../api.js'
import { attendancePage } from '../attendanceView.js'
import { Button } from '../../../shared/components/ui/Button.jsx'
import StatusLabel from '../components/StatusLabel.jsx'
import ChildAcademicPage from '../components/ChildAcademicPage.jsx'

const labels = { present: 'Present', absent: 'Absent', late: 'Late', leave: 'Leave' }
const tones = { present: 'positive', absent: 'negative', late: 'warning', leave: 'neutral' }
const initialFilters = { from: '', to: '', status: '', page: 1 }
const statuses = [
  { value: '', label: 'All statuses' },
  ...attendanceStatuses.map((value) => ({ value, label: labels[value] })),
]
const columns = [
  { key: 'date', header: 'Date', rowHeader: true },
  { key: 'period', header: 'Period', render: ({ period }) => period === 0 ? 'Daily' : period },
  { key: 'status', header: 'Status', render: ({ status }) => <StatusLabel tone={tones[status]}>{labels[status]}</StatusLabel> },
]

function AttendanceRecords({ data }) {
  const [filters, setFilters] = useState(initialFilters)
  const { from, to, status, page } = filters
  const invalidRange = from && to && from > to
  const { rows, pagination } = attendancePage(data.records, { from, to, status, page })

  function filter(field, value) {
    setFilters((previous) => ({ ...previous, [field]: value, page: 1 }))
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <DashboardCard title="Recorded days" value={data.days}
          description="Uses daily attendance records for the current academic session." />
        <DashboardCard title="Overall daily attendance"
          value={data.percentage === null ? 'Unavailable' : `${data.percentage}%`}
          description={data.percentage === null ? 'No daily records are available.' : 'Present and late count as attended.'} />
      </div>
      <p className="text-sm text-accessible-muted">Filters affect the records below. The overall summary stays the same.</p>
      <fieldset className="grid min-w-0 gap-3 rounded-card border border-silver-linen p-3 sm:grid-cols-2 xl:grid-cols-4">
        <legend className="px-2 text-sm font-semibold">Filter attendance records</legend>
        <Input type="date" label="From date" value={from} onChange={(event) => filter('from', event.target.value)} />
        <Input type="date" label="To date" value={to} onChange={(event) => filter('to', event.target.value)}
          error={invalidRange ? 'Enter an end date on or after the start date.' : undefined} />
        <Select label="Status" options={statuses} value={status} onChange={(event) => filter('status', event.target.value)} />
        <Button variant="outline" className="self-end" disabled={!from && !to && !status}
          onClick={() => setFilters(initialFilters)}>Clear filters</Button>
      </fieldset>
      <DataTable caption="Attendance records" rows={rows} columns={columns} getRowId={(row) => row._id}
        emptyTitle={data.records.length ? 'No matching records' : 'No attendance records'}
        emptyDescription={data.records.length ? 'Try changing the date range or status.' : 'Attendance records will appear here when available.'} />
      {pagination.totalPages > 1 && (
        <Pagination label="Attendance pages" showPageJump pagination={pagination}
          onPageChange={(nextPage) => setFilters((previous) => ({ ...previous, page: nextPage }))} />
      )}
    </div>
  )
}

export default function AttendancePage() {
  return (
    <ChildAcademicPage title="Attendance" load={getChildAttendance}>
      {(data, revision) => <AttendanceRecords key={revision} data={data} />}
    </ChildAcademicPage>
  )
}
