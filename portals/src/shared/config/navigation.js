import {
  Bell, BookOpen, CalendarCheck, CalendarDays, ClipboardList, FileText, GraduationCap,
  LayoutDashboard, MessageSquare, Receipt, School, TrendingUp, UserRound, Users, Wallet,
} from 'lucide-react'

export const academics = [
  { path: 'sessions', label: 'Sessions', icon: CalendarDays },
  { path: 'classes', label: 'Classes', icon: School },
  { path: 'sections', label: 'Sections', icon: Users },
  { path: 'subjects', label: 'Subjects', icon: BookOpen },
  { path: 'enrollments', label: 'Enrollments', icon: ClipboardList },
  { path: 'allocations', label: 'Allocations', icon: Users },
  { path: 'timetables', label: 'Timetables', icon: CalendarDays },
  { path: 'exams', label: 'Exams', icon: GraduationCap },
]

const attendance = { path: 'attendance', label: 'Attendance', icon: CalendarCheck }
const timetable = { path: 'timetable', label: 'Timetable', icon: CalendarDays }
const assignments = { path: 'assignments', label: 'Assignments', icon: ClipboardList }
const results = { path: 'results', label: 'Results', icon: FileText }
const leaves = { path: 'leaves', label: 'Leave Requests', icon: FileText }
const communication = { path: 'communication', label: 'Communication', icon: MessageSquare }
const notifications = { path: 'notifications', label: 'Notifications', icon: Bell }
const profile = { path: 'profile', label: 'Profile', icon: UserRound }

export function navigationGroups(section) {
  const groups = new Map()
  for (const link of section.links) {
    const category = link.path === 'dashboard' ? 'Overview' :
      link.path.startsWith('academics/') || ['attendance', 'timetable', 'assignments', 'examinations', 'exams', 'results', 'teachers', 'progress', 'classes', 'resources'].includes(link.path) ? 'Academics' :
      ['users', 'parent-links', 'children', 'profile'].includes(link.path) ? 'People' : 'Services'
    if (!groups.has(category)) groups.set(category, [])
    groups.get(category).push(link)
  }
  return [...groups].map(([label, links]) => ({ label, links }))
}

function section(role, label, entries) {
  return {
    label,
    dashboard: `/${role}/dashboard`,
    links: [
      { path: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      ...entries,
    ].map((entry) => ({ ...entry, to: `/${role}/${entry.path}` })),
  }
}

export const navigation = {
  admin: section('admin', 'Administrator', [
    { path: 'users', label: 'Accounts', icon: Users },
    { path: 'parent-links', label: 'Parent links', icon: Users },
    { path: 'enquiries', label: 'Enquiries', icon: MessageSquare },
    { path: 'workflows/applications', label: 'Admissions', icon: ClipboardList },
    { path: 'workflows/invoices', label: 'Finance', icon: Wallet },
    { path: 'cms/pages', label: 'Content management', icon: FileText },
    { path: 'audit-logs', label: 'Audit logs', icon: ClipboardList },
    { path: 'announcements', label: 'Announcements', icon: Bell },
    { path: 'knowledge', label: 'Knowledge Management', icon: BookOpen },
    ...academics.map((entry) => ({ ...entry, path: `academics/${entry.path}` })),
  ]),
  student: section('student', 'Student', [
    attendance, timetable, assignments, communication, notifications,
    { path: 'examinations', label: 'Examinations', icon: GraduationCap },
    results, { path: 'teachers', label: 'My Teachers', icon: Users },
    { path: 'resources', label: 'Resources', icon: BookOpen }, profile,
  ]),
  teacher: section('teacher', 'Teacher', [
    { path: 'classes', label: 'My Classes', icon: School },
    attendance, timetable, assignments,
    { path: 'resources', label: 'Resources', icon: BookOpen },
    { path: 'exams', label: 'Examinations and Marks', icon: GraduationCap },
    leaves, communication,
    notifications,
    profile,
  ]),
  parent: section('parent', 'Parent', [
    { path: 'children', label: 'My Children', icon: Users },
    attendance, timetable, results,
    { path: 'progress', label: 'Academic Progress', icon: TrendingUp },
    assignments, leaves,
    { path: 'fees', label: 'Fees and Payments', icon: Wallet },
    { path: 'receipts', label: 'Receipts', icon: Receipt },
    communication, notifications,
    { path: 'policy', label: 'Policy Assistance', icon: BookOpen },
    profile,
  ]),
}
