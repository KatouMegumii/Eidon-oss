import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { chartStyleOf } from '../../lib/chartProps'
import type { AnalysisProps } from '../../lib/chartProps'
import { datasetApi } from '../../lib/datasetApi'
import { chartApi } from '../../lib/chartApi'
import { specReady, toQueryPlan } from '../../lib/chartSpec'
import { queryKeys } from '../../lib/queryKeys'
import { buildChartModel, type ChartModel } from './chartModel'

/**
 * 图表取数与摊平（2026-11-20 从 `ChartNodeBody` 抽出）。
 *
 * 画布和右栏「样式」都要知道**真实的系列**（列值 × 指标），但只能打一次 DuckDB：
 * 两边共用同一个 `chartQuery(fingerprint)` 缓存键，先到的那边发起、另一边直接读。
 * 这也是系列覆盖能按系列 id 存的前提 —— 面板不再靠 `specValues` 猜。
 */
export function useChartModel(spec: AnalysisProps) {
  const datasets = useQuery({
    queryKey: queryKeys.workspaceDatasets(false),
    queryFn: () => datasetApi.listAll(false),
    staleTime: 60_000,
  })

  const versionId =
    spec.version_id ??
    (datasets.data ?? []).find((d) => d.id === spec.dataset_id)?.latest_version_id ??
    null

  const ready = specReady(spec) && Boolean(versionId)
  const plan = useMemo(
    () => (ready && versionId ? toQueryPlan(spec, versionId) : null),
    [ready, versionId, spec],
  )
  const fingerprint = plan ? JSON.stringify(plan) : ''

  const query = useQuery({
    queryKey: queryKeys.chartQuery(fingerprint),
    queryFn: () => chartApi.run(plan as NonNullable<typeof plan>),
    enabled: ready,
    // 同一份计划的图看的是同一份数据：换页签回来不重跑。
    staleTime: 60_000,
  })

  const model: ChartModel | null = useMemo(
    () => (query.data?.data ? buildChartModel(spec, query.data.data, chartStyleOf(spec)) : null),
    [query.data, spec],
  )

  return { datasets, versionId, ready, plan, query, model }
}
