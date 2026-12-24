import { useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { Outlet } from 'react-router-dom'
import { authService } from '../app/store.js'
import ChangePasswordDialog from '../features/auth/components/ChangePasswordDialog.jsx'
import Header from '../shared/components/common/Header.jsx'
import Sidebar from '../shared/components/common/Sidebar.jsx'
import { Button } from '../shared/components/ui/index.js'
import { navigation } from '../shared/config/navigation.js'
import { saveSidebarCollapsed, sidebarChanged, sidebarCollapseChanged } from '../shared/state/uiSlice.js'

export default function PortalLayout({ role }) {
  const user = useSelector((state) => state.auth.user)
  const { sidebarOpen, sidebarCollapsed } = useSelector((state) => state.ui)
  const dispatch = useDispatch()
  const section = navigation[role]
  const [changingPassword, setChangingPassword] = useState(false)

  return (
    <div className="min-h-dvh">
      <a className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-10 focus:bg-porcelain focus:p-3" href="#portal-content">
        Skip to main content
      </a>
      <Header
        name={user.name}
        role={section.label}
        sidebarOpen={sidebarOpen}
        onToggleMenu={() => dispatch(sidebarChanged(!sidebarOpen))}
        onLogout={() => {
          // Logout errors remain available on the sign-in screen through Redux.
          void authService.logout().catch(() => {})
        }}
      />
      <div className={`md:grid md:min-h-[calc(100dvh-4rem)] ${
        sidebarCollapsed ? 'md:grid-cols-[4rem_minmax(0,1fr)]' : 'md:grid-cols-[15rem_minmax(0,1fr)]'
      }`}>
        <Sidebar
          section={section}
          open={sidebarOpen}
          collapsed={sidebarCollapsed}
          onDismiss={() => dispatch(sidebarChanged(false))}
          onToggleCollapse={() => {
            const next = !sidebarCollapsed
            dispatch(sidebarCollapseChanged(next))
            saveSidebarCollapsed(next)
          }}
        />
        <main id="portal-content" tabIndex={-1} className="min-w-0 p-6 md:p-8">
          <div className="mb-4 flex justify-end">
            <Button variant="outline" onClick={() => setChangingPassword(true)}>Change password</Button>
          </div>
          {changingPassword && <ChangePasswordDialog key={user.id} onClose={() => setChangingPassword(false)} />}
          <Outlet />
        </main>
      </div>
    </div>
  )
}
