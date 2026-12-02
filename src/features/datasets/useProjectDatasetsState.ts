import { useQuery, useQueryClient } from '@tanstack/react-query'
import { datasetApi, type DatasetSummary } from '../../lib/datasetApi'
import { queryKeys, queryScopes } from '../../lib/queryKeys'
import { useDatasetStore } from '../../store/datasetStore'

/**
 * 项目概览的取数（TanStack Query 第四刀，2026-11-02）。
 *
 * 替掉 `datasetStore` 的 `datasets / loading / error / projectId / load`（只有这一页用）。
 * 顺带把"引用 / 取消引用"的回调也收进来：页面只负责接线（判据 7），
 * 否则光是几个内联箭头就把路由页顶过 200 行上限。
 */
export function useProjectDatasetsState(projectId: string | undefined) {
  const query = useQuery<DatasetSummary[]>({
    queryKey: queryKeys.projectDatasets(projectId),
    queryFn: () => datasetApi.list(projectId as string),
    enabled: Boolean(projectId),
  })
  const removeLink = useDatasetStore((state) => state.removeLink)
  const reload = () => void query.refetch()
  // 弹窗里的加 / 撤销直接打 API（不刷本页列表，弹窗才不会被卸载），但数据集的使用情况变了，得失效
  const queryClient = useQueryClient()
  const usageChanged = () =>
    void queryClient.invalidateQueries({ queryKey: queryScopes.datasetUsage })

  return {
    datasets: query.data ?? [],
    loading: query.isPending,
    removeLink,
    reload,
    onAdd: async (datasetId: string) => {
      await datasetApi.addLink(projectId as string, datasetId)
      usageChanged()
    },
    onRemove: async (datasetId: string) => {
      await datasetApi.removeLink(projectId as string, datasetId)
      usageChanged()
    },
  }
}
