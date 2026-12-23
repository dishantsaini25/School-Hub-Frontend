import { Route, Routes } from 'react-router-dom'
import TeacherLayout from '../../layouts/TeacherLayout.jsx'
import NotFoundPage from '../../shared/components/common/NotFoundPage.jsx'
import WorkflowPlaceholder from '../../shared/components/common/WorkflowPlaceholder.jsx'
import { navigation } from '../../shared/config/navigation.js'
import RoleRoute from '../../shared/components/common/RoleRoute.jsx'
import DashboardPage from './pages/DashboardPage.jsx'
import MyClassesPage from './pages/MyClassesPage.jsx'
import ProfilePage from './pages/ProfilePage.jsx'

const descriptions = {
  attendance: 'Daily and subject attendance entry will be available in a later release.',
  timetable: 'Your teaching periods and rooms will be available here in a later release.',
  assignments: 'Assignment management and submission review will be available in a later release.',
  exams: 'Exam schedules and marks entry will be available in a later release.',
  leaves: 'Class teachers will be able to review pending leave requests here in a later release.',
  communication: 'Conversations with students and their linked parents will be available in a later release.',
  notifications: 'Your school and class notifications will be available here in a later release.',
}

export default function TeacherRoutes() {
  return (
    <Routes>
      <Route element={<RoleRoute role="teacher"><TeacherLayout /></RoleRoute>}>
        <Route path="dashboard" element={<DashboardPage />} />
        <Route path="classes" element={<MyClassesPage />} />
        <Route path="profile" element={<ProfilePage />} />
        {navigation.teacher.links.filter(({ path }) => Object.hasOwn(descriptions, path)).map(({ path, label }) => (
          <Route key={path} path={path} element={<WorkflowPlaceholder title={label} description={descriptions[path]} />} />
        ))}
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}
