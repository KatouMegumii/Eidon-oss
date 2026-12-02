import { describe, it, expect, vi, beforeEach } from 'vitest'
import { waitFor } from '@testing-library/react'

vi.mock('./importJobApi', () => ({
  importJobApi: {
    listAll: vi.fn().mockResolvedValue([]),
    cancel: vi.fn(),
  },
}))

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}))

import { listen } from '@tauri-apps/api/event'
import { QueryObserver, type QueryClient } from '@tanstack/react-query'
import { importJobApi, type ImportJob, type ImportJobWithDataset } from './importJobApi'
import { importJobs, importJobsQuery, subscribeImportJobEvents } from './importJobs'
import { queryKeys } from './queryKeys'
import { createTestQueryClient, seedQuery } from '../test/renderWithQuery.testkit'

/**
 * 导入任务列表的写回与事件（服务端数据第 4 步，2026-11-04；原 `store/importJobStore.test`）。
 */
const newJob = (over: Partial<ImportJob> = {}): ImportJob => ({
  id: 'j1',
  dataset_id: 'd1',
  version_id: 'v1',
  source_kind: 'file',
  status: 'running',
  progress: 10,
  current_step: '解析中',
  rows_processed: 0,
  total_rows: 1000,
  error_code: null,
  error_message: null,
  created_at: '2024-01-02 00:00:00',
  started_at: '2024-01-02 00:00:01',
  finished_at: null,
  cancelled_at: null,
  warnings: [],
  ...over,
})

const named = (job: ImportJob, dataset_name = '订单明细'): ImportJobWithDataset => ({
  ...job,
  dataset_name,
})

const KEY = queryKeys.importJobs()

const seeded = (jobs: ImportJobWithDataset[]) => seedQuery(createTestQueryClient(), KEY, jobs)

const read = (client: QueryClient) => client.getQueryData<ImportJobWithDataset[]>(KEY)

beforeEach(() => {
  vi.clearAllMocks()
})

/**
 * 刷新 / 重新导入路径：启动导入后必须写进任务列表，
 * 否则终态事件找不到任务 → 跨页面 toast 不弹、任务中心不显示。
 */
describe('importJobs().upsert — 写进任务列表', () => {
  it('新任务排到最前，用占位名', () => {
    const client = seeded([named(newJob({ id: 'j0' }))])
    importJobs(client).upsert(newJob())
    expect(read(client)?.map((j) => [j.id, j.dataset_name])).toEqual([
      ['j1', '数据集'],
      ['j0', '订单明细'],
    ])
  })

  it('已有的那一行：更新进度，保留真实数据集名', () => {
    // 拉回来的那一行带真实数据集名（任务中心显示的就是它）
    const client = seeded([named(newJob())])
    // 之后任何写回（重新导入 / 取消）都不许把它退化成占位名"数据集"
    importJobs(client).upsert(newJob({ progress: 60 }))
    expect(read(client)).toHaveLength(1)
    expect(read(client)?.[0]).toMatchObject({ progress: 60, dataset_name: '订单明细' })
  })

  it('列表还没拉到：不凭空建一份只有这一条的列表（等拉回来的那份）', () => {
    const client = createTestQueryClient()
    importJobs(client).upsert(newJob())
    expect(read(client)).toBeUndefined()
  })

  it('取消：后端返回的任务写回', async () => {
    vi.mocked(importJobApi.cancel).mockResolvedValue(newJob({ status: 'cancelled' }))
    const client = seeded([named(newJob())])
    await importJobs(client).cancel('j1')
    expect(importJobApi.cancel).toHaveBeenCalledWith('j1')
    expect(read(client)?.[0]).toMatchObject({ status: 'cancelled', dataset_name: '订单明细' })
  })
})

/** 捕获订阅时注册的那两个监听器。 */
async function captureHandlers(client: QueryClient) {
  const handlers: Record<string, (ev: { payload: unknown }) => void> = {}
  vi.mocked(listen).mockImplementation(((event: string, cb: (ev: { payload: unknown }) => void) => {
    handlers[event] = cb
    return Promise.resolve(() => {})
  }) as never)
  const unsub = subscribeImportJobEvents(client)
  await Promise.resolve()
  unsub()
  return handlers
}

const terminal = (over: Record<string, unknown> = {}) => ({
  payload: {
    job_id: 'j1',
    status: 'completed',
    error_code: null,
    error_message: null,
    rows_processed: 1200,
    ...over,
  },
})

describe('subscribeImportJobEvents — 事件写回任务列表', () => {
  it('进度事件：只改命中的那一行，别的行**引用不变**', async () => {
    const other = named(newJob({ id: 'j_other', dataset_id: 'd_other' }), '别的表')
    const client = seeded([named(newJob()), other])
    const handlers = await captureHandlers(client)

    handlers['import-job://progress']({
      payload: { job_id: 'j1', progress: 55, current_step: '写入', rows_processed: 120 },
    })

    const jobs = read(client)!
    expect(jobs[0]).toMatchObject({ progress: 55, current_step: '写入', status: 'running' })
    expect(jobs[1]).toBe(other)
  })

  it('终态事件：完成记 100%，保留已有的 dataset_name', async () => {
    const client = seeded([named(newJob())])
    const handlers = await captureHandlers(client)
    handlers['import-job://terminal'](terminal())
    expect(read(client)?.[0]).toMatchObject({
      status: 'completed',
      progress: 100,
      rows_processed: 1200,
      dataset_name: '订单明细',
    })
  })

  it('事件里的任务不在列表里：什么都不动（引用不变）', async () => {
    const client = seeded([named(newJob())])
    const before = read(client)
    const handlers = await captureHandlers(client)
    handlers['import-job://progress']({
      payload: { job_id: '不存在的任务', progress: 9, current_step: 'x', rows_processed: 1 },
    })
    expect(read(client)).toBe(before)
  })

  it('终态事件撞上一次在飞的重拉：作废那次（它回来会把"已完成"盖回"运行中"），重拉', async () => {
    const client = createTestQueryClient()
    client.setQueryDefaults(KEY, { gcTime: Infinity })
    client.setQueryData(KEY, [named(newJob())])
    const handlers = await captureHandlers(client)

    // 终态之前发出的那次重拉：后端那时还是 running
    let resolveStale!: (jobs: ImportJobWithDataset[]) => void
    vi.mocked(importJobApi.listAll)
      .mockImplementationOnce(() => new Promise((r) => (resolveStale = r)))
      .mockResolvedValueOnce([named(newJob({ status: 'completed', progress: 100 }))])
    // 有人挂着（真机上是角标与通知）：挂上就重拉
    const stop = new QueryObserver(client, importJobsQuery).subscribe(() => {})
    await waitFor(() => expect(importJobApi.listAll).toHaveBeenCalledTimes(1))

    handlers['import-job://terminal'](terminal())
    resolveStale([named(newJob())])

    await waitFor(() => expect(importJobApi.listAll).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(client.isFetching({ queryKey: KEY })).toBe(0))
    expect(read(client)?.[0].status).toBe('completed')
    stop()
  })
})
