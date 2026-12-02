import { useQuery } from '@tanstack/react-query'
import { datasetApi } from '../lib/datasetApi'
import { queryKeys } from '../lib/queryKeys'

/**
 * 单个数据集的详情（TanStack Query 第三刀，2026-11-02）。
 *
 * 替掉 `datasetStore` 的 `detail / detailLoading / detailError / detailSeq`。
 * key 按 id 分，切回来命中缓存；`seq` 那套"丢掉过期响应"由 query 保证。
 *
 * 注意：**外壳不调用它**。顶部标题要的名字由详情页取到后写回 store 的
 * `detailName`（见 `useDatasetDetail`）—— 外壳是全量渲染的常驻组件，
 * 让它订阅 query/缓存会带来"每个 query 事件都重渲染整棵树"的代价（实测过：
 * `App.test` 的两条 toast 用例因此拿不到 toast）。
 */
export function useDatasetDetailQuery(datasetId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.datasetDetail(datasetId),
    queryFn: () => datasetApi.get(datasetId as string),
    enabled: Boolean(datasetId),
  })
}
