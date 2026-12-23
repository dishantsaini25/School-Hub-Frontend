import { GraduationCap, LogOut, Menu } from 'lucide-react'

export default function Header({ name, role, sidebarOpen, onToggleMenu, onLogout }) {
  return (
    <header className="flex min-h-16 items-center gap-3 border-b border-silver-linen bg-porcelain px-4 sm:px-6">
      <button
        type="button" className="grid min-h-11 min-w-11 place-items-center rounded-lg md:hidden"
        aria-expanded={sidebarOpen} aria-controls="portal-mobile-navigation"
        aria-haspopup="dialog" aria-label="Open navigation" onClick={onToggleMenu}
      >
        <Menu aria-hidden="true" className="size-5" />
      </button>
      <div className="hidden items-center gap-2 font-semibold sm:flex">
        <GraduationCap aria-hidden="true" className="size-6 text-scholar-teal" />
        SchoolHub
      </div>
      <div className="ml-auto min-w-0 text-right">
        <p className="truncate text-sm font-semibold">{name}</p>
        <p className="text-xs text-accessible-muted">{role}</p>
      </div>
      <button
        type="button" className="flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-medium hover:bg-ivory-mist"
        onClick={onLogout}
      >
        <LogOut aria-hidden="true" className="size-4" />
        Sign out
      </button>
    </header>
  )
}
