import { useEffect, useState } from 'react'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { readCmsDetail } from './api.js'

export default function CmsDetail({ kind, id, archived }) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)
  const current = result?.attempt === attempt ? result : null
  const retry = () => setAttempt((value) => value + 1)

  useEffect(() => {
    const controller = new AbortController()
    readCmsDetail(kind, id, archived, controller.signal).then(
      (record) => {
        if (!controller.signal.aborted) setResult({ attempt, record })
      },
      (error) => {
        if (controller.signal.aborted) return
        setResult(error.status === 404 ? { attempt, record: null } : { attempt, error })
      },
    )
    return () => controller.abort()
  }, [kind, id, archived, attempt])

  if (!current) return <LoadingState label="Loading content details…" />
  if (current.error) return <ErrorState title="Content details unavailable" message={current.error.message} onRetry={retry} />
  if (current.record) return <ContentFields record={current.record} />
  return <EmptyState title="Record unavailable" description={archived
    ? 'The record is missing or is no longer archived. Refresh the collection to check its current state.'
    : 'The active record is no longer available.'} />
}

function ContentFields({ record }) {
  const { _id, title, body, slug, status, archived, archiveReason, date, imageId, createdAt, updatedAt } = record
  const fields = [
    ['Record ID', _id], ['Title', title], ['Content', body], ['Slug', slug],
    ['Publication', status === 'published' ? 'Published' : 'Draft'],
    ['Visibility', archived ? 'Archived' : 'Active'], ['Archive reason', archiveReason],
    ['Event date', date], ['Image record ID', imageId], ['Created (UTC)', createdAt], ['Updated (UTC)', updatedAt],
  ]
  return <dl className="space-y-3 wrap-anywhere">
    {fields.filter(([, value]) => value !== undefined).map(([label, value]) => (
      <div key={label}><dt className="font-semibold">{label}</dt><dd className="whitespace-pre-wrap">{value}</dd></div>
    ))}
  </dl>
}
