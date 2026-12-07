import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { agentSessionApi, type AgentSession } from '../../lib/agentSessionApi'
import { datasetApi, type DatasetSummary } from '../../lib/datasetApi'
import { importJobApi, type ImportJobWithDataset } from '../../lib/importJobApi'
import { projectApi, type Project } from '../../lib/projectApi'
import { workspaceApi } from '../../lib/workspaceApi'
import { queryKeys } from '../../lib/queryKeys'

/**
 * 首页（工作台）的取数。
 *
 * 全部走现有命令，不新增后端接口：
 * - 会话用 `agentSessionApi.list()`（后端注释就写明「全局最近，首页用」）；
 * - 数据集与列表页共用 `workspaceDatasets` 这份缓存（key 相同，切页不重复拉）；
 * - 任务只取最近 20 条，首页只数「进行中 / 失败」，不逐条渲染。
 */

const RECENT_SESSIONS = 5
const RECENT_DATASETS = 5

function messageOf(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback
}

export interface HomeSection<T> {
  items: T[]
  loading: boolean
  error: string | null
  retry: () => void
}

export function useHomeData() {
  const workspace = useQuery({
    queryKey: queryKeys.workspaceCurrent(),
    queryFn: workspaceApi.current,
  })
  const projects = useQuery({ queryKey: queryKeys.projects(), queryFn: projectApi.list })
  const datasets = useQuery({
    queryKey: queryKeys.workspaceDatasets(false),
    queryFn: () => datasetApi.listAll(false),
  })
  const sessions = useQuery({
    queryKey: queryKeys.agentSessions(),
    queryFn: () => agentSessionApi.list(),
  })
  const jobs = useQuery({
    queryKey: queryKeys.importJobs(),
    queryFn: () => importJobApi.listAll(20),
  })

  const projectNames = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of projects.data ?? []) map.set(p.id, p.name)
    return map
  }, [projects.data])

  const sessionItems = useMemo(
    () => (sessions.data ?? []).filter((s) => !s.archived).slice(0, RECENT_SESSIONS),
    [sessions.data],
  )
  const datasetItems = useMemo(
    () =>
      [...(datasets.data ?? [])]
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        .slice(0, RECENT_DATASETS),
    [datasets.data],
  )

  const projectCount = projects.data?.length ?? 0
  const datasetCount = datasets.data?.length ?? 0
  const sessionCount = (sessions.data ?? []).filter((s) => !s.archived).length
  const loaded = !projects.isPending && !datasets.isPending && !sessions.isPending
  const failed = Boolean(projects.error || datasets.error || sessions.error)
  // 失败不能伪装成「空工作区」：有错时照常出页面，让对应区块显示错误与重试。
  const isEmpty = loaded && !failed && projectCount + datasetCount + sessionCount === 0

  const jobItems = jobs.data ?? []
  const runningJobs = jobItems.filter(
    (j) => j.status === 'running' || j.status === 'pending',
  ).length
  const failedJobs = jobItems.filter((j) => j.status === 'failed').length

  return {
    workspaceName: workspace.data?.name ?? '工作区',
    counts: { projects: projectCount, datasets: datasetCount, sessions: sessionCount },
    isEmpty,
    jobs: { running: runningJobs, failed: failedJobs },
    projectName: (id: string | null) => (id ? (projectNames.get(id) ?? '项目') : '全局'),
    sessions: {
      items: sessionItems,
      loading: sessions.isPending,
      error: sessions.error ? messageOf(sessions.error, '会话加载失败') : null,
      retry: () => void sessions.refetch(),
    } satisfies HomeSection<AgentSession>,
    datasets: {
      items: datasetItems,
      loading: datasets.isPending,
      error: datasets.error ? messageOf(datasets.error, '数据集加载失败') : null,
      retry: () => void datasets.refetch(),
    } satisfies HomeSection<DatasetSummary>,
    projects: projects.data ?? ([] as Project[]),
    recentJobs: jobItems as ImportJobWithDataset[],
  }
}
