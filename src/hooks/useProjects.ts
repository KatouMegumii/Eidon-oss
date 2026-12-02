import { useMemo } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { AppInvokeError } from '../lib/invoke'
import { projectApi, type Project } from '../lib/projectApi'
import { updateCachedList } from '../lib/queryCache'
import { queryKeys, queryScopes } from '../lib/queryKeys'

/**
 * 项目列表（服务端数据第 2 步，2026-11-04：从 `projectStore` 搬进 TanStack Query）。
 *
 * 外壳（顶栏标题、侧栏项目树）、项目概览、对话的项目选择器都读这一份；谁先挂载谁触发请求，
 * 同时挂着的共用一次（原来外壳与 `WorkspaceShell` 各 `load()` 一遍）。
 * 非 React 的读者（`lib/ai/currentView`、`agentStore` 的默认归属）读同一个缓存：
 * `queryClient.getQueryData(queryKeys.projects())`。
 */
export function useProjects(): {
  projects: Project[]
  /** 正在拉（包括刷新）：列表保持原样，侧栏只在**还没有项目**时才显示"加载中…"。 */
  loading: boolean
  error: string | null
  reload: () => void
} {
  const query = useQuery({ queryKey: queryKeys.projects(), queryFn: projectApi.list })
  const { data, isFetching, error, refetch } = query
  return {
    projects: data ?? NO_PROJECTS,
    loading: isFetching,
    error: error ? (error instanceof AppInvokeError ? error.message : '加载项目失败') : null,
    reload: () => void refetch(),
  }
}

/** 没拉到时的空表：同一个引用，免得每次渲染都是新数组（下游拿它进 effect 依赖）。 */
const NO_PROJECTS: Project[] = []

/** 改完直接写回缓存（`updateCachedList`：建完 / 改名 / 删除立刻可见，不重拉整个列表）。 */
function projectActions(client: QueryClient) {
  const update = (fn: (projects: Project[]) => Project[]) =>
    updateCachedList(client, queryKeys.projects(), fn)
  return {
    createProject: async (name: string, description: string) => {
      const project = await projectApi.create(name, description)
      update((projects) => [project, ...projects])
      return project
    },
    renameProject: async (id: string, name: string) => {
      const project = await projectApi.rename(id, name)
      update((projects) => projects.map((p) => (p.id === id ? project : p)))
      return project
    },
    deleteProject: async (id: string) => {
      await projectApi.delete(id)
      update((projects) => projects.filter((p) => p.id !== id))
      // 删除是"挪进回收站"：设置里那一页如果开着，也要立刻能看到这一条。
      void client.invalidateQueries({ queryKey: queryScopes.trash })
    },
  }
}

export function useProjectActions() {
  const client = useQueryClient()
  return useMemo(() => projectActions(client), [client])
}
