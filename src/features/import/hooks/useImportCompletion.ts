import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { ImportJob } from '../../../lib/importJobApi'
import { IMPORT_SESSION_START, watchImportJobs } from '../../../lib/importJobs'
import { queryKeys } from '../../../lib/queryKeys'

/** 任务终态：导入结束（成功或失败）都不应该再等用户手动刷新。 */
const TERMINAL: ReadonlyArray<ImportJob['status']> = [
  'completed',
  'failed',
  'cancelled',
  'interrupted',
]

const isTerminal = (status: ImportJob['status']): boolean => TERMINAL.includes(status)

/**
 * 导入任务到达终态时回调一次。
 *
 * 列表页/详情页靠它自动刷新：数据集的 `source_kind`、状态、版本列表都是导入**完成**
 * 之后才变的，以前只能在向导里等，或者手动刷新页面才看得到。
 *
 * 看的是任务列表缓存（`lib/importJobs`：拉回来的 + 向导写进去的 + 事件写回的）。
 * 只有**本次会话**的任务会触发：
 * - 已经在终态的任务再变一次不会重复回调；
 * - 页面打开时从历史里读到的旧任务（`created_at` 早于本次会话）不触发，
 *   否则每次进列表页都会白刷一遍。
 *
 * `datasetId` 给了就只关心该数据集的任务（详情页用）。
 */
export function useImportCompletion(
  onSettled: (job: ImportJob) => void,
  options?: { datasetId?: string | null },
): void {
  const seen = useRef(new Map<string, ImportJob['status']>())
  const callback = useRef(onSettled)
  callback.current = onSettled
  const datasetId = options?.datasetId ?? null
  const client = useQueryClient()

  useEffect(() => {
    const inspect = (jobs: ImportJob[]) => {
      for (const job of jobs) {
        if (datasetId && job.dataset_id !== datasetId) continue
        const before = seen.current.get(job.id)
        seen.current.set(job.id, job.status)
        if (!isTerminal(job.status)) continue
        if (before != null) {
          // 已经在终态里见过 → 不重复通知。
          if (isTerminal(before)) continue
        } else if (job.created_at < IMPORT_SESSION_START) {
          // 本次会话开始之前就结束的历史任务。
          continue
        }
        callback.current(job)
      }
    }

    // 任务可能在 hook 挂载之前就已经完成（向导先跑完），所以首帧也检查一次。
    inspect(client.getQueryData<ImportJob[]>(queryKeys.importJobs()) ?? [])
    return watchImportJobs(client, inspect)
  }, [client, datasetId])
}
