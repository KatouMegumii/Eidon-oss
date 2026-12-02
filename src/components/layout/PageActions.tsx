import { useCallback, useState, type ReactNode } from 'react'
import {
  PageActionsReadContext,
  PageActionsWriteContext,
  usePageActionsValue,
} from './usePageActions'

/** Mount at the shell level so pages below can inject topbar actions. */
export function PageActionsProvider({ children }: { children: ReactNode }) {
  const [actions, setActions] = useState<ReactNode>(null)
  const stableSet = useCallback((node: ReactNode) => setActions(node), [])
  return (
    <PageActionsWriteContext.Provider value={stableSet}>
      <PageActionsReadContext.Provider value={actions}>{children}</PageActionsReadContext.Provider>
    </PageActionsWriteContext.Provider>
  )
}

/**
 * Render inside the topbar actions slot to show the current page's actions.
 *
 * `alignRight` is the on-screen distance (px) between the actions' right edge
 * and the topbar content's right edge, computed by WorkspaceShell to mirror
 * the context label's left padding. When omitted the slot keeps the CSS
 * default (right-padded to the topbar edge).
 */
export function PageActionsSlot({ alignRight }: { alignRight?: number }) {
  const actions = usePageActionsValue()
  return (
    <div
      className="ws-topbar__actions"
      style={alignRight != null ? { marginRight: alignRight + 'px' } : undefined}
    >
      {actions}
    </div>
  )
}
