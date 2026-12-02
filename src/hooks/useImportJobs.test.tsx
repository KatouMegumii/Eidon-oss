import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

vi.mock('../lib/importJobApi', () => ({
  importJobApi: { listAll: vi.fn(), cancel: vi.fn() },
}))

import { importJobApi, type ImportJobWithDataset } from '../lib/importJobApi'
import { AppInvokeError } from '../lib/invoke'
import { createTestQueryClient, queryWrapper } from '../test/renderWithQuery.testkit'
import { useActiveImportJobCount, useImportJobs } from './useImportJobs'

/**
 * 导入任务的读取（服务端数据第 4 步，2026-11-04）。写回与事件在 `lib/importJobs.test`。
 */
const listAll = vi.mocked(importJobApi.listAll)

const job = (id: string, status: ImportJobWithDataset['status']): ImportJobWithDataset => ({
  id,
  dataset_id: 'd1',
  version_id: 'v1',
  source_kind: 'file',
  status,
  progress: 0,
  current_step: null,
  rows_processed: 0,
  total_rows: null,
  error_code: null,
  error_message: null,
  created_at: '2024-01-02 00:00:00',
  started_at: null,
  finished_at: null,
  cancelled_at: null,
  dataset_name: '订单明细',
})

beforeEach(() => {
  vi.clearAllMocks()
})

describe('useImportJobs', () => {
  it('首次加载才算"加载中"；重拉期间列表照常显示', async () => {
    listAll.mockResolvedValue([job('a', 'completed')])
    const client = createTestQueryClient()
    const view = renderHook(() => useImportJobs(), { wrapper: queryWrapper(client) })
    expect(view.result.current.loading).toBe(true)
    await waitFor(() => expect(view.result.current.jobs).toHaveLength(1))
    expect(view.result.current.loading).toBe(false)
    expect(listAll).toHaveBeenCalledWith(100)

    listAll.mockReturnValue(new Promise(() => {}))
    act(() => void client.invalidateQueries())
    await waitFor(() => expect(listAll).toHaveBeenCalledTimes(2))
    expect(view.result.current.loading).toBe(false)
    expect(view.result.current.jobs).toHaveLength(1)
  })

  it('读失败：后端给的原因；别的错误用兜底文案', async () => {
    listAll.mockRejectedValue(new AppInvokeError({ code: 'DATABASE', message: '库坏了' }))
    const first = renderHook(() => useImportJobs(), {
      wrapper: queryWrapper(createTestQueryClient()),
    })
    await waitFor(() => expect(first.result.current.error).toBe('库坏了'))
    expect(first.result.current.loading).toBe(false)

    listAll.mockRejectedValue(new Error('boom'))
    const second = renderHook(() => useImportJobs(), {
      wrapper: queryWrapper(createTestQueryClient()),
    })
    await waitFor(() => expect(second.result.current.error).toBe('加载任务失败'))
  })
})

describe('useActiveImportJobCount', () => {
  it('只数进行中的（running / pending）', async () => {
    listAll.mockResolvedValue([
      job('a', 'running'),
      job('b', 'pending'),
      job('c', 'completed'),
      job('d', 'failed'),
    ])
    const view = renderHook(() => useActiveImportJobCount(), {
      wrapper: queryWrapper(createTestQueryClient()),
    })
    expect(view.result.current).toBe(0)
    await waitFor(() => expect(view.result.current).toBe(2))
  })
})
