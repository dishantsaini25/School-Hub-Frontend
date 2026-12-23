import { createSlice } from '@reduxjs/toolkit'

const desktopSidebarKey = 'schoolhub.portal.sidebar-collapsed'

export function readSidebarCollapsed(storage) {
  try {
    return (storage ?? globalThis.localStorage)?.getItem(desktopSidebarKey) === '1'
  } catch {
    return false
  }
}

export function saveSidebarCollapsed(collapsed, storage) {
  try {
    (storage ?? globalThis.localStorage)?.setItem(desktopSidebarKey, collapsed ? '1' : '0')
  } catch {
    // The sidebar remains usable through Redux when browser storage is unavailable.
  }
}

const uiSlice = createSlice({
  name: 'ui',
  initialState: () => ({ sidebarOpen: false, sidebarCollapsed: readSidebarCollapsed() }),
  reducers: {
    sidebarChanged: (state, { payload }) => { state.sidebarOpen = payload === true },
    sidebarCollapseChanged: (state, { payload }) => { state.sidebarCollapsed = payload === true },
  },
})

export const { sidebarChanged, sidebarCollapseChanged } = uiSlice.actions
export default uiSlice.reducer
