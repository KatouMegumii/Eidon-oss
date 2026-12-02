import { createContext, useContext, useLayoutEffect, type ReactNode } from 'react'

/**
 * Page Actions bridge — lets a route page render its own actions into the
 * shell's topbar actions slot (design doc §16: Page Actions live on the
 * same visual level as the Context Title, not inside the page body).
 *
 * Two separate contexts keep subscriptions minimal and loop-free:
 *  - `PageActionsWriteContext` exposes a STABLE `setActions` so a page never
 *    re-renders because of its own injection (the value identity never
 *    changes).
 *  - `PageActionsReadContext` carries the actual `ReactNode`; only the slot
 *    subscribes to it and re-renders when a page swaps its actions.
 *
 * This file intentionally contains no JSX (hooks/context only) so the
 * fast-refresh rule stays satisfied — the provider/slot live in
 * `PageActions.tsx`.
 */

type SetActions = (node: ReactNode) => void

export const PageActionsWriteContext = createContext<SetActions>(() => {})
export const PageActionsReadContext = createContext<ReactNode>(null)

/**
 * Inject actions from a page into the topbar. The actions are cleared when
 * the page unmounts. `node` should be a stable element tree for the page's
 * primary action(s) — e.g. an icon-only "+ 新建数据集" button.
 */
export function usePageActions(node: ReactNode) {
  const setActions = useContext(PageActionsWriteContext)
  useLayoutEffect(() => {
    setActions(node)
    return () => setActions(null)
  }, [setActions, node])
}

/** Subscribes to the current page's actions (used by the topbar slot). */
export function usePageActionsValue(): ReactNode {
  return useContext(PageActionsReadContext)
}
