import { ChevronDown, GraduationCap, KeyRound, LogOut, Menu, UserRound } from 'lucide-react'
import { useRef } from 'react'

export default function Header({ name, role, sidebarOpen, onToggleMenu, onLogout, onChangePassword, onEmailChange, onLogoutAll }) {
  const trigger = useRef(null)
  const panel = useRef(null)
  function choose(action) {
    panel.current.hidePopover()
    trigger.current.focus()
    action()
  }
  return (
    <header className="flex min-h-16 items-center gap-3 border-b border-silver-linen bg-porcelain px-3 sm:px-6">
      <button type="button" className="grid min-h-11 min-w-11 place-items-center rounded-control md:hidden"
        aria-expanded={sidebarOpen} aria-controls="portal-mobile-navigation"
        aria-haspopup="dialog" aria-label="Open navigation" onClick={onToggleMenu}>
        <Menu aria-hidden="true" className="size-5" />
      </button>
      <div className="flex items-center gap-2 text-sm font-semibold text-royal-midnight">
        <GraduationCap aria-hidden="true" className="size-6 text-scholar-teal" />
        <span className="hidden sm:inline">SchoolHub</span>
      </div>
      <button ref={trigger} type="button" popoverTarget="portal-account-actions"
        aria-label={`Account options for ${name}, ${role}`}
        className="ml-auto flex min-h-11 min-w-0 items-center gap-2 rounded-control px-2 text-left hover:bg-ivory-mist">
        <UserRound aria-hidden="true" className="size-5 shrink-0 text-scholar-teal" />
        <span className="min-w-0"><span className="block truncate text-sm font-semibold">{name}</span>
          <span className="block truncate text-xs text-accessible-muted">{role}</span></span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
      </button>
      <div ref={panel} id="portal-account-actions" popover="auto"
        className="fixed inset-auto top-15 right-3 m-0 w-48 rounded-control border border-silver-linen bg-porcelain p-1 text-sm text-ink-slate shadow-md sm:right-6">
        <button type="button" className="portal-disclosure-action" onClick={() => choose(onChangePassword)}>
          <KeyRound aria-hidden="true" className="size-4" /> Change password
        </button>
        <button type="button" className="portal-disclosure-action" onClick={() => choose(onLogout)}>
          <LogOut aria-hidden="true" className="size-4" /> Sign out
        </button>
        {onEmailChange && <button type="button" className="portal-disclosure-action" onClick={() => choose(onEmailChange)}>
          Verify or change email
        </button>}
        {onLogoutAll && <button type="button" className="portal-disclosure-action" onClick={() => choose(onLogoutAll)}>
          Sign out everywhere
        </button>}
      </div>
    </header>
  )
}
