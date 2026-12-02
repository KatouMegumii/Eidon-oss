import type { AnalysisProps, ChartStyle, ChartYChannel } from '../../lib/chartProps'
import { chartStyleOf } from '../../lib/chartProps'
import { measureLabels, specCols, specRows, specValues } from '../../lib/chartSpec'
import type { QueryData } from '../../lib/queryPlan'

/**
 * 图表的数据摊平（2026-11-20，样式面板补全时从 `chartNodeRender` 抽出）。
 *
 * 这里**只做纯换算**：`QueryData` + 通道 → 分类 / 系列。渲染层与样式面板都读同一份，
 * 不用各自再解释一遍"行 × 列 × 指标"（解释两遍必然跑偏）。
 *
 * 系列的粒度 = **列值 × 指标**（2026-11-20 对齐原型）：`线上 · GMV` 与 `线下 · GMV`
 * 是两个系列，各自有颜色 / 图形 / 数值轴 / 顺序。`id` 用 JSON 数组做稳定键
 * （列值 + 指标字段），字段名里带分隔符也不会撞。
 */

/** 一个绘制系列。`id` 是样式覆盖与排序的键：`["线上","GMV"]`。 */
export interface ChartSeries {
  /** `JSON.stringify([...colValues, field])`：稳定、可读、不会与字段名撞。 */
  id: string
  /** 列维度值（没有「列」通道时是空数组）。 */
  colValues: string[]
  /** 列值拼起来用于图例：`线上`；没有列维度时为空串。 */
  colKey: string
  /** 指标字段名（老配置的 `style.series[].key` 可能还是它）。 */
  field: string
  agg: string
  /** 图例上的名字：`列值 · 指标`；没有列值时就是指标。 */
  name: string
  /** 指标自己的名字（表头用）：`GMV · 均值`。 */
  measureLabel: string
  /** 与 `ChartModel.categories` 一一对应；缺数据 = null。 */
  values: (number | null)[]
  /** 自动小数位（`digits_auto` 用）：从这一列的实际值里数出来的，最多 4 位。 */
  digits: number
  /** 调色板里的序号（排序之后才定，图例与图同色）。 */
  colorIndex: number
}

export interface ChartMeasure {
  field: string
  /** 系列名：非 `sum` 聚合会缀上聚合名（`GMV · 均值`）。 */
  label: string
  agg: string
}

export interface ChartModel {
  categories: string[]
  /** 每行的行维度值（表格每一维一列用）；没有行维度时是 `[['合计']]`。 */
  categoryParts: string[][]
  series: ChartSeries[]
  measures: ChartMeasure[]
  /** 行 / 列维度名（表格表头用）。 */
  rowLabels: string[]
  colLabels: string[]
  measureLabels: string[]
}

/** 行维度拼成的分类名；没有行维度 = 一行「合计」。 */
function categoryPartsOf(row: unknown[], rows: string[]): string[] {
  if (!rows.length) return ['合计']
  return rows.map((_, i) => String(row[i] ?? ''))
}

/**
 * 自动小数位：从实际值里数，但最多 4 位（`0.1+0.2` 那种浮点尾巴不跟到十几位）。
 * 计数类永远是 0。
 */
function autoDigits(values: (number | null)[], agg: string): number {
  if (agg === 'count' || agg === 'count_distinct') return 0
  let digits = 0
  for (const v of values) {
    if (v === null || !Number.isFinite(v)) continue
    const text = String(v)
    const dot = text.indexOf('.')
    if (dot < 0) continue
    digits = Math.max(digits, Math.min(4, text.length - dot - 1))
  }
  return digits
}

/**
 * 摊平。顺序：
 * 1. 后端返回顺序决定分类顺序（Top N 的组内顺序不能被前端再排一次打乱）；
 * 2. 系列默认按「列值分组、组内按值通道」出现；写了 `style.series_order` 就按它排
 *    （新键是系列 id；老页面存的指标字段名仍然认，会落到该字段的所有列系列上）；
 * 3. 颜色序号在排序**之后**分配 —— 图例与图必须同色。
 */
export function buildChartModel(
  spec: AnalysisProps,
  data: QueryData,
  styleArg?: ChartStyle,
): ChartModel {
  const style = styleArg ?? chartStyleOf(spec)
  const rows = specRows(spec)
  const cols = specCols(spec)
  const values = specValues(spec)
  const dims = [...rows]
  for (const col of cols) if (!dims.includes(col)) dims.push(col)
  const colDims = dims.slice(rows.length)
  const measureStart = dims.length
  const labels = measureLabels(values)
  const measures: ChartMeasure[] = values.map((v, i) => ({
    field: v.field,
    label: labels[i] ?? v.field,
    agg: v.agg ?? 'sum',
  }))

  const categories: string[] = []
  const categoryParts: string[][] = []
  const categoryIndex = new Map<string, number>()
  /** seriesId → 每个分类的累计值。 */
  const seriesMap = new Map<
    string,
    { series: Omit<ChartSeries, 'values' | 'colorIndex' | 'digits'>; cells: Map<number, number> }
  >()

  for (const row of data.rows) {
    const parts = categoryPartsOf(row, rows)
    const category = parts.filter(Boolean).join(' · ') || '合计'
    let ci = categoryIndex.get(category)
    if (ci === undefined) {
      ci = categories.length
      categories.push(category)
      categoryParts.push(parts)
      categoryIndex.set(category, ci)
    }
    const colValues = colDims.map((_, j) => String(row[rows.length + j] ?? ''))
    const colKey = colValues.filter(Boolean).join(' · ')
    for (let m = 0; m < values.length; m += 1) {
      const field = values[m]!.field
      const id = JSON.stringify([...colValues, field])
      // 系列名始终带指标：表格列头 / 图例都靠它区分同一列值下的多个指标。
      const name = [colKey, labels[m]].filter(Boolean).join(' · ') || labels[m]!
      let entry = seriesMap.get(id)
      if (!entry) {
        entry = {
          series: {
            id,
            colValues,
            colKey,
            field,
            agg: values[m]!.agg ?? 'sum',
            name,
            measureLabel: labels[m]!,
          },
          cells: new Map(),
        }
        seriesMap.set(id, entry)
      }
      const raw = Number(row[measureStart + m] ?? 0)
      const v = Number.isFinite(raw) ? raw : 0
      entry.cells.set(ci, (entry.cells.get(ci) ?? 0) + v)
    }
  }

  const order = style.series_order
  const rank = (series: Omit<ChartSeries, 'values' | 'colorIndex' | 'digits'>) => {
    if (!order.length) return 0
    const byId = order.indexOf(series.id)
    if (byId >= 0) return byId
    // 老配置：key 是指标字段名，落到该字段的所有列系列上
    const byField = order.indexOf(series.field)
    return byField < 0 ? order.length : byField
  }
  const series: ChartSeries[] = [...seriesMap.values()]
    .sort((a, b) => rank(a.series) - rank(b.series))
    .map((entry, colorIndex) => {
      const valuesOf = categories.map((_, ci) => entry.cells.get(ci) ?? null)
      return {
        ...entry.series,
        colorIndex,
        digits: autoDigits(valuesOf, entry.series.agg),
        values: valuesOf,
      }
    })

  return {
    categories,
    categoryParts,
    series,
    measures,
    rowLabels: rows,
    colLabels: colDims,
    measureLabels: labels,
  }
}

/**
 * 饼图选中的系列：`pie_series` 新存系列 id；老页面存字段名时退到该字段的第一个系列；
 * 都是空就取第一个系列（一个扇区配多个系列没有意义）。
 */
export function pieSeriesOf(model: ChartModel, style: ChartStyle): ChartSeries | null {
  const want = style.pie_series.trim()
  if (!want) return model.series[0] ?? null
  return (
    model.series.find((s) => s.id === want) ??
    model.series.find((s) => s.field === want) ??
    model.series[0] ??
    null
  )
}

/** 指标字段名：去重、保持 `values` 顺序（表格条件格式「应用指标」用）。 */
export function measureFields(values: ChartYChannel[]): string[] {
  return values.map((v) => v.field).filter((f, i, list) => list.indexOf(f) === i)
}
