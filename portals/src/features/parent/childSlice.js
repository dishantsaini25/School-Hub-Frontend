import { createSlice } from '@reduxjs/toolkit'
import { authChanged } from '../auth/authSlice.js'

const childSlice = createSlice({
  name: 'child',
  initialState: { selectedId: null, selectionRevision: 0, session: null },
  reducers: {
    childSelected: (state, { payload }) => {
      const selectedId = typeof payload === 'string' ? payload : null
      if (selectedId !== state.selectedId) {
        state.selectedId = selectedId
        state.selectionRevision += 1
      }
    },
  },
  extraReducers: (builder) => {
    builder.addCase(authChanged, (state, { payload: { status, user, reset } }) => {
      const userId = status === 'authenticated' && user?.role === 'parent' ? user.id : null
      if (reset || (state.session?.userId ?? null) !== userId) {
        state.selectedId = null
        state.selectionRevision = 0
        state.session = userId ? { userId } : null
      }
    })
  },
})

export const { childSelected } = childSlice.actions
export default childSlice.reducer

export function selectParentSession(state) {
  const { status, user } = state.auth
  const { session } = state.child
  return status === 'authenticated' && user?.role === 'parent' &&
    session?.userId === user.id ? session : null
}
