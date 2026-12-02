import { useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ProjectPagesView, WorkspaceNavActions } from '../contracts/workspace'
import type { AgentSession } from '../lib/agentSessionApi'
import type { CanvasPage } from '../lib/pageApi'
import { projectPagesQuery, projectSessionsQuery, workspaceNav } from '../lib/workspaceNav'

/**
 * 工作台导航数据的读取（服务端数据第 3 步，2026-11-04；查询定义与写回动作在 `lib/workspaceNav`）。
 *
 * 侧栏、项目概览、画布读同一份缓存：概览里建的页面、画布里改的名、对话里刚聊完的那段，
 * 侧栏立刻看得到，不用再靠"换路由就重拉"。
 */

/** 一个项目的页面（项目概览、画布编辑器）。没有 `projectId` 不发请求。 */
export function useProjectPages(projectId: string | undefined): ProjectPagesView {
  const query = useQuery({ ...projectPagesQuery(projectId ?? ''), enabled: Boolean(projectId) })
  const { data, error, isFetching, refetch } = query
  return {
    pages: projectId ? data : undefined,
    // 重拉期间不挂着上一次的错误（跟原来 load 一开始就清掉错误一样）
    error: error && !isFetching ? (error instanceof Error ? error.message : '读取页面失败') : null,
    reload: () => void refetch(),
  }
}

/**
 * 项目里**最近更新的一页**（`updated_at` 取最大）—— 侧栏「浏览产物」的落点
 * （用户 2026-11-19）。列表从同一个 `projectPagesQuery` 读，菜单打开才拉，通常已经在了。
 */
export function useLatestProjectPage(projectId: string | undefined): CanvasPage | undefined {
  const pages = useProjectPages(projectId).pages ?? NO_PAGES
  return useMemo(() => {
    let best = pages[0]
    for (const page of pages) {
      if ((page.updated_at ?? '') > (best.updated_at ?? '')) best = page
    }
    return best
  }, [pages])
}
const NO_PAGES: CanvasPage[] = []
const NO_SESSIONS: AgentSession[] = []

/**
 * 侧栏项目树里一个项目的页面与对话（每个项目行各调一次）。
 *
 * **只拉展开的项目**（收起的不请求）；收起的项目照样读得到之前拉过的那份 —— 收起动画期间
 * 子项不能先空掉。对话读不到就当这个项目没有对话：侧栏不该因为一次失败空掉整棵树。
 *
 * 每行一个 `useQuery`，不用 `useQueries` 一次拉全部：后者要把 QueriesObserver 带进首屏（约 4 KB）。
 */
export function useProjectChildren(
  projectId: string,
  open: boolean,
): { pages: CanvasPage[]; sessions: AgentSession[] } {
  const pages = useQuery({ ...projectPagesQuery(projectId), enabled: open })
  const sessions = useQuery({ ...projectSessionsQuery(projectId), enabled: open })
  return { pages: pages.data ?? NO_PAGES, sessions: sessions.data ?? NO_SESSIONS }
}

/** 改页面 / 会话并写回缓存（React 里用；非 React 代码直接 `workspaceNav()`）。 */
export function useWorkspaceNavActions(): WorkspaceNavActions {
  const client = useQueryClient()
  return useMemo(() => workspaceNav(client), [client])
}
