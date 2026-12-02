/**
 * 图表组件的属性与样式（2026-11-20 从 `pageLayoutApi` 拆出）。
 *
 * 与 Rust `domain::chart_node` 一一对应：`ChartStyle` 对 `ChartStyle`、
 * `AnalysisProps` 对 `ChartNodeSpec`（那边 `deny_unknown_fields`，这里多一个键保存时会被拒）。
 * 拆出来是因为 `pageLayoutApi` 已经贴着 400 行上限，而图表这一块还在长（多维度 / Top N）。
 *
 * 样式字段的口径（2026-11-20 补全）：
 * - **颜色一律存空串 = 跟随主题**：空串不写死任何色值，渲染层回落到 `--chart-*` / 文字 token；
 * - 数字都有范围，Rust 侧同一套范围校验（前端只是别让人输入越界值）；
 * - `title` 是旧字段：旧页面只存布尔（自动标题）。新面板用 `title_text`，
 *   非空就画文字，空串 + `title=true` 才回落旧行为。
 */
import type { PlanCalc, PlanFilter } from './queryPlan'

/** 图表画法。**换画法不动通道** —— 条形 ⇄ 折线 ⇄ 面积 ⇄ 饼 ⇄ 表共用 X / Y / 拆分。 */
export type ChartMark = 'bar' | 'line' | 'area' | 'pie' | 'table'

/** Y 轴通道：字段 + 聚合方式。 */
export interface ChartYChannel {
  field: string
  agg?: string | null
}

/**
 * 计算字段（图表的「自定义维度 / 指标」，2026-11-20）。
 *
 * 与 Rust `domain::query_plan::CalcField` 同形：**结构化描述**，不是 SQL ——
 * `agg(field) OVER (PARTITION BY partition_by)` 由后端拼成一层派生列，
 * 之后它在行 / 列 / 值里就是一个普通字段（当维度 = 按它分组，当指标 = 再聚合它）。
 */
export type ChartCalcField = PlanCalc

/** 单个系列的样式覆盖；`key` = 指标字段名（一张图里一个指标一份）。 */
export interface ChartSeriesStyle {
  key: string
  /** 空 = 用配色板那一档。 */
  color?: string | null
  /** 空 / `inherit` = 跟随图表类型。 */
  shape?: 'inherit' | 'bar' | 'line' | 'area' | null
  /** 空 / `inherit` = 左轴。 */
  axis?: 'inherit' | 'left' | 'right' | null
}

/**
 * 图表样式（与 Rust `domain::chart_node::ChartStyle` 一一对应，字段名 snake_case）。
 *
 * 全部有默认值：少传几个键不该存不进去（老数据 / 将来加字段都靠这个）。
 */
export interface ChartStyle {
  dir: 'v' | 'h'
  bar_width: number
  bar_radius: number
  bar_gap: number
  stack: 'group' | 'stack'
  y_axis: boolean
  grid: boolean
  x_axis: boolean
  num_format: 'auto' | 'raw' | 'full' | 'wan' | 'yi' | 'pct' | 'fix0' | 'fix1' | 'fix2'
  digits: number
  /** 自动小数：去掉尾随 0；关掉 = 固定位数。 */
  digits_auto: boolean
  prefix: string
  suffix: string
  label: boolean
  label_pos: 'outside' | 'inside'
  label_size: number
  label_color: string
  legend: boolean
  legend_position: 'top' | 'bottom' | 'right'
  legend_size: number
  legend_color: string
  palette: 'blue' | 'teal' | 'mono'
  title: boolean
  title_text: string
  title_align: 'left' | 'center' | 'right'
  title_size: number
  title_color: string
  padding: number
  tooltip: boolean
  x_title: string
  y_title: string
  right_title: string
  x_angle: number
  axis_size: number
  axis_color: string
  y_min: number | null
  y_max: number | null
  right_min: number | null
  right_max: number | null
  grid_color: string
  grid_style: 'solid' | 'dash' | 'dot'
  grid_direction: 'horizontal' | 'vertical' | 'both'
  grid_width: number
  reference_value: number | null
  reference_label: string
  reference_color: string
  reference_axis: 'left' | 'right'
  line_shape: 'straight' | 'step' | 'smooth'
  connect_nulls: boolean
  line_width: number
  points: boolean
  area_opacity: number
  area_line_width: number
  donut: number
  /** 饼图用哪个指标（字段名）；空 = 第一个指标。 */
  pie_series: string
  table_density: 'compact' | 'normal' | 'roomy'
  table_font: number
  table_header: string
  stripes: boolean
  row_lines: boolean
  table_format: 'none' | 'bars' | 'threshold'
  /** 条件格式应用到哪个指标（字段名）；空 = 所有指标。 */
  table_metric: string
  table_threshold: number
  table_accent: string
  background: string
  border_color: string
  border_width: number
  radius: number
  series: ChartSeriesStyle[]
  /** 系列顺序（指标字段名）。空 = 按 values 顺序。 */
  series_order: string[]
}

export const DEFAULT_CHART_STYLE: ChartStyle = {
  dir: 'v',
  bar_width: 62,
  bar_radius: 4,
  bar_gap: 10,
  stack: 'group',
  y_axis: true,
  grid: true,
  x_axis: true,
  num_format: 'auto',
  digits: 1,
  digits_auto: true,
  prefix: '',
  suffix: '',
  label: false,
  label_pos: 'outside',
  label_size: 11,
  label_color: '',
  legend: false,
  legend_position: 'bottom',
  legend_size: 11,
  legend_color: '',
  palette: 'blue',
  title: false,
  title_text: '',
  title_align: 'left',
  title_size: 15,
  title_color: '',
  padding: 16,
  tooltip: true,
  x_title: '',
  y_title: '',
  right_title: '',
  x_angle: 0,
  axis_size: 11,
  axis_color: '',
  y_min: null,
  y_max: null,
  right_min: null,
  right_max: null,
  grid_color: '',
  grid_style: 'solid',
  grid_direction: 'horizontal',
  grid_width: 1,
  reference_value: null,
  reference_label: '',
  reference_color: '',
  reference_axis: 'left',
  line_shape: 'straight',
  connect_nulls: false,
  line_width: 2,
  points: true,
  area_opacity: 18,
  area_line_width: 2,
  donut: 0,
  pie_series: '',
  table_density: 'normal',
  table_font: 12,
  table_header: '',
  stripes: true,
  row_lines: true,
  table_format: 'none',
  table_metric: '',
  table_threshold: 0,
  table_accent: '',
  background: '',
  border_color: '',
  border_width: 0,
  radius: 0,
  series: [],
  series_order: [],
}

/**
 * 读样式：**永远给全字段**。
 *
 * 旧页面（或单测里的手写 fixture）只有一部分键；读的时候在这里补齐，
 * 渲染层 / 面板就不用到处写 `style.xxx ?? default`（写漏一个就是运行时 undefined）。
 */
export function chartStyleOf(spec: Pick<AnalysisProps, 'style'>): ChartStyle {
  return { ...DEFAULT_CHART_STYLE, ...(spec.style ?? {}) }
}

/**
 * 图表组件的属性：**绑数据集 + 通道映射**，不存数据本身。
 *
 * 与 Rust `domain::chart_node::ChartNodeSpec` 一一对应（那边 `deny_unknown_fields`，
 * 这里多一个键就会在保存时被拒）。通道全是数组；`x` / `y` / `split` / `limit` 是旧页面的键，
 * 读时经 `chartSpec` 折进数组（见 `ChartNodeSpec::row_dims`）。
 */
export interface AnalysisProps {
  dataset_id: string
  /** `null` = 跟随最新版本；有值 = 钉住那一个版本。 */
  version_id?: string | null
  mark: ChartMark
  /** 行：分组维度（分类轴），顺序即嵌套顺序。 */
  rows?: string[] | null
  cols?: string[] | null
  values?: ChartYChannel[] | null
  /** @deprecated 旧页面的单通道；新写的一律只写数组。 */
  x?: string | null
  y?: ChartYChannel | null
  split?: string | null
  /** @deprecated 旧页面的行数上限；新的 Top N 用下面这组。 */
  limit?: number | null
  /** Top N：开着才排序 + 截取；关着 = 全部行、按查询返回顺序。 */
  topn?: boolean
  /** 取前几行（每组）。 */
  topn_n?: number | null
  /** 按哪个指标排（必须是 values 里的）；空 = 第一个指标。 */
  topn_by?: ChartYChannel | null
  /** 按哪个行维度分组取前 N；空 = 全局 Top N。 */
  topn_group?: string | null
  /** `desc` 取最大的 N 行（默认）/ `asc` 取最小的。 */
  topn_dir?: 'desc' | 'asc' | null
  /**
   * 「筛选」通道（2026-11-20）：与 `PlanFilter` 同形，顺序即条件顺序
   * （`logic` 是"与前一条怎么连"）。字段名全交给后端对着版本 schema 校验。
   */
  filters?: PlanFilter[] | null
  /** 「自定义维度 / 指标」的计算字段（最多 4 个；名字不能与已有字段重名）。 */
  calc?: ChartCalcField[] | null
  style: ChartStyle
}
