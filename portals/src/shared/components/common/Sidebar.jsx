import { PanelLeftClose, PanelLeftOpen, X } from 'lucide-react'
import { useEffect, useEffectEvent, useRef } from 'react'
import { NavLink } from 'react-router-dom'

function NavigationLink({ to, label, icon: Icon, collapsed, onNavigate }) {
  return (
    <NavLink
      end to={to} onClick={onNavigate} aria-label={label}
      className={({ isActive }) => `group/route relative flex min-h-11 items-center rounded-lg text-sm font-medium ${
        collapsed ? 'justify-center' : 'gap-3 px-3'
      } ${isActive ? 'bg-scholar-teal text-porcelain' : 'hover:bg-ivory-mist'}`}
    >
      <Icon aria-hidden="true" className="size-5 shrink-0" />
      {collapsed ? (
        <span aria-hidden="true" className="pointer-events-none invisible absolute left-full z-10 ml-2 w-max max-w-[12rem] rounded-lg bg-royal-midnight px-3 py-2 text-porcelain group-hover/route:visible group-focus-visible/route:visible">
          {label}
        </span>
      ) : <span>{label}</span>}
    </NavLink>
  )
}

export default function Sidebar({ section, open, collapsed, onDismiss, onToggleCollapse }) {
  const drawerRef = useRef(null)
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
    if (open && !drawer.open) drawer.showModal()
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
      <aside className={`hidden border-r border-silver-linen bg-porcelain md:block ${collapsed ? 'p-2' : 'p-4'}`}>
        <button
          ref={collapseRef}
          className={`mb-4 flex min-h-11 min-w-11 items-center rounded-lg text-sm font-medium hover:bg-ivory-mist ${
            collapsed ? 'w-full justify-center' : 'gap-3 px-3'
          }`}
          type="button" onClick={onToggleCollapse}
          aria-controls="portal-desktop-navigation" aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <PanelLeftOpen aria-hidden="true" className="size-5" /> : (
            <><PanelLeftClose aria-hidden="true" className="size-5" /><span>Collapse sidebar</span></>
          )}
        </button>
        <nav id="portal-desktop-navigation" className="space-y-1" aria-label={`${section.label} navigation`}>
          {section.links.map((link) => (
            <NavigationLink key={link.to} {...link} collapsed={collapsed} />
          ))}
        </nav>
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
              type="button" aria-label="Close navigation" onClick={onDismiss}
              className="grid min-h-11 min-w-11 place-items-center rounded-lg hover:bg-ivory-mist"
            >
              <X aria-hidden="true" className="size-5" />
            </button>
          </div>
          <nav className="space-y-1" aria-label={`${section.label} mobile navigation`}>
            {section.links.map((link) => (
              <NavigationLink key={link.to} {...link} onNavigate={onDismiss} />
            ))}
          </nav>
        </div>
      </dialog>
    </>
  )
}
