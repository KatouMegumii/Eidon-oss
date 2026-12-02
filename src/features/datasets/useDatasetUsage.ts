import { useQuery } from '@tanstack/react-query'
import { datasetApi } from '../../lib/datasetApi'
import { queryKeys } from '../../lib/queryKeys'

/**
 * 数据集的使用情况（TanStack Query 第一刀，2026-11-02，评审第 4 条）。
 *
 * 挑它做第一刀的理由：`datasetStore` 里那组 `usage / usageLoading / usageError / usageSeq`
 * 只有一个消费者（`useDatasetDetail`），且测试里**没有**任何"同步播种 store"的写法 ——
 * 迁移不会牵动测试形状（`workspace` 那组就是因为 6 处同步播种才先放下的）。
 *
 * `enabled: !!datasetId`：没有选中数据集时不发请求（原来靠调用点自己判空）。
 * 缓存按 id 分 key：切数据集再切回来不用重取，`seq` 那套"丢掉过期响应"的守卫也就可以删了。
 */
export function useDatasetUsage(datasetId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.datasetUsage(datasetId),
    queryFn: () => datasetApi.usage(datasetId as string),
    enabled: Boolean(datasetId),
  })
}
