import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import type { DatasetSummary, DatasetVersion } from '../lib/datasetApi'
import { createTestQueryClient, queryWrapper } from '../test/renderWithQuery.testkit'

vi.mock('../lib/datasetApi', () => ({
  datasetApi: { listAll: vi.fn(), listVersions: vi.fn() },
}))

import { datasetApi } from '../lib/datasetApi'
import { useWorkspaceModelSources } from './useWorkspaceModelSources'

const mockApi = vi.mocked(datasetApi)

/** 只有一个 ready 版本（v1）的数据集：摘要里就够推出那一条来源，不必查版本列表。 */
const onlyV1 = {
  id: 'd1',
  name: '订单明细',
  latest_version_id: 'v1',
  latest_version_num: 1,
  latest_status: 'ready',
} as unknown as DatasetSummary

/** 多版本数据集：必须真查一遍版本列表。 */
const multi = {
  id: 'd2',
  name: '会员明细',
  latest_version_id: 'w2',
  latest_version_num: 2,
  latest_status: 'ready',
} as unknown as DatasetSummary

/** 还没有 ready 版本的数据集。 */
const noVersion = {
  id: 'd3',
  name: '还没导完',
  latest_version_id: null,
  latest_version_num: null,
  latest_status: null,
} as unknown as DatasetSummary

function version(id: string, datasetId: string, num: number, status: string): DatasetVersion {
  return {
    id,
    dataset_id: datasetId,
    version_num: num,
    status,
    row_count: 1,
  } as unknown as DatasetVersion
}

let wrapper: ReturnType<typeof queryWrapper>

beforeEach(() => {
  vi.clearAllMocks()
  // 同一个用例里的消费者共用一份缓存（"共用一次请求"那条靠它），用例之间不串
  wrapper = queryWrapper(createTestQueryClient())
  mockApi.listAll.mockResolvedValue([onlyV1, multi, noVersion] as never)
  mockApi.listVersions.mockImplementation(async (id: string) => {
    if (id === 'd2') {
      return [
        version('w1', 'd2', 1, 'ready'),
        version('w2', 'd2', 2, 'ready'),
        version('w3', 'd2', 3, 'creating'),
      ] as never
    }
    return [] as never
  })
})

describe('useWorkspaceModelSources', () => {
  it('enabled 为 false 时不请求（列表页不该为它付出代价）', () => {
    renderHook(() => useWorkspaceModelSources({ enabled: false }), { wrapper })
    expect(mockApi.listAll).not.toHaveBeenCalled()
  })

  it('只有一个 ready 版本的数据集不发 listVersions，来源由摘要推出来', async () => {
    const { result } = renderHook(() => useWorkspaceModelSources({ enabled: true }), { wrapper })
    await waitFor(() => expect(result.current.sources).not.toBeNull())

    expect(mockApi.listAll).toHaveBeenCalledTimes(1)
    // d1 只有 v1、d3 连 ready 版本都没有：两个都不该为它发版本请求，
    // 工作区里只有 d2 真的需要查一次。
    expect(mockApi.listVersions).not.toHaveBeenCalledWith('d1')
    expect(mockApi.listVersions).not.toHaveBeenCalledWith('d3')
    expect(mockApi.listVersions).toHaveBeenCalledTimes(1)
    expect(mockApi.listVersions).toHaveBeenCalledWith('d2')

    const d1 = result.current.sources?.filter((s) => s.datasetId === 'd1')
    expect(d1).toEqual([
      {
        versionId: 'v1',
        datasetName: '订单明细',
        versionLabel: 'v1',
        datasetId: 'd1',
        versionNum: 1,
        latest: true,
      },
    ])
  })

  it('多版本数据集仍逐个查：只留 ready，并把最新那一个标出来', async () => {
    const { result } = renderHook(() => useWorkspaceModelSources({ enabled: true }), { wrapper })
    await waitFor(() => expect(result.current.sources).not.toBeNull())

    const d2 = result.current.sources?.filter((s) => s.datasetId === 'd2') ?? []
    expect(d2.map((s) => s.versionId)).toEqual(['w1', 'w2']) // creating 的 w3 不进来源
    expect(d2.map((s) => s.latest)).toEqual([false, true])
    expect(d2.map((s) => s.versionLabel)).toEqual(['v1', 'v2'])
    // 没有 ready 版本的数据集不贡献任何来源
    expect(result.current.sources?.some((s) => s.datasetId === 'd3')).toBe(false)
  })

  it('同时挂载的两个消费者共用一次请求（编辑器 + 向导）', async () => {
    const a = renderHook(() => useWorkspaceModelSources({ enabled: true }), { wrapper })
    const b = renderHook(() => useWorkspaceModelSources({ enabled: true }), { wrapper })
    await waitFor(() => expect(a.result.current.sources).not.toBeNull())
    await waitFor(() => expect(b.result.current.sources).not.toBeNull())

    expect(mockApi.listAll).toHaveBeenCalledTimes(1)
    expect(a.result.current.sources).toEqual(b.result.current.sources)
  })

  it('工作区读不到时给出错误，而不是假装工作区里没有数据', async () => {
    mockApi.listAll.mockRejectedValue(new Error('db locked'))
    const { result } = renderHook(() => useWorkspaceModelSources({ enabled: true }), { wrapper })
    await waitFor(() => expect(result.current.error).toBe('db locked'))
    expect(result.current.sources).toEqual([])
  })
})
