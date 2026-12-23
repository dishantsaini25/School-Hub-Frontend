import { createSlice } from '@reduxjs/toolkit'

const authSlice = createSlice({
  name: 'auth',
  initialState: { status: 'initializing', user: null, error: null },
  reducers: {
    authChanged: (_, { payload: { status, user, error } }) => ({ status, user, error }),
  },
})

export const { authChanged } = authSlice.actions
export default authSlice.reducer
