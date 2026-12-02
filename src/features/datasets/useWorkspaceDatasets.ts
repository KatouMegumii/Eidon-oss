import { useQuery } from '@tanstack/react-query'
import { datasetApi, type DatasetSummary } from '../../lib/datasetApi'
import { queryKeys } from '../../lib/queryKeys'

/**
 * 工作区数据集列表（TanStack Query 第二刀，2026-11-02）。
 *
 * 替掉 `datasetStore` 里的 `workspace / workspaceLoading / workspaceError / workspaceSeq`：
 * 缓存、去重、失效都是 query 自带的，`seq` 那套"丢掉过期响应"不再需要。
 * key 带 `includeArchived`：不归档 / 含归档是两份数据，不能共用缓存。
 */
export function useWorkspaceDatasets(includeArchived = false) {
  return useQuery<DatasetSummary[]>({
    queryKey: queryKeys.workspaceDatasets(includeArchived),
    queryFn: () => datasetApi.listAll(includeArchived),
  })
}
