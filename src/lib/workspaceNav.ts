import type { QueryClient } from '@tanstack/react-query'
import type { WorkspaceNavActions } from '../contracts/workspace'
import { agentSessionApi, type AgentSession } from './agentSessionApi'
import { pageApi, type CanvasPage } from './pageApi'
import { queryClient } from './queryClient'
import { updateCachedList } from './queryCache'
import { queryKeys, queryScopes } from './queryKeys'

/**
 * 工作台导航数据（项目里有哪些页面 / 对话）的**读取方式**与**改完写回**（服务端数据第 3 步，2026-11-04：
 * 从 `workspaceStore` 搬进 TanStack Query）。
 *
 * 读取的 hook 在 `hooks/useWorkspaceNav`；这里放 query 的定义与写回动作，因为对话的 store、
 * AI 工具、`currentView` 都不是 React，要直接用 app 的 `queryClient`。
 *
 * 原来 store 里两套"请求序号"（快速切项目时，先发的慢请求不能写进新项目）不要了：
 * 每个项目是自己的 key，结果只会落进自己那份。
 */

/**
 * `staleTime: 0`：概览、画布每次挂载都重拉一次（跟原来"进页面就 load"一样新鲜），
 * 一直挂着的侧栏不会因为换路由重拉 —— 改动都由下面的动作写回同一份缓存。
 */
export const projectPagesQuery = (projectId: string) => ({
  queryKey: queryKeys.projectPages(projectId),
  queryFn: () => pageApi.list(projectId),
  staleTime: 0,
})

export const projectSessionsQuery = (projectId: string) => ({
  queryKey: queryKeys.projectSessions(projectId),
  queryFn: () => agentSessionApi.list(projectId),
  staleTime: 0,
})

export function workspaceNav(client: QueryClient = queryClient): WorkspaceNavActions {
  const pagesOf = (projectId: string, fn: (pages: CanvasPage[]) => CanvasPage[]) =>
    updateCachedList(client, queryKeys.projectPages(projectId), fn)
  return {
    createPage: async (projectId, name) => {
      const page = await pageApi.create(projectId, name)
      pagesOf(projectId, (pages) => [...pages, page])
      return page
    },
    renamePage: async (id, name) => {
      const page = await pageApi.rename(id, name)
      pagesOf(page.project_id, (pages) => pages.map((p) => (p.id === page.id ? page : p)))
      return page
    },
    removePage: async (id) => {
      await pageApi.remove(id)
      client.setQueriesData<CanvasPage[]>({ queryKey: queryScopes.projectPages }, (old) =>
        old?.filter((p) => p.id !== id),
      )
      // 删除是"挪进回收站"：让设置里那一页立刻能看到这条（别等 30s 的 staleTime）。
      void client.invalidateQueries({ queryKey: queryScopes.trash })
    },
    upsertSession: (session) => {
      if (!session.project_id) return
      updateCachedList<AgentSession>(
        client,
        queryKeys.projectSessions(session.project_id),
        (rows) => [session, ...rows.filter((x) => x.id !== session.id)],
      )
    },
    removeSession: (sessionId) => {
      client.setQueriesData<AgentSession[]>({ queryKey: queryScopes.projectSessions }, (old) =>
        old?.filter((x) => x.id !== sessionId),
      )
      // 同理：删掉的那段已经在回收站里了。
      void client.invalidateQueries({ queryKey: queryScopes.trash })
    },
    findSession: (sessionId) =>
      client
        .getQueriesData<AgentSession[]>({ queryKey: queryScopes.projectSessions })
        .flatMap(([, rows]) => rows ?? [])
        .find((x) => x.id === sessionId),
    reloadProjectSessions: (projectId) =>
      client.invalidateQueries({ queryKey: queryKeys.projectSessions(projectId) }),
  }
}

/** 在已加载的页面列表里找一页（AI 上下文要页面名；不为此发请求）。 */
export function findCachedPage(
  pageId: string,
  client: QueryClient = queryClient,
): CanvasPage | undefined {
  return client
    .getQueriesData<CanvasPage[]>({ queryKey: queryScopes.projectPages })
    .flatMap(([, pages]) => pages ?? [])
    .find((p) => p.id === pageId)
}
