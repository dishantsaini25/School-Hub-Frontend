import { useEffect, useState } from 'react'
import { useSelector } from 'react-redux'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { DashboardCard } from '../../../shared/components/ui/DashboardCard.jsx'
import { Select } from '../../../shared/components/ui/Select.jsx'
import { getStudentAcademics, getStudentResources } from '../api.js'
import SessionFilter from '../SessionFilter.jsx'
import { attendanceSummary } from '../academicContract.js'

const statusLabels = { present: 'Present', late: 'Late', absent: 'Absent', leave: 'Leave' }
const cardClass = 'min-w-0 space-y-2 break-words rounded-card border border-silver-linen bg-porcelain p-4'

function AttendanceView({ data }) {
  const [month, setMonth] = useState('')
  const months = [...new Set(data.records.map(({ date }) => date.slice(0, 7)))]
  const records = month ? data.records.filter(({ date }) => date.startsWith(month)) : data.records
  const { days, attended, percentage } = month ? attendanceSummary(records) : data.summary

  if (!data.records.length) return <EmptyState title="No attendance records" description="Recorded attendance will appear here." />
  return (
    <div className="space-y-4">
      <Select label="Month" value={month} onChange={(event) => setMonth(event.target.value)}
        options={[{ value: '', label: 'All months' }, ...months.map((value) => ({ value, label: value }))]} />
      <div className="grid gap-3 sm:grid-cols-2">
        <DashboardCard title="Daily attendance" value={percentage === null ? 'No daily records' : `${percentage}%`}
          description={days ? `${attended} of ${days} recorded days attended` : 'Period records are excluded from the daily percentage.'} />
        <DashboardCard title="Recorded days" value={days} />
      </div>
      <div className={cardClass}>
        <h2 className="text-lg font-semibold">Attendance records</h2>
        <table className="w-full text-left text-sm">
          <thead><tr><th scope="col">Date</th><th scope="col">Session</th><th scope="col">Status</th></tr></thead>
          <tbody>
            {records.map(({ _id, date, period, status }) => (
              <tr key={_id} className="border-t border-silver-linen">
                <td className="py-2"><time dateTime={date}>{date}</time></td>
                <td>{period === 0 ? 'Daily' : `Period ${period}`}</td>
                <td>{statusLabels[status]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function TimetableView({ data }) {
  if (!data.length) return <EmptyState title="No timetable entries" description="Your section has no scheduled periods." />
  const days = [...new Set(data.map(({ day }) => day))]
  return (
    <div className="space-y-4">
      {days.map((day) => (
        <section key={day} aria-label={`Day ${day}`} className="space-y-2">
          <h2 className="text-xl font-semibold">Day {day}</h2>
          <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {data.filter((entry) => entry.day === day).map(({ _id, period, subject, teacher, room }) => (
              <li key={_id} className={cardClass}>
                <h3 className="font-semibold">Period {period} · {subject ?? 'Subject unavailable'}</h3>
                <p>Teacher: {teacher ?? 'Unavailable'}</p>
                <p>Room: {room}</p>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  )
}

function ExamsView({ data }) {
  if (!data.length) return <EmptyState title="No examinations" description="Examinations for your section will appear here." />
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {data.map(({ _id, name, subject, date, maxMarks, published }) => (
        <article key={_id} className={cardClass}>
          <h2 className="text-lg font-semibold">{name}</h2>
          <p>{subject ?? 'Subject unavailable'} · <time dateTime={date}>{date}</time></p>
          <p>Maximum marks: {maxMarks}</p>
          <p>{published ? 'Results published' : 'Results pending'}</p>
        </article>
      ))}
    </div>
  )
}

function ResultsView({ data }) {
  const [exam, setExam] = useState('')
  if (!data.length) return <EmptyState title="No published results" description="Your marks will appear when results are published." />
  const names = [...new Set(data.map(({ name }) => name))].sort()
  return (
    <div className="space-y-4">
      <Select label="Examination" value={exam} onChange={(event) => setExam(event.target.value)}
        options={[{ value: '', label: 'All examinations' }, ...names.map((name) => ({ value: name, label: name }))]} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {data.map(({ name, subject, date, maxMarks, isAbsent, marksObtained, percentage, grade }, index) =>
          (!exam || exam === name) && (
            <article key={index} className={cardClass}>
              <h2 className="text-lg font-semibold">{name}</h2>
              <p>{subject ?? 'Subject unavailable'} · <time dateTime={date}>{date}</time></p>
              {isAbsent ? <p>Absent · Maximum marks: {maxMarks}</p> :
                <p>Marks: {marksObtained}/{maxMarks} · {percentage}% · Grade {grade}</p>}
            </article>
          ))}
      </div>
    </div>
  )
}

function TeachersView({ data }) {
  if (!data.length) return <EmptyState title="No teachers listed" description="Teachers allocated to your section will appear here." />
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {data.map(({ id, name, subjects }) => (
        <li key={id} className={cardClass}>
          <h2 className="text-lg font-semibold">{name}</h2>
          <p>{subjects.length ? subjects.join(', ') : 'Subject unavailable'}</p>
        </li>
      ))}
    </ul>
  )
}

function ResourcesView({ data }) {
  if (!data.length) return <EmptyState title="No resources available" description="Resources for this section and session will appear here." />
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {data.map(({ _id, title, description, subject, link }) => (
        <li key={_id} className={cardClass}>
          <h2 className="text-lg font-semibold">{title}</h2>
          {subject && <p className="text-sm font-medium">{subject}</p>}
          <p className="whitespace-pre-wrap text-sm text-accessible-muted">{description}</p>
          {link && <a href={link} target="_blank" rel="noopener noreferrer"
            className="portal-button inline-flex" aria-label={`Open ${title} (new tab)`}>Open resource (new tab)</a>}
        </li>
      ))}
    </ul>
  )
}

const views = {
  attendance: { title: 'Attendance', View: AttendanceView },
  timetable: { title: 'Timetable', View: TimetableView },
  exams: { title: 'Examinations', View: ExamsView },
  results: { title: 'Results', View: ResultsView },
  teachers: { title: 'My Teachers', View: TeachersView },
  resources: { title: 'Resources', View: ResourcesView },
}

function AcademicRead({ kind, studentId, sessionId }) {
  const { title, View } = views[kind]
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState(null)
  const result = settled?.attempt === attempt ? settled : null
  const retry = () => setAttempt((value) => value + 1)

  useEffect(() => {
    const controller = new AbortController()
    const request = kind === 'resources'
      ? getStudentResources(studentId, controller.signal, sessionId)
      : getStudentAcademics(kind, studentId, controller.signal, sessionId)
    request.then(
      (data) => { if (!controller.signal.aborted) setSettled({ attempt, data }) },
      (error) => { if (!controller.signal.aborted) setSettled({ attempt, error }) },
    )
    return () => controller.abort()
  }, [attempt, kind, studentId, sessionId])

  return (
    <section className="min-w-0 space-y-4">
      {!result && <LoadingState page label={`Loading ${title.toLowerCase()}…`} />}
      {result?.error && (
        <ErrorState title={`Unable to load ${title.toLowerCase()}`}
          message={result.error.code === 'NOT_FOUND'
            ? sessionId ? 'Your enrollment for this session is unavailable.' : 'Your current academic enrollment is unavailable.'
            : result.error.message}
          onRetry={retry} />
      )}
      {result?.data && <View data={result.data} />}
    </section>
  )
}

export default function AcademicsPage({ kind }) {
  const studentId = useSelector((state) => state.auth.user.id)
  return <AcademicSessionPage key={`${studentId}/${kind}`} kind={kind} studentId={studentId} />
}

function AcademicSessionPage({ kind, studentId }) {
  const [sessionId, setSessionId] = useState('')
  return (
    <div className="min-w-0 max-w-7xl space-y-4">
      <h1 className="text-2xl font-semibold sm:text-3xl">{views[kind].title}</h1>
      <SessionFilter sessionId={sessionId} onChange={setSessionId} />
      <AcademicRead key={sessionId} studentId={studentId} kind={kind} sessionId={sessionId} />
    </div>
  )
}
