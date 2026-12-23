import { createSlice } from '@reduxjs/toolkit'

const childSlice = createSlice({
  name: 'child',
  initialState: { selectedId: null },
  reducers: {
    childSelected: (state, { payload }) => {
      state.selectedId = typeof payload === 'string' ? payload : null
    },
  },
})

export const { childSelected } = childSlice.actions
export default childSlice.reducer
