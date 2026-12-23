import { X } from 'lucide-react'
import { useEffect, useId, useRef } from 'react'
import { Button } from './Button.jsx'

export function Modal({
  open, onClose, title, description, children, footer, initialFocusRef,
  dismissOnEscape = true, dismissOnBackdrop = true,
}) {
  const dialogRef = useRef(null)
  const titleId = useId()
  const descriptionId = useId()

  useEffect(() => {
    if (!open) return
    const dialog = dialogRef.current
    dialog.showModal()
    initialFocusRef?.current?.focus()
    return () => { if (dialog.open) dialog.close() }
  }, [open, initialFocusRef])

  return (
    <dialog
      ref={dialogRef}
      data-portal-modal=""
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-card border border-silver-linen bg-porcelain p-0 text-ink-slate shadow-lg backdrop:bg-royal-midnight/50"
      onCancel={(event) => {
        event.preventDefault()
        if (dismissOnEscape) onClose()
      }}
      onClick={(event) => {
        if (dismissOnBackdrop && event.target === event.currentTarget) {
          const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
          if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) onClose()
        }
      }}
    >
      <div className="space-y-4 p-4 sm:p-6">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-2">
            <h2 id={titleId} className="text-xl font-semibold">{title}</h2>
            {description && <p id={descriptionId} className="text-sm text-accessible-muted">{description}</p>}
          </div>
          <Button variant="ghost" size="sm" className="shrink-0" aria-label="Close dialog" onClick={onClose}
            leadingIcon={<X className="size-5" />}
          />
        </div>
        {children}
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-silver-linen pt-4">{footer}</div>}
      </div>
    </dialog>
  )
}
