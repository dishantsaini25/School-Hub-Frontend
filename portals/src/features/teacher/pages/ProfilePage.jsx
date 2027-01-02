import { useCallback } from 'react'
import { useSelector } from 'react-redux'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import TeacherReadError from '../components/TeacherReadError.jsx'
import { readTeacherProfile } from '../profile-api.js'
import { useTeacherRead } from '../useTeacherRead.js'

const fields = [['Name', 'name'], ['Role', 'role'], ['Email', 'email'], ['Code', 'code'], ['Phone', 'phone']]

function TeacherProfile({ actorId }) {
  const read = useCallback((signal) => readTeacherProfile(actorId, signal), [actorId])
  const profile = useTeacherRead(read)
  if (profile.status === 'loading') return <LoadingState label="Loading profile…" />
  if (profile.status === 'error') return <TeacherReadError resource="profile" error={profile.error}
    onRetry={profile.retry} retryLabel="Retry profile" />

  return <div className="rounded-card border border-silver-linen bg-porcelain px-4 pt-4 sm:px-6">
    <h2 className="text-lg font-semibold text-royal-midnight">Account details</h2>
    <dl className="divide-y divide-silver-linen">
      {fields.filter(([, key]) => profile.data[key] !== undefined).map(([label, key]) => (
        <div key={key} className="grid gap-1 py-4 sm:grid-cols-[6rem_minmax(0,1fr)]">
          <dt className="text-sm text-accessible-muted">{label}</dt>
          <dd className={'font-medium [overflow-wrap:anywhere]' + (key === 'role' ? ' capitalize' : '')}>
            {profile.data[key]}
          </dd>
        </div>
      ))}
    </dl>
  </div>
}

export default function ProfilePage() {
  const actorId = useSelector(({ auth }) => auth.status === 'authenticated' && auth.user?.role === 'teacher'
    ? auth.user.id : null)

  return (
    <section aria-labelledby="teacher-profile-heading" className="min-w-0 max-w-xl space-y-6">
      <h1 id="teacher-profile-heading" className="text-2xl font-semibold text-royal-midnight sm:text-3xl">Profile</h1>
      {actorId ? <TeacherProfile key={actorId} actorId={actorId} />
        : <TeacherReadError resource="profile" error={{ code: 'UNAUTHORIZED' }} />}
    </section>
  )
}
