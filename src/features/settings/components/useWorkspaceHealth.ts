/**
 * 工作区自检的取数 + 重建缓存（2026-11-17）。
 *
 * 自检的结果现在分两块显示：「工作区信息」里放检查结果与内容，「工作区管理」里放重建缓存。
 * 取数与重建都收在这一个 hook 里，两条路径读的是同一份缓存、同一个"正在重建"状态。
 */
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useToast } from '../../../components/notifications/useToast'
import { invokeErrorDetail } from '../../../lib/invoke'
import { queryKeys, queryScopes } from '../../../lib/queryKeys'
import { workspaceApi, type WorkspaceHealth } from '../../../lib/workspaceApi'

export type RepairKind = 'page_index' | 'session_index'

export function useWorkspaceHealth(): {
  health: WorkspaceHealth | undefined
  pending: boolean
  error: unknown
  fetching: boolean
  repairing: RepairKind | null
  repair: (kind: RepairKind) => Promise<void>
  refresh: () => void
} {
  const client = useQueryClient()
  const { notify } = useToast()
  const [repairing, setRepairing] = useState<RepairKind | null>(null)
  // 自检**不在每次打开页面时重跑**（用户 2026-11-17："为啥一直显示检查于刚刚"）：
  // 后端每次执行都会把 `checked_at` 写成当前时间，于是"打开一次 = 重查一次"，
  // 那一行永远显示"刚刚"，信息量为零。改成整个进程只认启动时那一次（App 层的
  // `WorkspaceHealthProbe` 已经查过并写进同一份缓存），只有点「重新检查」、
  // 重建索引之后、或还没有任何结果时才真的发请求 —— 这样"上次检查于"是有意义的。
  const query = useQuery({
    queryKey: queryKeys.workspaceHealth(),
    queryFn: workspaceApi.health,
    staleTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
  })

  /** 重建缓存：只动索引，不动文件。重建完把自检与相关列表一起失效。 */
  const repair = async (kind: RepairKind) => {
    setRepairing(kind)
    try {
      const count = await workspaceApi.repair(kind)
      notify('success', '已重建索引', `现在有 ${count} 条`)
      await Promise.all([
        client.invalidateQueries({ queryKey: queryScopes.workspaces }),
        client.invalidateQueries({ queryKey: queryScopes.projectPages }),
        client.invalidateQueries({ queryKey: queryScopes.projectSessions }),
      ])
    } catch (err) {
      notify('error', '重建索引失败', invokeErrorDetail(err))
    } finally {
      setRepairing(null)
    }
  }

  return {
    health: query.data,
    pending: query.isPending,
    error: query.error,
    fetching: query.isFetching,
    repairing,
    repair,
    refresh: () => void query.refetch(),
  }
}
