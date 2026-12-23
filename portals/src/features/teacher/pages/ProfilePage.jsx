import { useSelector } from 'react-redux'

export default function ProfilePage() {
  const { name, role } = useSelector((state) => state.auth.user)

  return (
    <section aria-labelledby="teacher-profile-heading" className="max-w-xl space-y-6">
      <h1 id="teacher-profile-heading" className="text-3xl font-semibold">Profile</h1>
      <dl className="space-y-5 rounded-card border border-silver-linen bg-porcelain p-5">
        <div>
          <dt className="text-sm text-accessible-muted">Name</dt>
          <dd className="break-words font-medium">{name}</dd>
        </div>
        <div>
          <dt className="text-sm text-accessible-muted">Role</dt>
          <dd className="font-medium capitalize">{role}</dd>
        </div>
      </dl>
    </section>
  )
}
