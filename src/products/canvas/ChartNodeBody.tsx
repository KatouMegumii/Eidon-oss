import type { AnalysisProps } from '../../lib/pageLayoutApi'
import { specReady } from '../../lib/chartSpec'
import { ChartFrame } from './chartNodeRender'
import { useChartModel } from './useChartModel'

/**
 * 画布上的图表组件（`NodeKind::analysis`，2026-11-18）。
 *
 * 三态，**都如实说**：
 * - 还没绑数据集 / 没选通道 → 一句"去右栏选"，不画假图；
 * - 计划有问题（列不存在等）→ 逐条列出来，不是一句"加载失败"；
 * - 有数据 → 画。
 *
 * 取数走 TanStack Query，key = `QueryPlan` 指纹：拖动画布 / 改样式**不会重跑查询**，
 * 只有通道真的变了才重新打 DuckDB（否则每次像素级拖拽都要打一发）。
 */
export function ChartNodeBody({
  spec,
  width,
  height,
}: {
  spec: AnalysisProps
  /** 节点在页面坐标系里的尺寸：直接拿来当 viewBox，图形与文字都不会被拉变形。 */
  width: number
  height: number
}) {
  // 取数与摊平走共享 hook（右栏「样式」也读同一份缓存，见 `useChartModel`）。
  const { datasets, ready, query } = useChartModel(spec)

  if (!specReady(spec)) {
    return (
      <div className="chart-node chart-node--empty">
        <span>{spec.dataset_id ? '去右栏选分类轴与数值轴' : '去右栏选一个数据集'}</span>
      </div>
    )
  }
  if (!ready) {
    return (
      <div className="chart-node chart-node--empty">
        <span>{datasets.isPending ? '正在读取数据集…' : '这份数据集还没有可用的版本'}</span>
      </div>
    )
  }
  if (query.isPending) {
    return (
      <div className="chart-node chart-node--empty">
        <span>正在取数…</span>
      </div>
    )
  }
  if (query.error) {
    return (
      <div className="chart-node chart-node--empty chart-node--err">
        <span>{query.error instanceof Error ? query.error.message : '取数失败'}</span>
      </div>
    )
  }
  const data = query.data
  if (!data) return null
  if (data.issues.length > 0) {
    return (
      <div className="chart-node chart-node--empty chart-node--err">
        {/* 一次给全，逐条列出来 —— "只报第一个"会让人改一轮再撞一轮 */}
        {data.issues.map((i, idx) => (
          <span key={`${i.target}-${idx}`}>{i.message}</span>
        ))}
      </div>
    )
  }
  if (!data.data) return null

  return <ChartFrame spec={spec} data={data.data} width={width} height={height} />
}
