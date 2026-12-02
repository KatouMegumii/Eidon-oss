import { useCallback, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { CheckCircle, XCircle, X } from 'lucide-react'
import { ToastContext } from './useToast'
import type { ToastContextValue, ToastAction } from './useToast'

interface Toast {
  id: number
  kind: 'success' | 'error'
  title: string
  message?: string
  action?: ToastAction
}

const TOAST_TTL = 8000

/**
 * Global toast notifications — bottom-right corner, auto-dismiss.
 * Used for task completion / failure events (user request):
 * a small non-blocking notification, never a modal. Optionally carries an
 * action button (e.g. 查看任务) so the user can jump to the task center.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const nextId = useRef(1)

  const dismiss = useCallback((id: number) => {
    setToasts((ts) => ts.filter((t) => t.id !== id))
  }, [])

  const notify = useCallback(
    (kind: 'success' | 'error', title: string, message?: string, action?: ToastAction) => {
      const id = nextId.current++
      setToasts((ts) => [...ts, { id, kind, title, message, action }])
      // Auto-dismiss after a short time.
      setTimeout(() => dismiss(id), TOAST_TTL)
    },
    [dismiss],
  )

  const value = useMemo<ToastContextValue>(() => ({ notify }), [notify])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-viewport" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast--${t.kind}`}>
            <div className="toast__icon">
              {t.kind === 'success' ? <CheckCircle size={16} /> : <XCircle size={16} />}
            </div>
            <div className="toast__body">
              <div className="toast__title">{t.title}</div>
              {t.message && <div className="toast__message">{t.message}</div>}
              {t.action && (
                <button className="toast__action" onClick={t.action.onAction}>
                  {t.action.label}
                </button>
              )}
            </div>
            <button className="toast__close" onClick={() => dismiss(t.id)} aria-label="关闭通知">
              <X size={12} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
