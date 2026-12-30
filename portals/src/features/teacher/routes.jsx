import { lazy } from 'react'
import { Route, Routes } from 'react-router-dom'
import TeacherLayout from '../../layouts/TeacherLayout.jsx'
import NotFoundPage from '../../shared/components/common/NotFoundPage.jsx'
import RoleRoute from '../../shared/components/common/RoleRoute.jsx'
import DashboardPage from './pages/DashboardPage.jsx'
import MyClassesPage from './pages/MyClassesPage.jsx'
import ProfilePage from './pages/ProfilePage.jsx'
import AttendancePage from './pages/AttendancePage.jsx'
import TimetablePage from './pages/TimetablePage.jsx'
import AssignmentsPage from './pages/AssignmentsPage.jsx'
import AssignmentDetailsPage from './pages/AssignmentDetailsPage.jsx'
import ExamsPage from './pages/ExamsPage.jsx'

import LeavesPage from './pages/LeavesPage.jsx'
import CommunicationPage from './pages/CommunicationPage.jsx'
import NotificationsPage from './pages/NotificationsPage.jsx'

const ResourcesPage = lazy(() => import('./resources/ResourcesPage.jsx'))

export default function TeacherRoutes() {
  return (
    <Routes>
      <Route element={<RoleRoute role="teacher"><TeacherLayout /></RoleRoute>}>
        <Route path="dashboard" element={<DashboardPage />} />
        <Route path="classes" element={<MyClassesPage />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="attendance" element={<AttendancePage />} />
        <Route path="timetable" element={<TimetablePage />} />
        <Route path="assignments" element={<AssignmentsPage />} />
        <Route path="assignments/:id" element={<AssignmentDetailsPage />} />
        <Route path="exams" element={<ExamsPage />} />
        <Route path="leaves" element={<LeavesPage />} />
        <Route path="resources" element={<ResourcesPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="communication" element={<CommunicationPage />} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}
