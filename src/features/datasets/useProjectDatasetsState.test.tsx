import { describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { queryKeys, queryScopes } from '../../lib/queryKeys'
import { createTestQueryClient, queryWrapper } from '../../test/renderWithQuery.testkit'
import { useProjectDatasetsState } from './useProjectDatasetsState'

vi.mock('../../lib/datasetApi', () => ({
  datasetApi: {
    list: vi.fn(async () => []),
    addLink: vi.fn(async () => undefined),
    removeLink: vi.fn(async () => true),
  },
}))

/**
 * 项目概览「引用数据集」弹窗里的加 / 撤销（2026-11-04）。
 *
 * 弹窗直接打 API、故意不刷本页列表（刷了弹窗会被卸载），但被加 / 被撤的那个数据集的使用情况变了：
 * 原来什么都没失效，回到它的详情页最多 30 秒内还显示旧的引用项目。
 * 反向：去掉 `usageChanged()` → 红。
 */
describe('useProjectDatasetsState · 弹窗里加 / 撤销引用', () => {
  it('让数据集的使用情况失效', async () => {
    const client = createTestQueryClient()
    // 测试 client 的 gcTime 是 0：没人订阅的缓存会被立刻回收，这里要它活到断言
    client.setQueryDefaults(queryScopes.datasetUsage, { gcTime: Infinity })
    const { result } = renderHook(() => useProjectDatasetsState('p1'), {
      wrapper: queryWrapper(client),
    })
    for (const act_ of [() => result.current.onAdd('d1'), () => result.current.onRemove('d1')]) {
      client.setQueryData(queryKeys.datasetUsage('d1'), { projects: [] })
      await act(act_)
      expect(client.getQueryState(queryKeys.datasetUsage('d1'))?.isInvalidated).toBe(true)
      client.removeQueries({ queryKey: queryKeys.datasetUsage('d1') })
    }
  })
})
