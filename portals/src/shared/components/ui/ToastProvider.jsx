import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ToastContext } from '../../hooks/useToast.js'
import { Button } from './Button.jsx'

const variants = {
  success: { Icon: CircleCheck, label: 'Success', color: 'text-success' },
  error: { Icon: CircleAlert, label: 'Error', color: 'text-error' },
  warning: { Icon: TriangleAlert, label: 'Warning', color: 'text-warning' },
  info: { Icon: Info, label: 'Information', color: 'text-information' },
}
const queueLimit = 4
const defaultDuration = 5000

function ToastNotice({ notice, dismiss }) {
  const { id, message, variant, duration } = notice
  const { Icon, label, color } = variants[variant]

  useEffect(() => {
    if (duration === null) return
    const timer = globalThis.setTimeout(() => dismiss(id), duration)
    return () => globalThis.clearTimeout(timer)
  }, [id, duration, dismiss])

  return (
    <li className="pointer-events-auto flex items-start gap-3 rounded-card border border-silver-linen bg-porcelain p-3 shadow-sm">
      <Icon aria-hidden="true" className={`mt-1 size-5 shrink-0 ${color}`} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{label}</p>
        <p className="break-words text-sm">{message}</p>
      </div>
      <Button variant="ghost" aria-label={`Dismiss ${label.toLowerCase()} notification`}
        onClick={() => dismiss(id)} leadingIcon={<X className="size-4" />}
      />
    </li>
  )
}

export function ToastProvider({ children }) {
  const [notices, setNotices] = useState([])
  const nextId = useRef(0)

  const dismiss = useCallback((id) => {
    setNotices((current) => current.filter((notice) => notice.id !== id))
  }, [])

  const notify = useCallback(({ variant = 'info', message, duration = defaultDuration }) => {
    if (typeof message !== 'string' || !message.trim()) {
      throw new TypeError('A notification requires a user-facing message.')
    }
    if (!Object.hasOwn(variants, variant)) throw new TypeError('Unknown notification variant.')
    const id = ++nextId.current
    const timeout = duration === null || (Number.isFinite(duration) && duration > 0) ? duration : defaultDuration
    setNotices((current) => [...current, { id, message, variant, duration: timeout }].slice(-queueLimit))
    return id
  }, [])
  const controls = useMemo(() => ({ notify, dismiss }), [notify, dismiss])

  return (
    <ToastContext.Provider value={controls}>
      {children}
      <div role="status" aria-live="polite" aria-atomic="false" className="sr-only">
        {notices.filter(({ variant }) => variant !== 'error').map(({ id, variant, message }) => (
          <p key={id}>{variants[variant].label}: {message}</p>
        ))}
      </div>
      <div role="alert" aria-live="assertive" aria-atomic="false" className="sr-only">
        {notices.filter(({ variant }) => variant === 'error').map(({ id, message }) => <p key={id}>Error: {message}</p>)}
      </div>
      {notices.length > 0 && (
        <ul aria-label="Notifications" className="pointer-events-none fixed inset-x-4 bottom-4 z-20 max-h-[70dvh] space-y-2 overflow-y-auto sm:left-auto sm:w-96">
          {notices.map((notice) => <ToastNotice key={notice.id} notice={notice} dismiss={dismiss} />)}
        </ul>
      )}
    </ToastContext.Provider>
  )
}
