import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { navigationGroups } from '../../config/navigation.js'

function NavigationLink({ to, label, icon: Icon, collapsed, onNavigate }) {
  return (
    <NavLink
      end to={to} onClick={onNavigate} aria-label={label}
      className={({ isActive }) => `relative flex min-h-11 items-center rounded-lg text-sm font-medium ${
        collapsed ? 'justify-center' : 'gap-3 px-3'
      } ${isActive ? 'bg-scholar-teal text-porcelain' : 'hover:bg-ivory-mist'}`}
    >
      <Icon aria-hidden="true" className="size-5 shrink-0" />
      {!collapsed && <span>{label}</span>}
    </NavLink>
  )
}

function NavigationGroups({ section, collapsed, onNavigate }) {
  return navigationGroups(section).map(({ label, links }) => (
    <div key={label} className="space-y-0.5 border-b border-silver-linen pb-2 last:border-0">
      {!collapsed && <p className="px-3 pt-2 text-xs font-semibold text-accessible-muted">{label}</p>}
      {links.map((link) => <NavigationLink key={link.to} {...link} collapsed={collapsed} onNavigate={onNavigate} />)}
    </div>
  ))
}

export default function Sidebar({ section, open, collapsed, onDismiss, onToggleCollapse }) {
  const [preview, setPreview] = useState(false)
  const hovered = useRef(false)
  const focused = useRef(false)
  const expanded = !collapsed || preview
  const drawerRef = useRef(null)
  const closeRef = useRef(null)
  const collapseRef = useRef(null)
  const focusDesktop = useRef(false)
  const dismissOnDesktop = useEffectEvent(() => {
    if (open) {
      focusDesktop.current = true
      onDismiss()
    }
  })

  useEffect(() => {
    const desktop = globalThis.matchMedia('(min-width: 48rem)')
    const onBreakpointChange = (event) => {
      if (event.matches) dismissOnDesktop()
    }
    desktop.addEventListener('change', onBreakpointChange)
    return () => desktop.removeEventListener('change', onBreakpointChange)
  }, [])

  useEffect(() => {
    const drawer = drawerRef.current
    if (open && !drawer.open) {
      drawer.showModal()
      closeRef.current.focus()
    }
    if (!open && drawer.open) {
      drawer.close()
      if (focusDesktop.current) {
        focusDesktop.current = false
        collapseRef.current.focus()
      }
    }
  }, [open])

  return (
    <>
      <aside className="relative hidden border-r border-silver-linen bg-porcelain md:block">
        <div className={`absolute inset-y-0 left-0 z-20 flex flex-col border-r border-silver-linen bg-porcelain ${expanded ? 'w-[15.5rem] p-3' : 'w-[4.25rem] p-2'} ${collapsed && preview ? 'shadow-md' : ''}`}
          onPointerEnter={(event) => {
            hovered.current = event.pointerType === 'mouse'
            if (collapsed && hovered.current) setPreview(true)
          }}
          onPointerLeave={() => { hovered.current = false; if (!focused.current) setPreview(false) }}
          onFocus={(event) => {
            if (event.target !== collapseRef.current && event.target.matches(':focus-visible')) {
              focused.current = true
              if (collapsed) setPreview(true)
            }
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              focused.current = false
              if (!hovered.current) setPreview(false)
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && collapsed && preview) {
              event.stopPropagation()
              setPreview(false)
              collapseRef.current.focus()
            }
          }}>
          <button ref={collapseRef} type="button" onClick={() => { setPreview(false); onToggleCollapse() }}
            aria-controls="portal-desktop-navigation" aria-expanded={expanded}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="absolute top-[min(45dvh,50%)] -right-4 z-10 grid size-8 place-items-center rounded-full border border-silver-linen bg-porcelain text-royal-midnight shadow-sm hover:bg-ivory-mist focus-visible:z-20">
            {collapsed ? <ChevronRight aria-hidden="true" className="size-4" /> : <ChevronLeft aria-hidden="true" className="size-4" />}
          </button>
          <nav id="portal-desktop-navigation" className="min-h-0 flex-1 space-y-2 overflow-y-auto p-1"
            aria-label={`${section.label} navigation`}>
            <NavigationGroups section={section} collapsed={!expanded} onNavigate={() => setPreview(false)} />
          </nav>
        </div>
      </aside>
      <dialog
        ref={drawerRef} id="portal-mobile-navigation" aria-labelledby="portal-mobile-title"
        className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none bg-transparent backdrop:bg-royal-midnight/45 md:hidden"
        onClick={(event) => { if (event.target === event.currentTarget) onDismiss() }}
        onCancel={(event) => {
          event.preventDefault()
          onDismiss()
        }}
      >
        <div className="h-full w-60 max-w-[85vw] overflow-y-auto bg-porcelain p-4 text-ink-slate">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 id="portal-mobile-title" className="font-semibold">Navigation</h2>
            <button
              ref={closeRef} type="button" aria-label="Close navigation" onClick={onDismiss}
              className="grid min-h-11 min-w-11 place-items-center rounded-lg hover:bg-ivory-mist"
            >
              <X aria-hidden="true" className="size-5" />
            </button>
          </div>
          <nav className="space-y-1" aria-label={`${section.label} mobile navigation`}>
            <NavigationGroups section={section} onNavigate={onDismiss} />
          </nav>
        </div>
      </dialog>
    </>
  )
}
