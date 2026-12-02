/**
 * 图表的人话摘要（2026-11-20 续 agent 工具面）。
 *
 * 确认卡上写"要改什么"、工具结果里写"改成了什么"、`get_chart` 里给"现在是什么" ——
 * 三处共用这一份，避免同一个说法在三个文件里各写一遍（写歪一处用户就看到两套口径）。
 */
import type { AnalysisProps, ChartMark, ChartStyle } from '../pageLayoutApi'
import { chartStyleOf } from '../chartProps'
import { specCols, specRows, specValues } from '../chartSpec'
import type { PlanFilter } from '../queryPlan'
import type { ChartPatch } from './chartSpecOps'
import { describeStylePatch } from './chartStyleEdit'

const MARK_LABEL: Record<ChartMark, string> = {
  bar: '条形图',
  line: '折线图',
  area: '面积图',
  pie: '饼图',
  table: '数据表',
}

const AGG_LABEL: Record<string, string> = {
  sum: '合计',
  avg: '均值',
  min: '最小',
  max: '最大',
  count: '计数',
  count_distinct: '去重',
}

export const markLabel = (mark: string): string => MARK_LABEL[mark as ChartMark] ?? mark

export const aggLabel = (agg?: string | null): string => AGG_LABEL[agg ?? 'sum'] ?? '合计'

/** 图表的**真配置**（含样式）—— `get_chart` 的 details。 */
export interface ChartConfigView {
  node_id: string
  name: string
  mark: string
  dataset_id: string
  version_id: string | null
  rows: string[]
  cols: string[]
  values: { field: string; agg: string }[]
  topn: {
    on: boolean
    n: number | null
    by: { field: string; agg: string } | null
    group: string | null
    dir: 'desc' | 'asc'
  }
  filters: PlanFilter[]
  calc: { name: string; agg: string; field: string; partition_by: string[] }[]
  style: ChartStyle
}

/** 现有图表 → 读回给模型的形状（样式给全，模型才知道"现在是什么"）。 */
export function chartConfigView(
  nodeId: string,
  name: string,
  spec: AnalysisProps,
): ChartConfigView {
  return {
    node_id: nodeId,
    name,
    mark: spec.mark,
    dataset_id: spec.dataset_id,
    version_id: spec.version_id ?? null,
    rows: specRows(spec),
    cols: specCols(spec),
    values: specValues(spec).map((v) => ({ field: v.field.trim(), agg: v.agg ?? 'sum' })),
    topn: {
      on: Boolean(spec.topn),
      n: spec.topn_n ?? null,
      by: spec.topn_by?.field
        ? { field: spec.topn_by.field, agg: spec.topn_by.agg ?? 'sum' }
        : null,
      group: spec.topn_group ?? null,
      dir: spec.topn_dir === 'asc' ? 'asc' : 'desc',
    },
    filters: spec.filters ?? [],
    calc: (spec.calc ?? []).map((c) => ({
      name: c.name,
      agg: c.agg,
      field: c.field,
      partition_by: c.partition_by ?? [],
    })),
    style: chartStyleOf(spec),
  }
}

/** 一句人话：这是什么图、按什么分组、算什么、怎么取前几。 */
export function describeChart(spec: AnalysisProps): string {
  const values = specValues(spec).map((v) => `${v.field}（${aggLabel(v.agg)}）`)
  const parts = [markLabel(spec.mark)]
  const rows = specRows(spec)
  if (rows.length) parts.push(`行 ${rows.join(' / ')}`)
  const cols = specCols(spec)
  if (cols.length) parts.push(`列 ${cols.join(' / ')}`)
  if (values.length) parts.push(`值 ${values.join('、')}`)
  if (spec.topn) parts.push(`Top ${spec.topn_n ?? spec.limit ?? 10}`)
  const filters = spec.filters?.length ?? 0
  if (filters > 0) parts.push(`筛选 ${filters} 条`)
  return parts.join(' · ')
}

/** 补丁的一句话预览（确认卡用）：只念**要改的那几项**，不把整份配置再抄一遍。 */
export function describeChartPatch(patch: ChartPatch): string {
  const parts: string[] = []
  if (patch.mark) parts.push(`改成${markLabel(patch.mark)}`)
  if (patch.dataset_id) parts.push(`数据源换为 ${patch.dataset_id}`)
  if (patch.rows) parts.push(`行 ${patch.rows.join(' / ') || '（清空）'}`)
  if (patch.cols) parts.push(`列 ${patch.cols.join(' / ') || '（清空）'}`)
  if (patch.values) {
    parts.push(
      `值 ${patch.values.map((v) => `${v.field}（${aggLabel(v.agg)}）`).join('、') || '（清空）'}`,
    )
  }
  if (patch.topn !== undefined) {
    parts.push(patch.topn ? `开 Top N（前 ${patch.topn_n ?? 10}）` : '关 Top N')
  } else if (patch.topn_n !== undefined) {
    parts.push(`Top N 改为前 ${patch.topn_n ?? 10}`)
  }
  if (patch.topn_group !== undefined) {
    parts.push(patch.topn_group ? `按 ${patch.topn_group} 分组取前几` : '不再分组取前几')
  }
  if (patch.topn_by) parts.push(`排序指标 ${patch.topn_by.field}`)
  if (patch.filters) parts.push(`筛选 ${patch.filters.length} 条`)
  if (patch.calc) parts.push(`计算字段 ${patch.calc.length} 个`)
  if (patch.style) parts.push(describeStylePatch(patch.style))
  return parts.join('；') || '没有实际改动'
}
