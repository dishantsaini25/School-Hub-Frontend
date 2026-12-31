import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { DataTable, RoutePills } from '../../../shared/components/ui/index.js'
import { getChildExams } from '../api.js'
import ChildAcademicPage from '../components/ChildAcademicPage.jsx'
import StatusLabel from '../components/StatusLabel.jsx'

const columns = [
  { key: 'name', header: 'Examination', rowHeader: true, render: ({ name }) => (
    <span className="block min-w-32 [overflow-wrap:anywhere]">{name}</span>
  ) },
  { key: 'subject', header: 'Subject', render: ({ subject }) => (
    <span className="[overflow-wrap:anywhere]">{subject ?? 'Subject unavailable'}</span>
  ) },
  { key: 'date', header: 'Date', render: ({ date }) => <time className="whitespace-nowrap" dateTime={date}>{date}</time> },
  { key: 'maxMarks', header: 'Maximum marks' },
  { key: 'published', header: 'Result publication', render: ({ published }) => (
    <StatusLabel tone={published ? 'positive' : 'neutral'}>
      {published ? 'Results published' : 'Results not published'}
    </StatusLabel>
  ) },
]

function Schedules({ exams }) {
  if (!exams.length) return <EmptyState title="No examinations scheduled" description="Examinations for this child’s section will appear here." />
  return <div className="min-w-0 space-y-3">
    <p className="text-sm text-accessible-muted">
      This schedule includes examinations before results are published. Use Results to check for your child’s individual marks.
    </p>
    {exams.some(({ published }) => published) &&
      <RoutePills label="Examination results" links={[{ to: '/parent/results', label: 'View Results' }]} />}
    <DataTable caption="Examination schedule" columns={columns} rows={exams} />
  </div>
}

export default function ExaminationsPage() {
  return <ChildAcademicPage title="Examinations" load={getChildExams}>
    {(data) => <Schedules exams={data} />}
  </ChildAcademicPage>
}
