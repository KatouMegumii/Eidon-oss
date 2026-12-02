import { beforeEach, describe, expect, it, vi } from 'vitest'
import { datasetApi } from '../lib/datasetApi'
import { queryClient } from '../lib/queryClient'
import { queryKeys } from '../lib/queryKeys'
import { useDatasetStore } from './datasetStore'

/**
 * 改完数据必须让列表缓存失效（2026-11-02，TanStack Query 迁移）。
 *
 * 为什么单独钉这一条：`workspace` 那组四件套删掉之后，"删完/归档完列表会刷新"
 * 由 `invalidateQueries` 承担。这句话如果没人测，就等于把原来 `loadWorkspace()`
 * 的行为静默丢了 —— 界面上表现为"删了还在"。所以直接断言失效被调用。
 *
 * 注入验证：删掉 `datasetStore.deleteDataset` 里那行 `invalidateQueries` → 本条红。
 */
vi.mock('../lib/datasetApi', () => ({
  datasetApi: { remove: vi.fn(), listAll: vi.fn(), archive: vi.fn(), rename: vi.fn() },
}))

const api = vi.mocked(datasetApi)

describe('datasetStore · 改完数据让列表失效', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('删除后失效工作区列表', async () => {
    api.remove.mockResolvedValue(undefined as never)
    const spy = vi.spyOn(queryClient, 'invalidateQueries')
    await useDatasetStore.getState().deleteDataset('d1')
    expect(spy).toHaveBeenCalledWith({ queryKey: queryKeys.workspaceDatasets() })
  })
})
