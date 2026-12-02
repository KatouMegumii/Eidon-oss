import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import { queryKeys } from '../lib/queryKeys'
import { createTestQueryClient, queryWrapper } from '../test/renderWithQuery.testkit'

vi.mock('../lib/datasetApi', () => ({
  datasetApi: { listVersionFields: vi.fn() },
}))

import { datasetApi, type DatasetField } from '../lib/datasetApi'
import { useSourceColumns } from './useSourceColumns'

const mockApi = vi.mocked(datasetApi)

const field = (name: string, dtype: string, visible = true) =>
  ({
    id: `${name}-id`,
    version_id: 'v1',
    name,
    dtype,
    visible,
    ordinal: 0,
    nullable: true,
  }) as DatasetField

/**
 * `useSourceColumns` 现在一次请求出**两份**表：列名（补全用）与列类型（界面用它把算不了的置灰）。
 * 两件事都值得钉住——尤其是"读失败的版本不许进缓存"那条，它踩过一次坑。
 */
describe('useSourceColumns', () => {
  let client: QueryClient
  let wrapper: ReturnType<typeof queryWrapper>
  beforeEach(() => {
    vi.clearAllMocks()
    client = createTestQueryClient()
    wrapper = queryWrapper(client)
  })

  it('列名与类型一次拉齐；不可见字段两份都不进', async () => {
    mockApi.listVersionFields.mockResolvedValue([
      field('gmv', 'decimal'),
      field('站点', 'string'),
      field('隐藏列', 'string', false),
    ])
    const { result } = renderHook(() => useSourceColumns(['v1']), { wrapper })
    await waitFor(() => expect(result.current.columns.v1).toEqual(['gmv', '站点']))
    expect(result.current.dtypes.v1).toEqual({ gmv: 'decimal', 站点: 'string' })
  })

  it('读失败的版本**不进表**（不是 `[]`，而是"压根没这一项"），重新打开编辑器时会再读', async () => {
    mockApi.listVersionFields.mockRejectedValueOnce(new Error('IPC 挂了'))
    const first = renderHook(({ ids }: { ids: string[] }) => useSourceColumns(ids), {
      initialProps: { ids: ['v1'] },
      wrapper,
    })
    // 等这次读真的失败落地，再看结果（只等"发出去了"会在失败到来之前就断言，什么都测不到）
    await waitFor(() =>
      expect(client.getQueryState(queryKeys.versionFields('v1'))?.status).toBe('error'),
    )
    // 失败之后：没有 v1 这一项（若记成 `[]`，这个版本在本次编辑里就像"没有字段"，补全永远补不上）
    expect('v1' in first.result.current.columns).toBe(false)

    // 同一次编辑里加了来源：新版本照常读
    mockApi.listVersionFields.mockResolvedValue([field('gmv', 'decimal')])
    first.rerender({ ids: ['v1', 'v2'] })
    await waitFor(() => expect(first.result.current.columns.v2).toEqual(['gmv']))
    first.unmount()

    // 关掉再打开：失败的那个版本重新读，这次补上
    const again = renderHook(() => useSourceColumns(['v1']), { wrapper })
    await waitFor(() => expect(again.result.current.columns.v1).toEqual(['gmv']))
  })

  it('已经拿到过的版本不重复请求', async () => {
    mockApi.listVersionFields.mockResolvedValue([field('gmv', 'decimal')])
    const { result, rerender } = renderHook(() => useSourceColumns(['v1']), { wrapper })
    await waitFor(() => expect(result.current.columns.v1).toEqual(['gmv']))
    rerender()
    rerender()
    expect(mockApi.listVersionFields).toHaveBeenCalledTimes(1)
  })
})
