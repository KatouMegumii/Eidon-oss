import { useCallback, useState, type ReactNode } from 'react'
import {
  PageContextNodeContext,
  PageContextSetContext,
  PageProjectContext,
  PageProjectSetContext,
  TopbarHiddenContext,
  TopbarHiddenSetContext,
} from './usePageContext'

/**
 * Mount at the shell level so pages can override the topbar's current-title node,
 * and (new-conversation) ask the shell to hide the topbar while keeping its
 * transparent drag strip.
 */
export function PageContextProvider({ children }: { children: ReactNode }) {
  const [node, setNode] = useState<ReactNode>(null)
  const [topbarHidden, setTopbarHidden] = useState(false)
  const stableSet = useCallback((n: ReactNode) => setNode(n), [])
  const stableSetTopbarHidden = useCallback((hidden: boolean) => setTopbarHidden(hidden), [])
  const [projectId, setProjectId] = useState<string | null>(null)
  const stableSetProject = useCallback((id: string | null) => setProjectId(id), [])
  return (
    <PageContextNodeContext.Provider value={node}>
      <PageContextSetContext.Provider value={stableSet}>
        <PageProjectContext.Provider value={projectId}>
          <PageProjectSetContext.Provider value={stableSetProject}>
            <TopbarHiddenContext.Provider value={topbarHidden}>
              <TopbarHiddenSetContext.Provider value={stableSetTopbarHidden}>
                {children}
              </TopbarHiddenSetContext.Provider>
            </TopbarHiddenContext.Provider>
          </PageProjectSetContext.Provider>
        </PageProjectContext.Provider>
      </PageContextSetContext.Provider>
    </PageContextNodeContext.Provider>
  )
}
