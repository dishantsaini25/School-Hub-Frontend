import { useSelector } from 'react-redux'
import { Link } from 'react-router-dom'
import { navigation } from '../../config/navigation.js'

export default function ForbiddenPage() {
  const { status, user } = useSelector((state) => state.auth)
  const dashboard = status === 'authenticated' ? navigation[user?.role]?.dashboard : null

  return (
    <main className="mx-auto max-w-lg space-y-4 px-6 py-16">
      <h1 className="text-3xl font-semibold">Access denied</h1>
      <p>Your role does not have access to this page.</p>
      <Link className="portal-button" to={dashboard ?? '/'}>
        {dashboard ? 'Go to your dashboard' : 'Go to the portal'}
      </Link>
    </main>
  )
}
