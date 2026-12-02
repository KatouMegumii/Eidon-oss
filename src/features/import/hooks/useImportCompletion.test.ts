import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'

vi.mock('../../../lib/importJobApi', () => ({
  importJobApi: {
    listAll: vi.fn().mockResolvedValue([]),
    cancel: vi.fn(),
  },
}))

import type { QueryClient } from '@tanstack/react-query'
import { useImportCompletion } from './useImportCompletion'
import type { ImportJob, ImportJobWithDataset } from '../../../lib/importJobApi'
import { importJobs } from '../../../lib/importJobs'
import { queryKeys } from '../../../lib/queryKeys'
import {
  createTestQueryClient,
  queryWrapper,
  seedQuery,
} from '../../../test/renderWithQuery.testkit'

const job = (over: Partial<ImportJob> = {}): ImportJob => ({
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
  // 本次会话内创建（`IMPORT_SESSION_START` 在模块加载时写入）。
  created_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
  started_at: null,
  finished_at: null,
  cancelled_at: null,
  warnings: [],
  ...over,
})

let client: QueryClient
/** 向导写进任务列表 / 事件写回（同一份缓存）。 */
const upsert = (j: ImportJob) => importJobs(client).upsert(j)
const watch = (onSettled: (job: ImportJob) => void, options?: { datasetId?: string }) =>
  renderHook(() => useImportCompletion(onSettled, options), { wrapper: queryWrapper(client) })

beforeEach(() => {
  vi.clearAllMocks()
  client = seedQuery<ImportJobWithDataset[]>(createTestQueryClient(), queryKeys.importJobs(), [])
})

/**
 * 列表页/详情页的自动刷新就靠这个回调：导入**完成**之后数据集状态、版本列表才变，
 * 以前必须手动刷新页面。
 */
describe('useImportCompletion', () => {
  it('fires when a running job reaches a terminal status', () => {
    const onSettled = vi.fn()
    watch(onSettled)
    expect(onSettled).not.toHaveBeenCalled()

    // 向导先提交任务（running），随后终态事件把它改成 completed。
    upsert(job())
    expect(onSettled).not.toHaveBeenCalled()
    upsert(job({ status: 'completed', progress: 100, finished_at: '2024-01-02 00:01:00' }))

    expect(onSettled).toHaveBeenCalledTimes(1)
    expect(onSettled.mock.calls[0][0].dataset_id).toBe('d1')
  })

  it('does not fire for jobs that already finished before this session', () => {
    const onSettled = vi.fn()
    const old = job({ status: 'completed', created_at: '2020-01-01 00:00:00' })
    upsert(old)

    watch(onSettled)
    // 打开页面时读到历史任务 → 不该白刷一遍。
    upsert({ ...old, progress: 100 })

    expect(onSettled).not.toHaveBeenCalled()
  })

  it('only reports jobs of the requested dataset', () => {
    const onSettled = vi.fn()
    watch(onSettled, { datasetId: 'd1' })

    upsert(job({ id: 'other', dataset_id: 'd2' }))
    upsert(job({ id: 'other', dataset_id: 'd2', status: 'completed' }))
    expect(onSettled).not.toHaveBeenCalled()

    upsert(job())
    upsert(job({ status: 'completed' }))
    expect(onSettled).toHaveBeenCalledTimes(1)
  })

  it('fires once per job, not on every later update', () => {
    const onSettled = vi.fn()
    watch(onSettled)

    upsert(job())
    upsert(job({ status: 'completed' }))
    upsert(job({ status: 'completed', warnings: ['超限截断'] }))

    expect(onSettled).toHaveBeenCalledTimes(1)
  })
})
