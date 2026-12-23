import { Link } from 'react-router-dom'

export default function NotFoundPage() {
  return (
    <main className="mx-auto max-w-lg space-y-4 px-6 py-16">
      <h1 className="text-3xl font-semibold">Page not found</h1>
      <p>Check the address or go back to the portal.</p>
      <Link className="portal-button" to="/">Go to the portal</Link>
    </main>
  )
}
