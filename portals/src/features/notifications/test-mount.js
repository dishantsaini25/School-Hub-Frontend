// Mocked Playwright entry for the two page wrappers before route registration.
import { createElement, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import { authService, store } from '../../app/store.js'
import { childSelected } from '../parent/childSlice.js'
import ParentNotificationsPage from '../parent/pages/NotificationsPage.jsx'
import StudentNotificationsPage from '../student/pages/NotificationsPage.jsx'

export function mountNotifications(role) {
  const portal = globalThis.document.getElementById('root')
  portal.hidden = true
  const container = globalThis.document.createElement('main')
  container.className = 'mx-auto min-w-0 max-w-7xl p-3 md:p-6'
  portal.after(container)
  const Page = role === 'parent' ? ParentNotificationsPage : StudentNotificationsPage
  createRoot(container).render(createElement(StrictMode, null, createElement(Provider, { store }, createElement(Page))))
}

export async function switchNotificationTestActor(credentials) {
  await authService.logout()
  await authService.login(credentials)
}

export function selectNotificationTestChild(id) {
  store.dispatch(childSelected(id))
  return store.getState().child.selectedId
}
