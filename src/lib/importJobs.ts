import { hashKey, type QueryClient } from '@tanstack/react-query'
import { listen } from '@tauri-apps/api/event'
import {
  importJobApi,
  type ImportJob,
  type ImportJobWithDataset,
  type JobProgressEvent,
  type JobTerminalEvent,
} from './importJobApi'
import { queryClient } from './queryClient'
import { updateCachedList } from './queryCache'
import { queryKeys } from './queryKeys'
import { withBootStage } from '../store/bootStore'

/**
 * 导入任务列表（任务中心、侧栏角标、跨页面通知、导入完成后的自动刷新都读它）
 * —— 服务端数据第 4 步，2026-11-04：从 `importJobStore` 搬进 TanStack Query。
 *
 * 读取的 hook 在 `hooks/useImportJobs`；这里放 query 定义、写回动作与 Tauri 事件订阅
 * （事件订阅挂在 `App` 上，不在某个组件里）。
 */

/**
 * 本次应用打开的时刻：之前就有的任务算"历史"（不弹通知、不触发自动刷新、任务中心收进「更早」）。
 * SQLite datetime 格式（`YYYY-MM-DD HH:MM:SS`，UTC），跟 `created_at` 同一种写法，可以直接比字符串。
 */
export const IMPORT_SESSION_START = new Date().toISOString().replace('T', ' ').slice(0, 19)

/** 任务中心一次列多少条（原来外壳与任务中心各拉一遍、都是 100）。 */
const LIST_LIMIT = 100

/**
 * `staleTime: 0`：进任务中心就重拉一次（跟原来"进页面就 loadAll"一样）；
 * 一直挂着的角标与通知不会自己重拉，运行中的变化靠下面的事件写回缓存。
 */
export const importJobsQuery = {
  queryKey: queryKeys.importJobs(),
  queryFn: () => withBootStage('tasks', '加载任务列表', () => importJobApi.listAll(LIST_LIMIT)),
  staleTime: 0,
}

/** 只改这一个任务；缓存里没有它就什么都不动（返回 `undefined` = 不写）。 */
function patchJob(client: QueryClient, jobId: string, patch: (j: ImportJob) => ImportJob): void {
  client.setQueryData<ImportJobWithDataset[]>(queryKeys.importJobs(), (old) => {
    const idx = old?.findIndex((j) => j.id === jobId) ?? -1
    if (!old || idx < 0) return undefined
    return old.map((j, i) => (i === idx ? { ...j, ...patch(j) } : j))
  })
}

export function importJobs(client: QueryClient = queryClient) {
  /**
   * 向导刚启动 / 刚取消的任务写进列表：任务中心、角标、通知、自动刷新都要看得到它，
   * 后面的进度 / 终态事件也要找得到它。
   * 拿不到数据集名（`job` 上只有 id）：新行用占位名，**已有那一行保留它的真名**。
   */
  const upsert = (job: ImportJob) =>
    updateCachedList<ImportJobWithDataset>(client, queryKeys.importJobs(), (jobs) => {
      const idx = jobs.findIndex((j) => j.id === job.id)
      if (idx < 0) return [{ ...job, dataset_name: '数据集' }, ...jobs]
      return jobs.map((j, i) => (i === idx ? { ...job, dataset_name: j.dataset_name } : j))
    })
  return {
    upsert,
    cancel: async (id: string) => upsert(await importJobApi.cancel(id)),
  }
}

/** 列表每变一次（拉回来、事件写回、向导写进去）回调一次。返回取消订阅。 */
export function watchImportJobs(
  client: QueryClient,
  onChange: (jobs: ImportJob[]) => void,
): () => void {
  const hash = hashKey(queryKeys.importJobs())
  let last = client.getQueryData<ImportJob[]>(queryKeys.importJobs())
  return client.getQueryCache().subscribe((event) => {
    if (event.query.queryHash !== hash) return
    const jobs = event.query.state.data as ImportJob[] | undefined
    if (jobs === last) return
    last = jobs
    if (jobs) onChange(jobs)
  })
}

/** 订阅后端的进度 / 终态事件，写回任务列表。App 挂载时调一次；返回取消订阅。 */
export function subscribeImportJobEvents(client: QueryClient = queryClient): () => void {
  const unsubProgress = listen<JobProgressEvent>('import-job://progress', (ev) => {
    const { job_id, progress, current_step, rows_processed } = ev.payload
    patchJob(client, job_id, (j) => ({
      ...j,
      progress,
      current_step,
      rows_processed,
      status: 'running',
    }))
  })

  const unsubTerminal = listen<JobTerminalEvent>('import-job://terminal', (ev) => {
    const { job_id, status, error_code, error_message, rows_processed, warnings } = ev.payload
    patchJob(client, job_id, (j) => ({
      ...j,
      status: status as ImportJob['status'],
      error_code,
      error_message,
      rows_processed,
      progress: status === 'completed' ? 100 : j.progress,
      ...(warnings ? { warnings } : {}),
    }))
    // 正好有一次重拉在飞：它是终态之前发出的，回来会把"已完成"盖回"运行中"（角标一直挂着 1）。
    // 作废它重拉一次（有数据时 `invalidate` 会取消在飞的那次，不会并进去）。
    if (client.isFetching({ queryKey: queryKeys.importJobs() }) > 0) {
      void client.invalidateQueries({ queryKey: queryKeys.importJobs() })
    }
  })

  return () => {
    void unsubProgress.then((u) => u())
    void unsubTerminal.then((u) => u())
  }
}
