import { Ellipsis, LoaderCircle } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'

function Action({ action, subject, iconOnly, describedBy, onSelect }) {
  const { label, ariaLabel = `${label} for ${subject}`, icon: Icon, disabled, pending, destructive } = action
  return (
    <button type="button" aria-label={ariaLabel} aria-describedby={describedBy} aria-busy={pending || undefined}
      disabled={disabled || pending} onClick={onSelect}
      className={`${iconOnly ? 'portal-icon-action' : 'portal-disclosure-action'}${destructive ? ' text-error' : ''}`}>
      {pending ? <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" /> :
        Icon && <Icon aria-hidden="true" className="size-4" />}
      {!iconOnly && label}
    </button>
  )
}

function IconAction({ action, subject }) {
  const id = useId()
  const target = useRef(null)
  const tooltip = useRef(null)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const visible = (hovered || focused) && !dismissed

  useEffect(() => {
    if (!visible) return
    const anchor = target.current
    const tip = tooltip.current
    tip.showPopover()
    function position() {
      const bounds = anchor.getBoundingClientRect()
      const root = document.documentElement
      const { width, height } = tip.getBoundingClientRect()
      const left = Math.max(4, Math.min(bounds.right - width, root.clientWidth - width - 4))
      const top = bounds.top >= height + 4 ? bounds.top - height : bounds.bottom
      tip.style.left = left + 'px'
      tip.style.top = top + 'px'
    }
    function dismiss(event) {
      if (event.key !== 'Escape') return
      setDismissed(true)
      if (anchor.contains(document.activeElement)) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    position()
    globalThis.addEventListener('scroll', position, true)
    globalThis.addEventListener('resize', position)
    document.addEventListener('keydown', dismiss, true)
    return () => {
      if (tip.matches(':popover-open')) tip.hidePopover()
      globalThis.removeEventListener('scroll', position, true)
      globalThis.removeEventListener('resize', position)
      document.removeEventListener('keydown', dismiss, true)
    }
  }, [visible])

  return (
    <span ref={target} className="relative inline-flex"
      onPointerEnter={(event) => {
        if (event.pointerType !== 'touch') {
          if (!focused) setDismissed(false)
          setHovered(true)
        }
      }}
      onPointerLeave={() => setHovered(false)}
      onFocus={(event) => {
        if (event.target.matches(':focus-visible')) {
          if (!hovered) setDismissed(false)
          setFocused(true)
        }
      }}
      onBlur={() => setFocused(false)}>
      <Action action={action} subject={subject} iconOnly describedBy={id}
        onSelect={(event) => { setDismissed(true); action.onAction(event.currentTarget) }} />
      <span id={id} ref={tooltip} role="tooltip" popover="manual"
        className="fixed inset-auto m-0 max-w-[calc(100vw-0.5rem)] whitespace-normal break-words rounded bg-royal-midnight px-2 py-1 text-xs text-porcelain">
        {action.label}
      </span>
    </span>
  )
}

export function RowActions({ subject, primary, secondary = [] }) {
  const id = useId()
  const panel = useRef(null)
  const trigger = useRef(null)

  function open() {
    const bounds = trigger.current.getBoundingClientRect()
    panel.current.style.right = `${Math.max(8, document.documentElement.clientWidth - bounds.right)}px`
    panel.current.style.bottom = 'auto'
    panel.current.style.top = `${bounds.bottom + 4}px`
    panel.current.style.maxHeight = `${Math.max(96, document.documentElement.clientHeight - bounds.bottom - 12)}px`
    panel.current.showPopover()
    if (panel.current.getBoundingClientRect().bottom > document.documentElement.clientHeight - 8) {
      panel.current.style.top = 'auto'
      panel.current.style.bottom = `${document.documentElement.clientHeight - bounds.top + 4}px`
      panel.current.style.maxHeight = `${Math.max(96, bounds.top - 12)}px`
    } else panel.current.style.bottom = 'auto'
    panel.current.querySelector('button:not(:disabled)')?.focus()
  }

  function navigate(event) {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End']
    if (!keys.includes(event.key)) return
    const buttons = [...panel.current.querySelectorAll('button:not(:disabled)')]
    if (!buttons.length) return
    event.preventDefault()
    const index = buttons.indexOf(document.activeElement)
    const next = keys.indexOf(event.key)
    const positions = [(index + 1) % buttons.length, index <= 0 ? buttons.length - 1 : index - 1, 0, buttons.length - 1]
    buttons[positions[next]].focus()
  }

  return (
    <div className="flex items-center gap-1 whitespace-nowrap">
      {primary.map((action) => <IconAction key={action.label} action={action} subject={subject} />)}
      {secondary.length > 0 && <>
        <button type="button" ref={trigger} aria-label={`More actions for ${subject}`}
          aria-controls={id} aria-expanded={false}
          onKeyDown={(event) => { if (event.key === 'ArrowDown') { event.preventDefault(); if (!panel.current.matches(':popover-open')) open() } }} className="portal-icon-action"
          onClick={() => panel.current.matches(':popover-open') ? panel.current.hidePopover() : open()}>
          <Ellipsis aria-hidden="true" className="size-4" />
        </button>
        <div ref={panel} id={id} popover="auto" role="group" aria-label={`More actions for ${subject}`}
          onKeyDown={navigate}
          onToggle={(event) => trigger.current?.setAttribute('aria-expanded', String(event.newState === 'open'))}
          className="fixed inset-auto z-10 m-0 max-w-[calc(100vw-1rem)] min-w-40 overflow-auto rounded-control border border-silver-linen bg-porcelain p-1 text-sm shadow-md">
          {secondary.map((action) => (
            <Action key={action.label} action={action} subject={subject} onSelect={() => {
              panel.current.hidePopover()
              trigger.current.focus()
              action.onAction(trigger.current)
            }} />
          ))}
        </div>
      </>}
    </div>
  )
}
