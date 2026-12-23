import { createContext, useContext } from 'react'

export const ToastContext = createContext(null)

export function useToast() {
  const toast = useContext(ToastContext)
  if (!toast) throw new Error('useToast requires a ToastProvider.')
  return toast
}
