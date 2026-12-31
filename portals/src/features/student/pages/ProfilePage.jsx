import { useEffect, useState } from 'react'
import { useSelector } from 'react-redux'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { getStudentProfile } from '../api.js'

const ignored = (error) => ['CANCELLED', 'STALE_SESSION'].includes(error?.code)

function Detail({ label, value }) {
  return (
    <div className="min-w-0 space-y-1 rounded-control border border-silver-linen bg-porcelain p-4">
      <dt className="text-sm font-semibold text-accessible-muted">{label}</dt>
      <dd className="break-words font-medium">{value}</dd>
    </div>
  )
}

function StudentProfile({ studentId }) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState({ status: 'loading', profile: null, error: null })

  useEffect(() => {
    const controller = new AbortController()
    let current = true
    async function load() {
      setResult({ status: 'loading', profile: null, error: null })
      try {
        const profile = await getStudentProfile(studentId, { signal: controller.signal })
        if (current && !controller.signal.aborted) setResult({ status: 'success', profile, error: null })
      } catch (error) {
        if (current && !controller.signal.aborted && !ignored(error))
          setResult({ status: 'error', profile: null, error })
      }
    }
    void load()
    return () => { current = false; controller.abort() }
  }, [attempt, studentId])

  if (result.status === 'loading') return <LoadingState page label="Loading your profile…" />
  if (result.status === 'error') {
    const message = result.error.code === 'NOT_FOUND'
      ? 'Your student profile or current enrollment is unavailable.'
      : result.error.message
    return <ErrorState title="Unable to load your profile" message={message} onRetry={() => setAttempt((value) => value + 1)} />
  }
  if (!result.profile) return <EmptyState title="Profile unavailable" description="No verified student profile data is available." />

  const { student, enrollment, section } = result.profile
  return (
    <section className="min-w-0 max-w-7xl space-y-6" aria-labelledby="student-profile-heading">
      <header>
        <h1 id="student-profile-heading" className="text-2xl font-semibold sm:text-3xl">Student profile</h1>
        <p className="mt-2 text-accessible-muted">Verified personal and enrollment details.</p>
      </header>
      <section className="space-y-3" aria-labelledby="personal-details-heading">
        <h2 id="personal-details-heading" className="text-xl font-semibold">Personal details</h2>
        <dl className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Detail label="Name" value={student.name} />
          <Detail label="Email" value={student.email} />
          {student.code && <Detail label="Student code" value={student.code} />}
          {student.phone && <Detail label="Phone" value={student.phone} />}
        </dl>
      </section>
      <section className="space-y-3" aria-labelledby="academic-placement-heading">
        <h2 id="academic-placement-heading" className="text-xl font-semibold">Current academic placement</h2>
        <dl className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Detail label="Roll number" value={enrollment.rollNo} />
          <Detail label="Section" value={section.name} />
          <Detail label="Section capacity" value={section.capacity} />
        </dl>
      </section>
    </section>
  )
}

export default function ProfilePage() {
  const studentId = useSelector((state) => state.auth.user.id)
  return <StudentProfile key={studentId} studentId={studentId} />
}
