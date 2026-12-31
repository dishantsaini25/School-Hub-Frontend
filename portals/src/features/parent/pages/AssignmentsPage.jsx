import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { getChildAssignments } from '../api.js'
import StatusLabel from '../components/StatusLabel.jsx'
import ChildAcademicPage from '../components/ChildAcademicPage.jsx'

function Assignments({ rows }) {
  if (!rows.length) return <EmptyState title="No published assignments" description="Published assignments will appear here." />

  return (
    <ul className="grid gap-4 lg:grid-cols-2">
      {rows.map(({ id, title, description, dueDate, maxMarks, submission }) => (
        <li key={id} className="min-w-0 space-y-3 break-words rounded-card border border-silver-linen bg-porcelain p-4">
          <h3 className="text-lg font-semibold">{title}</h3>
          <p className="whitespace-pre-wrap">{description}</p>
          <dl className="grid gap-2 sm:grid-cols-2">
            <div><dt className="text-sm text-accessible-muted">Due date</dt><dd>{dueDate}</dd></div>
            <div><dt className="text-sm text-accessible-muted">Submission</dt>
              <dd><StatusLabel tone={submission ? submission.isLate ? 'warning' : 'positive' : 'neutral'}>
                {submission ? submission.isLate ? 'Submitted late' : 'Submitted' : 'Not submitted'}
              </StatusLabel></dd>
            </div>
            <div><dt className="text-sm text-accessible-muted">Maximum marks</dt><dd>{maxMarks}</dd></div>
            {submission && (
              <div><dt className="text-sm text-accessible-muted">Marks</dt>
                <dd>{submission.marks === null ? 'Not graded' : `${submission.marks} / ${maxMarks}`}</dd>
              </div>
            )}
          </dl>
          {submission?.feedback && (
            <div><h4 className="font-semibold">Teacher feedback</h4>
              <p className="whitespace-pre-wrap">{submission.feedback}</p>
            </div>
          )}
        </li>
      ))}
    </ul>
  )
}

export default function AssignmentsPage() {
  return <ChildAcademicPage title="Assignments" load={getChildAssignments}>
    {(rows) => <Assignments rows={rows} />}
  </ChildAcademicPage>
}
