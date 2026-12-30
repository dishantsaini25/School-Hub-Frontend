// Mocked Playwright entry used before the page has a production route.
import { createElement, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import { authService, store } from '../../../app/store.js'
import KnowledgePage from './KnowledgePage.jsx'

export function mountKnowledge() {
  const portal = globalThis.document.getElementById('root')
  portal.hidden = true
  const container = globalThis.document.createElement('main')
  container.className = 'mx-auto min-w-0 max-w-7xl p-3 md:p-6'
  portal.after(container)
  createRoot(container).render(createElement(StrictMode, null, createElement(Provider, { store }, createElement(KnowledgePage))))
}

export async function switchKnowledgeTestActor(credentials) {
  await authService.logout()
  await authService.login(credentials)
}
