const ignoredCodes = new Set(['CANCELLED', 'STALE_SESSION'])

export async function readStudentDashboard({ signal, isCurrent, request }) {
  const isObsolete = () => Boolean(signal?.aborted) || !isCurrent()
  if (isObsolete()) return { type: 'ignored' }

  try {
    const dashboard = await request({ signal })
    if (isObsolete()) return { type: 'ignored' }
    return { type: 'success', dashboard }
  } catch (error) {
    if (isObsolete() || ignoredCodes.has(error?.code)) return { type: 'ignored' }
    return { type: 'error', error }
  }
}
