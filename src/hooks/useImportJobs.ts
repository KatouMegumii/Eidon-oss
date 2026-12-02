import { useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ImportJob, ImportJobWithDataset } from '../lib/importJobApi'
import { importJobs, importJobsQuery } from '../lib/importJobs'
import { AppInvokeError } from '../lib/invoke'

/**
 * 导入任务的读取（服务端数据第 4 步，2026-11-04；查询定义、写回与事件订阅在 `lib/importJobs`）。
 */

const NO_JOBS: ImportJobWithDataset[] = []

/** 任务中心、跨页面通知读的整张表。 */
export function useImportJobs(): {
  jobs: ImportJobWithDataset[]
  /** 还没有任何数据（首次加载）。重拉期间列表照常显示，不闪"加载中"。 */
  loading: boolean
  error: string | null
} {
  const { data, error, isPending, isFetching } = useQuery(importJobsQuery)
  return {
    jobs: data ?? NO_JOBS,
    loading: isPending,
    // 重拉期间不挂着上一次的错误（跟原来 loadAll 一开始就清掉错误一样）
    error:
      error && !isFetching
        ? error instanceof AppInvokeError
          ? error.message
          : '加载任务失败'
        : null,
  }
}

const isActive = (j: ImportJob) => j.status === 'running' || j.status === 'pending'

/** 侧栏角标：进行中的任务数。只订阅这个数，进度事件每批一次，不让角标跟着重渲。 */
export function useActiveImportJobCount(): number {
  const { data } = useQuery({ ...importJobsQuery, select: (jobs) => jobs.filter(isActive).length })
  return data ?? 0
}

/** 写进 / 取消任务并写回缓存（向导、任务中心）。 */
export function useImportJobActions() {
  const client = useQueryClient()
  return useMemo(() => importJobs(client), [client])
}
