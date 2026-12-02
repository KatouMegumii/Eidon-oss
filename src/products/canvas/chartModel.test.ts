import { describe, expect, it } from 'vitest'
import { DEFAULT_CHART_STYLE, type AnalysisProps } from '../../lib/pageLayoutApi'
import type { QueryData } from '../../lib/queryPlan'
import { buildChartModel, pieSeriesOf } from './chartModel'

/**
 * 图表摊平（2026-11-20）：行 × 列 × 指标 → 分类 / 系列。
 *
 * 这些断言钉的是**顺序与空位**：分类顺序 = 后端返回顺序（Top N 的组内顺序），
 * 缺数据的分类留 null（`connect_nulls` 才有意义），颜色序号在排序之后分配。
 */
function spec(patch: Partial<AnalysisProps> = {}): AnalysisProps {
  return {
    dataset_id: 'ds-1',
    version_id: 'v1',
    mark: 'bar',
    rows: ['region'],
    cols: ['channel'],
    values: [
      { field: 'gmv', agg: 'sum' },
      { field: 'profit', agg: 'sum' },
    ],
    style: DEFAULT_CHART_STYLE,
    ...patch,
  }
}

const data: QueryData = {
  version_id: 'v1',
  columns: [
    { name: 'region', dtype: 'string', kind: 'dimension' },
    { name: 'channel', dtype: 'string', kind: 'dimension' },
    { name: 'gmv', dtype: 'decimal', kind: { measure: 'sum' } },
    { name: 'profit', dtype: 'decimal', kind: { measure: 'sum' } },
  ],
  rows: [
    ['华东', '线上', 100, 10],
    ['华东', '线下', 50, 8],
    ['华南', '线上', 80, 6],
  ],
  run: { status: 'succeeded', row_count: 3, elapsed_ms: 1, limit: 1000 },
  quality: [],
}

describe('buildChartModel', () => {
  it('分类保持后端顺序，系列按列值 × 指标摊平', () => {
    const model = buildChartModel(spec(), data, DEFAULT_CHART_STYLE)
    expect(model.categories).toEqual(['华东', '华南'])
    // 默认按「列值分组、组内按值通道」出现（与原型一致）
    expect(model.series.map((s) => s.name)).toEqual([
      '线上 · gmv',
      '线上 · profit',
      '线下 · gmv',
      '线下 · profit',
    ])
    expect(model.series[0]!.values).toEqual([100, 80])
    // 华南没有「线下」：留 null，而不是补 0
    expect(model.series[2]!.values).toEqual([50, null])
    expect(model.series[0]!.id).toBe(JSON.stringify(['线上', 'gmv']))
    expect(model.categoryParts).toEqual([['华东'], ['华南']])
  })

  it('series_order 排指标；颜色序号在排序之后分配', () => {
    const style = { ...DEFAULT_CHART_STYLE, series_order: ['profit', 'gmv'] }
    const model = buildChartModel(spec(), data, style)
    expect(model.series.map((s) => s.name)).toEqual([
      '线上 · profit',
      '线下 · profit',
      '线上 · gmv',
      '线下 · gmv',
    ])
    expect(model.series.map((s) => s.colorIndex)).toEqual([0, 1, 2, 3])
  })

  it('每个「列值 × 指标」一个系列 id；自动小数从值里数', () => {
    const model = buildChartModel(spec(), data, DEFAULT_CHART_STYLE)
    expect(new Set(model.series.map((s) => s.id)).size).toBe(4)
    expect(model.series[1]!.id).toBe(JSON.stringify(['线上', 'profit']))
    expect(model.series.every((s) => s.digits === 0)).toBe(true)
    const decimal: QueryData = {
      ...data,
      rows: [['华东', '线上', 1.25, 0.5]],
    }
    const one = buildChartModel(spec(), decimal, DEFAULT_CHART_STYLE)
    expect(one.series.find((s) => s.field === 'gmv')?.digits).toBe(2)
    expect(one.series.find((s) => s.field === 'profit')?.digits).toBe(1)
  })

  it('饼图选中的是「列值 × 指标」的真实系列（老字段名也能认）', () => {
    const model = buildChartModel(spec(), data, DEFAULT_CHART_STYLE)
    expect(pieSeriesOf(model, DEFAULT_CHART_STYLE)?.name).toBe('线上 · gmv')
    expect(pieSeriesOf(model, { ...DEFAULT_CHART_STYLE, pie_series: 'profit' })?.values).toEqual([
      10, 6,
    ])
    const offline = JSON.stringify(['线下', 'gmv'])
    expect(pieSeriesOf(model, { ...DEFAULT_CHART_STYLE, pie_series: offline })?.values).toEqual([
      50,
      null,
    ])
    expect(pieSeriesOf(model, { ...DEFAULT_CHART_STYLE, pie_series: 'missing' })?.name).toBe(
      '线上 · gmv',
    )
  })
})
