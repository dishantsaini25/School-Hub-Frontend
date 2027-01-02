import { useSelector } from 'react-redux'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { selectParentSession } from '../childSlice.js'

export default function ProfilePage() {
  const parent = useSelector((state) => selectParentSession(state) ? state.auth.user : null)

  return (
    <section aria-labelledby="parent-profile-heading" className="min-w-0 max-w-xl space-y-6">
      <h1 id="parent-profile-heading" className="text-2xl font-semibold text-royal-midnight sm:text-3xl">
        Parent profile
      </h1>
      {parent ? (
        <div className="rounded-card border border-silver-linen bg-porcelain px-4 pt-4 sm:px-6">
          <h2 className="text-lg font-semibold text-royal-midnight">Account details</h2>
          <dl className="divide-y divide-silver-linen">
            <div className="grid gap-1 py-4 sm:grid-cols-[6rem_minmax(0,1fr)]">
              <dt className="text-sm text-accessible-muted">Name</dt>
              <dd className="min-w-0 font-medium [overflow-wrap:anywhere]">{parent.name.trim() || 'Not available'}</dd>
            </div>
            <div className="grid gap-1 py-4 sm:grid-cols-[6rem_minmax(0,1fr)]">
              <dt className="text-sm text-accessible-muted">Role</dt>
              <dd className="font-medium capitalize">{parent.role}</dd>
            </div>
          </dl>
        </div>
      ) : <EmptyState title="Profile unavailable" description="Sign in with your Parent account to see your details." />}
    </section>
  )
}
