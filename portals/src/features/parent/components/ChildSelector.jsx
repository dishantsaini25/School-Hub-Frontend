import { useEffect } from 'react'
import { useDispatch, useSelector, useStore } from 'react-redux'
import { Select } from '../../../shared/components/ui/Select.jsx'
import { childSelected, selectParentSession } from '../childSlice.js'

export default function ChildSelector({ linked }) {
  const dispatch = useDispatch()
  const store = useStore()
  const selectedId = useSelector((state) => state.child.selectedId)
  const { children, session, status } = linked
  const verified = status === 'success' || status === 'empty'
  const validSelection = verified && children.some((child) => child.id === selectedId)

  useEffect(() => {
    if (!verified || !session || selectParentSession(store.getState()) !== session) return
    if (store.getState().child.selectedId !== selectedId) return
    if (!validSelection) dispatch(childSelected(children[0]?.id ?? null))
  }, [children, dispatch, selectedId, session, store, validSelection, verified])

  if (!verified || children.length === 0) return null

  function selectChild(event) {
    const id = event.target.value
    if (selectParentSession(store.getState()) === session && children.some((child) => child.id === id)) {
      dispatch(childSelected(id))
    }
  }

  return (
    <div className="max-w-sm">
      <Select
        label="Select child"
        helperText="Your selection applies to child-specific pages."
        value={validSelection ? selectedId : ''}
        placeholder="Select a linked child"
        options={children.map((child) => ({
          value: child.id,
          label: child.relation ? `${child.name} (${child.relation})` : child.name,
        }))}
        onChange={selectChild}
      />
    </div>
  )
}
