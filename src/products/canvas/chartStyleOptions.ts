import type { SelectOption } from '../../components/controls/Select'
import type { TabItem } from '../../components/controls/Tabs'
import { chartStyleOf } from '../../lib/chartProps'
import type {
  AnalysisProps,
  ChartSeriesStyle,
  ChartStyle,
  ChartYChannel,
} from '../../lib/chartProps'
import { specValues } from '../../lib/chartSpec'

/**
 * 图表「样式」面板的**纯选项与换算**（2026-11-20）。
 *
 * 面板只做三件事：把 `ChartStyle` 的枚举摊成选项、把一次改动写成**整份 style**、
 * 把系列覆盖 / 顺序算成下一份数组。全是纯函数 —— 值域与 Rust 侧校验同一套口径
 * （`domain::chart_node::ChartNodeSpec::validate`），改范围先改那边。
 */

/**
 * 面板取色块的**显示**回退：空串 = 跟随主题（见 `ChartStyle` 的口径），
 * 这一格只是别让面板空着，**永远不写进 spec**。
 */
export const COLOR_FALLBACK = '#8e8e93'

/**
 * 配色：三档，每档 6 段色条。
 *
 * 色条**只认 CSS 变量**（`styles/tokens.css` 的 `--chart-*`；灰阶那档借中性文字色），
 * 面板不写死任何一个色值 —— 深色 / 浅色主题各有一份变量，写死就只对一半。
 */
export const PALETTE_OPTIONS: {
  id: ChartStyle['palette']
  label: string
  swatches: string[]
}[] = [
  {
    id: 'blue',
    label: '蓝色',
    swatches: ['--chart-1', '--chart-2', '--chart-7', '--chart-4', '--chart-5', '--chart-6'],
  },
  {
    id: 'teal',
    label: '绿色',
    swatches: ['--chart-3', '--chart-2', '--chart-7', '--chart-4', '--chart-8', '--chart-5'],
  },
  {
    id: 'mono',
    label: '灰阶',
    swatches: [
      '--text-primary',
      '--text-secondary',
      '--text-tertiary',
      '--chart-8',
      '--separator-strong',
      '--separator-default',
    ],
  },
]

/** 样式分类。图形页在表格下换成「表格」，所以多两个键。 */
export type StyleCategory = 'form' | 'axis' | 'annotation' | 'appearance' | 'table' | 'format'

export const CHART_CATEGORIES: TabItem<StyleCategory>[] = [
  { id: 'form', label: '图形' },
  { id: 'axis', label: '坐标' },
  { id: 'annotation', label: '标注' },
  { id: 'appearance', label: '外观' },
]

export const TABLE_CATEGORIES: TabItem<StyleCategory>[] = [
  { id: 'table', label: '表格' },
  { id: 'format', label: '条件' },
  { id: 'appearance', label: '外观' },
]

export const DIR_OPTIONS: TabItem<'v' | 'h'>[] = [
  { id: 'v', label: '竖' },
  { id: 'h', label: '横' },
]

export const STACK_OPTIONS: TabItem<'group' | 'stack'>[] = [
  { id: 'group', label: '并排' },
  { id: 'stack', label: '堆叠' },
]

export const LINE_SHAPE_OPTIONS: TabItem<ChartStyle['line_shape']>[] = [
  { id: 'straight', label: '直线' },
  { id: 'step', label: '阶梯' },
  { id: 'smooth', label: '平滑' },
]

export const LABEL_POS_OPTIONS: TabItem<ChartStyle['label_pos']>[] = [
  { id: 'outside', label: '外' },
  { id: 'inside', label: '内' },
]

export const LEGEND_POS_OPTIONS: TabItem<ChartStyle['legend_position']>[] = [
  { id: 'top', label: '上' },
  { id: 'bottom', label: '下' },
  { id: 'right', label: '右' },
]

export const TITLE_ALIGN_OPTIONS: TabItem<ChartStyle['title_align']>[] = [
  { id: 'left', label: '左' },
  { id: 'center', label: '中' },
  { id: 'right', label: '右' },
]

export const GRID_DIR_OPTIONS: TabItem<ChartStyle['grid_direction']>[] = [
  { id: 'horizontal', label: '横线' },
  { id: 'vertical', label: '竖线' },
  { id: 'both', label: '横竖' },
]

export const GRID_STYLE_OPTIONS: TabItem<ChartStyle['grid_style']>[] = [
  { id: 'solid', label: '实线' },
  { id: 'dash', label: '虚线' },
  { id: 'dot', label: '点线' },
]

export const REF_AXIS_OPTIONS: TabItem<ChartStyle['reference_axis']>[] = [
  { id: 'left', label: '左轴' },
  { id: 'right', label: '右轴' },
]

export const TABLE_DENSITY_OPTIONS: TabItem<ChartStyle['table_density']>[] = [
  { id: 'compact', label: '紧凑' },
  { id: 'normal', label: '标准' },
  { id: 'roomy', label: '宽松' },
]

export const TABLE_FORMAT_OPTIONS: TabItem<ChartStyle['table_format']>[] = [
  { id: 'none', label: '无' },
  { id: 'bars', label: '数据条' },
  { id: 'threshold', label: '阈值' },
]

/** 系列图形：跟随 = 图表类型（空值 = 不改）。 */
export const SHAPE_OPTIONS: SelectOption[] = [
  { value: 'inherit', label: '跟随' },
  { value: 'bar', label: '柱形' },
  { value: 'line', label: '折线' },
  { value: 'area', label: '面积' },
]

/** 系列数值轴：左轴是默认，所以「左轴」= 不覆盖。 */
export const SERIES_AXIS_OPTIONS: SelectOption[] = [
  { value: 'inherit', label: '左轴' },
  { value: 'right', label: '右轴' },
]

/** 数值单位：只留四档（其余老格式读进来按「自动」显示，不改就不写）。 */
export const UNIT_OPTIONS: SelectOption[] = [
  { value: 'auto', label: '自动' },
  { value: 'raw', label: '原值' },
  { value: 'wan', label: '万' },
  { value: 'yi', label: '亿' },
]

export const DIGIT_OPTIONS: SelectOption[] = [
  { value: 'auto', label: '自动' },
  { value: '0', label: '0' },
  { value: '1', label: '1' },
  { value: '2', label: '2' },
  { value: '3', label: '3' },
  { value: '4', label: '4' },
]

/**
 * 一次样式改动 → **整份** style。
 *
 * 宿主 `onNodeProps` 是浅合并：只传 `{ legend: true }` 会把别的样式键整片覆盖掉。
 * 所有写操作都必须走这里（`chartStyleOf` 先补齐旧页面缺的键）。
 */
export function stylePatch(
  spec: AnalysisProps,
  changes: Partial<ChartStyle>,
): Partial<AnalysisProps> {
  return { style: { ...chartStyleOf(spec), ...changes } }
}

/**
 * 一次样式改动的出口：**永远写整份 style**，`commit` 往下传。
 *
 * 取色盘拖动 / 数字框横向拖动会连着回调（`commit=false`），别每帧都进撤销栈；
 * 落定那一下（松手 / 失焦）才是 `commit=true`。开关 / 分段 / 下拉没有中间态，直接 `true`。
 */
export function styleWriter(
  spec: AnalysisProps,
  onPatch: (patch: Partial<AnalysisProps>, commit?: boolean) => void,
) {
  return (changes: Partial<ChartStyle>, commit = true) => onPatch(stylePatch(spec, changes), commit)
}

/** 写一条系列覆盖：有就原位合并，没有就追加（顺序不动已经排好的系列表）。 */
export function withSeriesStyle(
  style: ChartStyle,
  key: string,
  patch: Partial<Omit<ChartSeriesStyle, 'key'>>,
): ChartSeriesStyle[] {
  const current = style.series.find((s) => s.key === key)
  const next: ChartSeriesStyle = {
    key,
    color: current?.color ?? null,
    shape: current?.shape ?? null,
    axis: current?.axis ?? null,
    ...patch,
  }
  return current ? style.series.map((s) => (s.key === key ? next : s)) : [...style.series, next]
}

/** 重置一条系列：把它的覆盖整条删掉（颜色 / 图形 / 轴一起回到默认）。 */
export function withoutSeriesStyle(style: ChartStyle, key: string): ChartSeriesStyle[] {
  return style.series.filter((s) => s.key !== key)
}

/** 指标字段名：去重、保持 `values` 顺序（同一字段两种聚合只出一行）。 */
export function seriesFields(values: ChartYChannel[]): string[] {
  return values.map((v) => v.field).filter((f, i, list) => list.indexOf(f) === i)
}

/** 上移 / 下移一格；已经在头 / 尾就原样返回。 */
export function moveSeries(order: string[], key: string, delta: -1 | 1): string[] {
  const from = order.indexOf(key)
  const to = from + delta
  if (from < 0 || to < 0 || to >= order.length) return order
  const next = [...order]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

/** 饼图指标 / 条件格式指标的选项（空值那一条由调用方起名）。 */
export function metricOptions(spec: AnalysisProps, emptyLabel: string): SelectOption[] {
  const fields = seriesFields(specValues(spec))
  return [{ value: '', label: emptyLabel }, ...fields.map((f) => ({ value: f, label: f }))]
}

/** 当前单位（老的 `full` / `pct` / `fixN` 读成「自动」，不动就不写）。 */
export function unitOf(style: ChartStyle): string {
  return UNIT_OPTIONS.some((o) => o.value === style.num_format) ? style.num_format : 'auto'
}

/** 当前小数位：自动 = `digits_auto`。 */
export function digitsOf(style: ChartStyle): string {
  return style.digits_auto ? 'auto' : String(style.digits)
}

/** 小数位选择 → 改动（自动档只翻开关）。 */
export function digitsPatch(value: string): Partial<ChartStyle> {
  return value === 'auto' ? { digits_auto: true } : { digits_auto: false, digits: Number(value) }
}
