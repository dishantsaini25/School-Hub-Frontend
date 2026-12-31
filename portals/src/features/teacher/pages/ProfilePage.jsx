import { useSelector } from 'react-redux'

export default function ProfilePage() {
  const { name, role } = useSelector((state) => state.auth.user)

  return (
    <section aria-labelledby="teacher-profile-heading" className="min-w-0 max-w-xl space-y-6">
      <h1 id="teacher-profile-heading" className="text-2xl font-semibold text-royal-midnight sm:text-3xl">Profile</h1>
      <div className="rounded-card border border-silver-linen bg-porcelain px-4 pt-4 sm:px-6">
        <h2 className="text-lg font-semibold text-royal-midnight">Account details</h2>
        <dl className="divide-y divide-silver-linen">
          <div className="grid gap-1 py-4 sm:grid-cols-[6rem_minmax(0,1fr)]">
            <dt className="text-sm text-accessible-muted">Name</dt>
            <dd className="font-medium [overflow-wrap:anywhere]">{name}</dd>
          </div>
          <div className="grid gap-1 py-4 sm:grid-cols-[6rem_minmax(0,1fr)]">
            <dt className="text-sm text-accessible-muted">Role</dt>
            <dd className="font-medium capitalize">{role}</dd>
          </div>
        </dl>
      </div>
    </section>
  )
}
