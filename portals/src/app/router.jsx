import { lazy, Suspense } from 'react'
import { useSelector } from 'react-redux'
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom'
import LoginPage from '../features/auth/pages/LoginPage.jsx'
import AccountActionPage from '../features/auth/pages/AccountActionPage.jsx'
import ForgotPasswordPage from '../features/auth/pages/ForgotPasswordPage.jsx'
import AuthLayout from '../layouts/AuthLayout.jsx'
import ForbiddenPage from '../shared/components/common/ForbiddenPage.jsx'
import NotFoundPage from '../shared/components/common/NotFoundPage.jsx'
import { SessionInitialization } from '../shared/components/common/ProtectedRoute.jsx'
import SessionStatus from '../shared/components/common/SessionStatus.jsx'
import { navigation } from '../shared/config/navigation.js'
import { authService } from './store.js'

const roleRoutes = {
  admin: lazy(() => import('../features/admin/routes.jsx')),
  student: lazy(() => import('../features/student/routes.jsx')),
  teacher: lazy(() => import('../features/teacher/routes.jsx')),
  parent: lazy(() => import('../features/parent/routes.jsx')),
}

const AcademicsRoutes = lazy(() => import('../features/admin/academics/routes.jsx'))

const DevelopmentShowcase = import.meta.env?.DEV
  ? lazy(() => import('../shared/dev/Showcase.jsx'))
  : null

function PortalEntry() {
  const { status, user } = useSelector((state) => state.auth)

  if (status === 'initializing') return <SessionStatus status={status} />
  const dashboard = status === 'authenticated' && navigation[user?.role]?.dashboard
  return <Navigate to={dashboard || '/login'} replace />
}

export function PortalRoutes({ initializeSession = authService.initialize } = {}) {
  return (
    <Suspense fallback={<p role="status" className="p-6">Loading portal…</p>}>
      <Routes>
        {DevelopmentShowcase && <Route path="/__dev/ui" element={<DevelopmentShowcase />} />}
        <Route element={<Outlet context={initializeSession} />}>
          <Route element={<SessionInitialization><Outlet /></SessionInitialization>}>
            <Route path="/" element={<PortalEntry />} />
            <Route element={<AuthLayout />}>
              <Route path="/login" element={<LoginPage />} />
            </Route>
          </Route>
          <Route element={<AuthLayout />}>
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            {['/activate', '/reset-password', '/confirm-email-change'].map((path) =>
              <Route key={path} path={path} element={<AccountActionPage key={path} path={path} />} />)}
          </Route>
          <Route path="/admin/academics/*" element={<AcademicsRoutes />} />
          {Object.entries(roleRoutes).map(([role, RoleRoutes]) => (
            <Route key={role} path={`/${role}/*`} element={<RoleRoutes />} />
          ))}
        </Route>
        <Route path="/forbidden" element={<ForbiddenPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  )
}

export default function PortalRouter() {
  return (
    <BrowserRouter>
      <PortalRoutes />
    </BrowserRouter>
  )
}
