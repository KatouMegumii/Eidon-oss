import { createContext, useContext } from 'react'

export interface ToastAction {
  label: string
  onAction: () => void
}

export interface ToastContextValue {
  notify: (kind: 'success' | 'error', title: string, message?: string, action?: ToastAction) => void
}

export const ToastContext = createContext<ToastContextValue | null>(null)

/** Access the global toast notifier (bottom-right corner). */
export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext)
  if (!ctx) {
    // Graceful noop outside <ToastProvider> (e.g. isolated shell tests).
    return { notify: () => {} }
  }
  return ctx
}
