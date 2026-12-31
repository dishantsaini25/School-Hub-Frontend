import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { getChildTimetable } from '../api.js'
import ChildAcademicPage from '../components/ChildAcademicPage.jsx'

const days = [1, 2, 3, 4, 5, 6]

function WeeklySchedule({ slots }) {
  if (!slots.length) return <EmptyState title="No timetable slots" description="Scheduled lessons will appear here." />

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {days.map((day) => {
        const lessons = slots.filter((slot) => slot.day === day).sort((a, b) => a.period - b.period)
        return (
          <section key={day} className="min-w-0 space-y-3 break-words rounded-card border border-silver-linen bg-porcelain p-4 shadow-sm">
            <h3 className="border-b border-silver-linen pb-2 text-lg font-semibold">Day {day}</h3>
            {lessons.length ? (
              <ul className="space-y-2">
                {lessons.map(({ _id, period, subject, teacher, room }) => (
                  <li key={_id} className="space-y-1 rounded-control bg-ivory-mist p-3">
                    <p className="font-semibold">Period {period} · {subject ?? 'Subject unavailable'}</p>
                    <p className="text-sm text-accessible-muted">{teacher ?? 'Teacher unavailable'} · {room}</p>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-accessible-muted">No lessons scheduled.</p>}
          </section>
        )
      })}
    </div>
  )
}

export default function TimetablePage() {
  return (
    <ChildAcademicPage title="Timetable" load={getChildTimetable}>
      {(data) => <WeeklySchedule slots={data} />}
    </ChildAcademicPage>
  )
}
