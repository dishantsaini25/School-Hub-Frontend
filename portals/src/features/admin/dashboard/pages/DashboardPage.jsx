import { useEffect, useState } from 'react'
import { useSelector } from 'react-redux'
import { EmptyState } from '../../../../shared/components/common/EmptyState.jsx'
import { ErrorState } from '../../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../../shared/components/common/LoadingState.jsx'
import { DashboardCard } from '../../../../shared/components/ui/DashboardCard.jsx'
import { getAdminDashboard } from '../api.js'

const activityTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function DashboardContent() {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller

    async function load() {
      // Let Strict Mode clean up the discarded effect before it issues a read.
      await Promise.resolve()
      if (signal.aborted) return
      try {
        const data = await getAdminDashboard(signal)
        if (!signal.aborted) setResult({ attempt, data })
      } catch (error) {
        if (signal.aborted || ['CANCELLED', 'STALE_SESSION', 'DISPLACED'].includes(error?.code)) return
        setResult({ attempt, error })
      }
    }

    void load()
    return () => controller.abort()
  }, [attempt])

  if (result?.attempt !== attempt) return <LoadingState label="Loading administrator dashboard…" />
  if (result.error) {
    return <ErrorState message={result.error.message} onRetry={() => setAttempt((current) => current + 1)} />
  }

  const { students, pending, unpaid, recent } = result.data
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <DashboardCard title="Active students" value={students} />
        <DashboardCard title="Submitted applications" value={pending} />
        <DashboardCard title="Unpaid invoices" value={unpaid} />
      </div>
      <section aria-labelledby="admin-activity-heading" className="min-w-0 space-y-3">
        <h2 id="admin-activity-heading" className="text-xl font-semibold">Recent activity</h2>
        {recent.length === 0 ? (
          <EmptyState title="No recent activity" />
        ) : (
          <ol className="divide-y divide-silver-linen rounded-card border border-silver-linen bg-porcelain">
            {recent.map(({ _id, actorLabel, action, target, createdAt }) => (
              <li key={_id} className="p-4 [overflow-wrap:anywhere]">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <p className="font-semibold">{actorLabel}</p>
                  <time className="text-sm text-accessible-muted" dateTime={createdAt}>
                    {activityTime.format(new Date(createdAt))}
                  </time>
                </div>
                <p>{action}</p>
                {target !== null && target !== '' && <p className="text-sm text-accessible-muted">Target: {target}</p>}
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  )
}

export default function DashboardPage() {
  const { id, name } = useSelector((state) => state.auth.user)

  return (
    <section className="min-w-0 max-w-6xl space-y-6 break-words">
      <h1 className="text-3xl font-semibold">Administrator dashboard</h1>
      <p className="text-lg">Welcome, {name}.</p>
      <DashboardContent key={id} />
    </section>
  )
}
