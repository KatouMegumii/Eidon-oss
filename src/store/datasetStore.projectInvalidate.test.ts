import { beforeEach, describe, expect, it, vi } from 'vitest'
import { datasetApi } from '../lib/datasetApi'
import { queryClient } from '../lib/queryClient'
import { queryKeys } from '../lib/queryKeys'
import { useDatasetStore } from './datasetStore'

/**
 * 引用关系变更后必须让"项目内数据集"缓存失效（2026-11-02，TanStack Query 第四刀）。
 *
 * 为什么单独钉：`datasets` 那组四件套删掉之后，"加了引用列表就出现 / 删了引用列表就少一行"
 * 完全由 `invalidateQueries` 承担。原来页面还会顺手 `load(projectId)`，现在没了 ——
 * 所以这一行没人测就等于静默丢失（界面上就是"加了引用但列表不变"）。
 *
 * 注入验证：删掉 `addLink` 里那行 invalidate → 本条红。
 */
vi.mock('../lib/datasetApi', () => ({
  datasetApi: {
    addLink: vi.fn(),
    removeLink: vi.fn(),
    listAll: vi.fn(),
    list: vi.fn(),
    create: vi.fn(),
    remove: vi.fn(),
    archive: vi.fn(),
    rename: vi.fn(),
    get: vi.fn(),
    usage: vi.fn(),
  },
}))

const api = vi.mocked(datasetApi)

describe('datasetStore · 引用变更让项目列表失效', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
    api.addLink.mockResolvedValue(undefined as never)
  })

  it('加引用后失效该项目的列表', async () => {
    const spy = vi.spyOn(queryClient, 'invalidateQueries')
    await useDatasetStore.getState().addLink('p1', 'd1')
    expect(spy).toHaveBeenCalledWith({ queryKey: queryKeys.projectDatasets('p1') })
  })

  it('加 / 删引用后**每个**数据集的使用情况都失效（2026-11-04）', async () => {
    // 原来失效的是 `queryKeys.datasetUsage()` = `['dataset-usage', null]`，按前缀只匹配"没有 id"那份，
    // 详情页正缓存着的 `['dataset-usage', 'd1']` 一份都没刷到。反向：改回 `queryKeys.datasetUsage()` → 红。
    api.removeLink.mockResolvedValue(true as never)
    for (const act of [
      () => useDatasetStore.getState().addLink('p1', 'd1'),
      () => useDatasetStore.getState().removeLink('p1', 'd1'),
    ]) {
      queryClient.setQueryData(queryKeys.datasetUsage('d1'), { projects: [] })
      queryClient.setQueryData(queryKeys.datasetUsage('d2'), { projects: [] })
      await act()
      expect(queryClient.getQueryState(queryKeys.datasetUsage('d1'))?.isInvalidated).toBe(true)
      expect(queryClient.getQueryState(queryKeys.datasetUsage('d2'))?.isInvalidated).toBe(true)
      queryClient.clear()
    }
  })
})
