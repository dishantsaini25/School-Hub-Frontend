// Imported by the mocked Playwright spec through Vite only. No production route is needed.
import { createElement, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import { authService, store } from '../../../app/store.js'
import ResourcesPage from './ResourcesPage.jsx'

let root
let container

export function mountResources() {
  root?.unmount()
  container?.remove()
  const portal = globalThis.document.getElementById('root')
  portal.hidden = true
  container = globalThis.document.createElement('main')
  container.className = 'mx-auto min-w-0 max-w-7xl p-3 md:p-6'
  portal.after(container)
  root = createRoot(container)
  root.render(createElement(StrictMode, null, createElement(Provider, { store }, createElement(ResourcesPage))))
}

export async function switchResourceTestActor(credentials) {
  await authService.logout()
  await authService.login(credentials)
}
