/**
 * 图表**样式补丁**的解析与校验（2026-11-20 续 agent 工具面）。
 *
 * 从 `chartSpecOps` 拆出来：样式是四十多个键的一张表，跟通道 / 字段校验不是一件事。
 *
 * 口径：键必须真的在 `ChartStyle` 里（后端 `deny_unknown_fields` 会拒多出来的键），
 * 枚举与范围与 Rust `ChartNodeSpec::validate` 同一套。不认识的**宁可报错**，
 * 也不要"落库失败在自动保存里才被发现"。
 */
import type { ChartStyle } from '../pageLayoutApi'
import { DEFAULT_CHART_STYLE } from '../chartProps'

/** 枚举型样式键（与 Rust `validate` 的白名单同一套）。 */
const STYLE_ENUMS: Record<string, readonly string[]> = {
  dir: ['v', 'h'],
  stack: ['group', 'stack'],
  num_format: ['auto', 'raw', 'full', 'wan', 'yi', 'pct', 'fix0', 'fix1', 'fix2'],
  label_pos: ['outside', 'inside'],
  legend_position: ['top', 'bottom', 'right'],
  palette: ['blue', 'teal', 'mono'],
  title_align: ['left', 'center', 'right'],
  grid_style: ['solid', 'dash', 'dot'],
  grid_direction: ['horizontal', 'vertical', 'both'],
  reference_axis: ['left', 'right'],
  line_shape: ['straight', 'step', 'smooth'],
  table_density: ['compact', 'normal', 'roomy'],
  table_format: ['none', 'bars', 'threshold'],
}

/** 有范围的数值型样式键（与 Rust `check(...)` 同一套上下限）。 */
const STYLE_RANGES: Record<string, readonly [number, number]> = {
  bar_width: [20, 100],
  bar_radius: [0, 16],
  bar_gap: [0, 30],
  digits: [0, 4],
  label_size: [9, 18],
  legend_size: [9, 18],
  title_size: [11, 30],
  axis_size: [9, 16],
  grid_width: [1, 4],
  line_width: [1, 8],
  area_line_width: [1, 8],
  area_opacity: [0, 100],
  donut: [0, 85],
  table_font: [10, 18],
  border_width: [0, 5],
  radius: [0, 32],
  padding: [4, 40],
  x_angle: [-90, 90],
}

/** 没有范围、只要是有限数字就行的样式键。 */
const STYLE_NUMBERS = new Set(['table_threshold'])
const STYLE_NULLABLE_NUMBERS = new Set([
  'y_min',
  'y_max',
  'right_min',
  'right_max',
  'reference_value',
])
const STYLE_BOOLEANS = new Set([
  'y_axis',
  'grid',
  'x_axis',
  'digits_auto',
  'label',
  'legend',
  'title',
  'tooltip',
  'connect_nulls',
  'points',
  'stripes',
  'row_lines',
])
const STYLE_TEXT_CAPS: Record<string, number> = {
  title_text: 80,
  x_title: 40,
  y_title: 40,
  right_title: 40,
  reference_label: 40,
  prefix: 8,
  suffix: 8,
  title_color: 64,
  legend_color: 64,
  label_color: 64,
  axis_color: 64,
  grid_color: 64,
  reference_color: 64,
  table_header: 64,
  table_accent: 64,
  background: 64,
  border_color: 64,
  pie_series: 64,
  table_metric: 64,
}

const STYLE_KNOWN = new Set(Object.keys(DEFAULT_CHART_STYLE))

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function fail(message: string): never {
  throw new Error(message)
}

function parseSeries(raw: unknown, where: string): ChartStyle['series'] {
  if (!Array.isArray(raw)) fail(`${where}必须是数组`)
  if (raw.length > 64) fail(`${where}最多 64 项`)
  return raw.map((item, i) => {
    if (!isRecord(item)) fail(`${where}第 ${i + 1} 项不是对象`)
    const key = typeof item['key'] === 'string' ? item['key'].trim() : ''
    if (!key) fail(`${where}第 ${i + 1} 项缺少指标名（key）`)
    const shape = item['shape']
    if (
      shape !== undefined &&
      shape !== null &&
      !['inherit', 'bar', 'line', 'area'].includes(String(shape))
    ) {
      fail(`${where}第 ${i + 1} 项的图形只能是 inherit / bar / line / area`)
    }
    const axis = item['axis']
    if (
      axis !== undefined &&
      axis !== null &&
      !['inherit', 'left', 'right'].includes(String(axis))
    ) {
      fail(`${where}第 ${i + 1} 项的轴只能是 inherit / left / right`)
    }
    const color = item['color']
    if (color !== undefined && color !== null && typeof color !== 'string') {
      fail(`${where}第 ${i + 1} 项的颜色必须是字符串`)
    }
    return {
      key,
      color: typeof color === 'string' ? color : null,
      shape: (shape as 'inherit' | 'bar' | 'line' | 'area' | null | undefined) ?? null,
      axis: (axis as 'inherit' | 'left' | 'right' | null | undefined) ?? null,
    }
  })
}

/**
 * 样式补丁：只认 `ChartStyle` 里真的有的键，类型 / 枚举 / 范围一起校验。
 *
 * 不认识的键宁可报错也不落库：多一个键在保存时会被后端 `deny_unknown_fields` 拒掉，
 * 而那时用户已经看到"改好了"。
 */
export function parseStylePatch(raw: unknown): Partial<ChartStyle> {
  if (!isRecord(raw)) fail('style 必须是一个对象')
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!STYLE_KNOWN.has(key)) fail(`不认识的样式项「${key}」`)
    if (key === 'series') {
      out[key] = parseSeries(value, 'series')
      continue
    }
    if (key === 'series_order') {
      if (!Array.isArray(value)) fail('series_order 必须是字符串数组')
      out[key] = value.map((v) => {
        if (typeof v !== 'string') fail('series_order 里有一项不是字符串')
        return v
      })
      continue
    }
    if (STYLE_ENUMS[key]) {
      const allowed = STYLE_ENUMS[key]!
      if (typeof value !== 'string' || !allowed.includes(value)) {
        fail(`样式项「${key}」只能是 ${allowed.join(' / ')}`)
      }
      out[key] = value
      continue
    }
    if (STYLE_RANGES[key]) {
      const [lo, hi] = STYLE_RANGES[key]!
      if (typeof value !== 'number' || !Number.isFinite(value)) fail(`样式项「${key}」必须是数字`)
      if (value < lo || value > hi) fail(`样式项「${key}」必须在 ${lo}–${hi} 之间`)
      out[key] = value
      continue
    }
    if (STYLE_NUMBERS.has(key)) {
      if (typeof value !== 'number' || !Number.isFinite(value)) fail(`样式项「${key}」必须是数字`)
      out[key] = value
      continue
    }
    if (STYLE_NULLABLE_NUMBERS.has(key)) {
      if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) {
        fail(`样式项「${key}」必须是数字或 null`)
      }
      out[key] = value
      continue
    }
    if (STYLE_BOOLEANS.has(key)) {
      if (typeof value !== 'boolean') fail(`样式项「${key}」必须是布尔`)
      out[key] = value
      continue
    }
    if (STYLE_TEXT_CAPS[key] !== undefined) {
      if (typeof value !== 'string') fail(`样式项「${key}」必须是字符串`)
      if ([...value].length > STYLE_TEXT_CAPS[key]!) {
        fail(`样式项「${key}」最多 ${STYLE_TEXT_CAPS[key]} 个字`)
      }
      out[key] = value
      continue
    }
    // 兜底：与默认值同型（新加样式键忘了登记时也不会悄悄放过错误类型）。
    const fallback = (DEFAULT_CHART_STYLE as unknown as Record<string, unknown>)[key]
    if (typeof value !== typeof fallback) fail(`样式项「${key}」类型不对`)
    out[key] = value
  }
  return out as Partial<ChartStyle>
}

/** 样式改动的人话（只念改了的键，用面板上的中文名）。 */
export function describeStylePatch(patch: Partial<ChartStyle>): string {
  const labels: Record<string, string> = {
    dir: '方向',
    stack: '堆叠',
    palette: '配色',
    legend: '图例',
    legend_position: '图例位置',
    label: '数值标签',
    label_pos: '标签位置',
    title: '标题开关',
    title_text: '标题',
    title_align: '标题对齐',
    num_format: '数值格式',
    digits: '小数位',
    prefix: '前缀',
    suffix: '后缀',
    grid: '网格',
    x_axis: '分类轴',
    y_axis: '数值轴',
    x_title: '分类轴标题',
    y_title: '左轴标题',
    right_title: '右轴标题',
    donut: '饼图内径',
    table_density: '表格行高',
    table_format: '表格数值样式',
    background: '背景',
    radius: '圆角',
    series: '系列样式',
  }
  const items = Object.entries(patch)
    .filter(([, v]) => v !== undefined)
    .map(([key, value]) => {
      const label = labels[key] ?? key
      if (typeof value === 'boolean') return `${label} ${value ? '开' : '关'}`
      if (value === null) return `${label} 复位`
      if (typeof value === 'object') return label
      return `${label} ${String(value)}`
    })
  return `样式：${items.join('、')}`
}
