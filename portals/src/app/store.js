import { combineReducers, configureStore } from '@reduxjs/toolkit'
import auth, { authChanged } from '../features/auth/authSlice.js'
import { createAuthService } from '../features/auth/authService.js'
import child from '../features/parent/childSlice.js'
import { browserCoordinator } from '../shared/api/sessionCoordinator.js'
import { portalApiUrl, portalRealtimeOrigin } from '../shared/config/env.js'
import { createRealtimeClient } from '../shared/realtime/client.js'
import ui from '../shared/state/uiSlice.js'

const reduce = combineReducers({ auth, child, ui })

export function createPortalStore() {
  return configureStore({
    reducer(state, action) {
      if (authChanged.match(action) && action.payload.reset && state) {
        state = { auth: state.auth }
      }
      return reduce(state, action)
    },
    devTools: import.meta.env?.DEV === true,
  })
}

export const store = createPortalStore()

export const authService = createAuthService({
  store,
  coordinator: browserCoordinator(),
  getBaseUrl: portalApiUrl,
})

export const apiClient = authService.client

export const realtimeClient = createRealtimeClient({
  origin: portalRealtimeOrigin(),
  observeCredentials: authService.observeRealtimeCredentials,
})
