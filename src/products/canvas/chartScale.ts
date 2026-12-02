import type { AnalysisProps, ChartSeriesStyle, ChartStyle } from '../../lib/chartProps'
import type { ChartModel, ChartSeries } from './chartModel'

/**
 * 绘制层的纯换算（2026-11-20 重写绘制层时抽出）。
 *
 * 刻度、路径、配色这些算法放这里，`chartPlot` 只负责把结果翻译成 SVG ——
 * 这样"轴范围算错"能在不挂 React 的情况下单独验，SVG 那层也不会涨成巨函数。
 *
 * 配色**一律走 CSS 变量**：主题切换时图跟着变，不在 JS 里冻一套十六进制值。
 */

/** 图表能画的三种笛卡尔图形；饼图单独走 `pieSlices`。 */
export type ChartShape = 'bar' | 'line' | 'area'
export type ChartSide = 'left' | 'right'

export const PALETTES: Record<ChartStyle['palette'], string[]> = {
  // 与面板 `.chart-style__palette` 的色条**同一顺序**：面板上看到的就是图上用的。
  blue: [
    'var(--chart-1)',
    'var(--chart-2)',
    'var(--chart-7)',
    'var(--chart-4)',
    'var(--chart-5)',
    'var(--chart-6)',
  ],
  teal: [
    'var(--chart-3)',
    'var(--chart-2)',
    'var(--chart-7)',
    'var(--chart-4)',
    'var(--chart-8)',
    'var(--chart-5)',
  ],
  mono: [
    'var(--text-primary)',
    'var(--text-secondary)',
    'var(--text-tertiary)',
    'var(--chart-8)',
    'var(--separator-strong)',
    'var(--separator-default)',
  ],
}

/** 老页面可能存着已经下线的配色名：回落到 blue，别画成透明。 */
export function paletteOf(style: ChartStyle): string[] {
  return PALETTES[style.palette] ?? PALETTES.blue
}

/**
 * 系列覆盖：先按系列 id（新）找，再按指标字段名（老配置）找。
 * 老 key 落到该字段的所有列系列上，不丢历史样式。
 */
function overrideOf(style: ChartStyle, series: ChartSeries): ChartSeriesStyle | undefined {
  return (
    style.series.find((s) => s.key === series.id) ??
    style.series.find((s) => s.key === series.field)
  )
}

/** 系列颜色：用户覆盖优先，否则按 `colorIndex`（已由 chartModel 排好序）取配色。 */
export function valueColor(series: ChartSeries, style: ChartStyle): string {
  const custom = overrideOf(style, series)?.color?.trim()
  if (custom) return custom
  const pal = paletteOf(style)
  return pal[series.colorIndex % pal.length]
}

/** 混合图表：系列覆盖的 shape 优先，`inherit` / 空跟随图表画法。 */
export function shapeOf(
  series: ChartSeries,
  mark: AnalysisProps['mark'],
  style: ChartStyle,
): ChartShape {
  const override = overrideOf(style, series)?.shape
  if (override === 'bar' || override === 'line' || override === 'area') return override
  return mark === 'line' || mark === 'area' ? mark : 'bar'
}

/** 双轴：只有显式指到右轴才去右轴，`inherit` / 空都在左轴。 */
export function sideOf(series: ChartSeries, style: ChartStyle): ChartSide {
  return overrideOf(style, series)?.axis === 'right' ? 'right' : 'left'
}

/** 网格线型 → strokeDasharray；实线不写（`undefined` 不会渲染成属性）。 */
export function dashOf(kind: ChartStyle['grid_style']): string | undefined {
  if (kind === 'dash') return '6 4'
  if (kind === 'dot') return '1 3'
  return undefined
}

/** 估算文字宽度（刻度 / 分类标签排边距用）：中日韩字符按 1em，其余按 0.58em。 */
export function textWidth(text: string, size: number): number {
  let width = 0
  for (const ch of text) {
    width += /[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? size : size * 0.58
  }
  return width
}

/** 1 / 2 / 5 × 10^n —— 轴刻度落在人能读的数上。 */
function niceStep(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 1
  const pow = 10 ** Math.floor(Math.log10(raw))
  const n = raw / pow
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10
  return step * pow
}

function evenTicks(min: number, max: number, segments: number): number[] {
  const span = max - min
  return Array.from({ length: segments + 1 }, (_, i) => min + (span * i) / segments)
}

export interface AxisRange {
  min: number
  max: number
  ticks: number[]
}

/**
 * 值轴范围。
 *
 * 默认把 0 含进来（柱/面积从 0 长出来，没 0 基线会骗人）；固定 min / max 时按用户值，
 * 另一侧仍按 nice 步长补齐 —— 于是刻度始终是 5 段、数还整。
 */
export function axisRange(
  rawMin: number,
  rawMax: number,
  fixedMin: number | null,
  fixedMax: number | null,
  segments = 5,
): AxisRange {
  const lo0 = Math.min(0, rawMin)
  const hi0 = Math.max(0, rawMax)
  if (fixedMin != null && fixedMax != null) {
    const max = fixedMax > fixedMin ? fixedMax : fixedMin + 1
    return { min: fixedMin, max, ticks: evenTicks(fixedMin, max, segments) }
  }
  const span = Math.max(hi0 - lo0, 1e-9)
  const step = niceStep(span / segments)
  if (fixedMin != null) {
    const max = fixedMin + step * segments
    return { min: fixedMin, max, ticks: evenTicks(fixedMin, max, segments) }
  }
  if (fixedMax != null) {
    const min = fixedMax - step * segments
    return { min, max: fixedMax, ticks: evenTicks(min, fixedMax, segments) }
  }
  // 只有全 0（或极小）时给一个 0–1 的跨度，否则刻度会是一排 0
  if (hi0 - lo0 < 1e-9) {
    return { min: 0, max: 1, ticks: evenTicks(0, 1, segments) }
  }
  let min = Math.floor(lo0 / step) * step
  let max = min + step * segments
  // 整体上移一段，保证 5 段又盖住数据；不做"多一段"（轴会一会儿 6 条一会儿 7 条）
  while (max < hi0 - 1e-9) {
    min += step
    max += step
  }
  return { min, max, ticks: evenTicks(min, max, segments) }
}

/** 同侧柱堆叠的累计值：正负分开累，否则 +5 / -3 会相互抵消。 */
export function extentOf(
  model: ChartModel,
  shapes: ChartShape[],
  sides: ChartSide[],
  style: ChartStyle,
  side: ChartSide,
) {
  let lo = 0
  let hi = 0
  const stacked = style.stack === 'stack'
  for (let ci = 0; ci < model.categories.length; ci += 1) {
    let pos = 0
    let neg = 0
    for (let si = 0; si < model.series.length; si += 1) {
      if (sides[si] !== side) continue
      const v = model.series[si].values[ci]
      if (v === null || !Number.isFinite(v)) continue
      if (stacked && shapes[si] === 'bar') {
        if (v >= 0) pos += v
        else neg += v
      } else {
        if (v < lo) lo = v
        if (v > hi) hi = v
      }
    }
    if (pos > hi) hi = pos
    if (neg < lo) lo = neg
  }
  return { lo, hi }
}

export interface Pt {
  x: number
  y: number
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface AxisGeom {
  range: AxisRange
  at: (v: number) => number
}

/** `chartPlot` 算好的坐标区，`chartMarks` 只管照它画。 */
export interface PlotLayout {
  horizontal: boolean
  rect: Rect
  band: number
  centers: number[]
  shapes: ChartShape[]
  sides: ChartSide[]
  left: AxisGeom | null
  right: AxisGeom | null
  primary: AxisGeom
  hasRight: boolean
  leftDigits: number
  rightDigits: number
  primaryDigits: number
}

/** 保留两位小数：路径字符串不用带 15 位浮点，DOM 也小一圈。 */
function n(v: number): number {
  return Math.round(v * 100) / 100
}

/** 把带空值的点列按"是否连空"切成若干段。 */
function segmentsOf(points: (Pt | null)[], connect: boolean): Pt[][] {
  const out: Pt[][] = []
  let current: Pt[] = []
  for (const point of points) {
    if (!point) {
      if (!connect && current.length) {
        out.push(current)
        current = []
      }
      continue
    }
    current.push(point)
  }
  if (current.length) out.push(current)
  return out
}

function straightPath(pts: Pt[]): string {
  return pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${n(p.x)} ${n(p.y)}`).join(' ')
}

function stepPath(pts: Pt[]): string {
  let d = `M ${n(pts[0]!.x)} ${n(pts[0]!.y)}`
  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1]!
    const p = pts[i]!
    d += ` L ${n(p.x)} ${n(prev.y)} L ${n(p.x)} ${n(p.y)}`
  }
  return d
}

/**
 * Catmull-Rom 转三次贝塞尔：控制点取相邻点的差 / 6（张度 0.5）。
 * 自己算比堆一条 d3-shape 依赖划算 —— 只用这一处。
 */
function smoothPath(pts: Pt[]): string {
  let d = `M ${n(pts[0]!.x)} ${n(pts[0]!.y)}`
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[i - 1] ?? pts[i]!
    const p1 = pts[i]!
    const p2 = pts[i + 1]!
    const p3 = pts[i + 2] ?? p2
    const c1x = p1.x + (p2.x - p0.x) / 6
    const c1y = p1.y + (p2.y - p0.y) / 6
    const c2x = p2.x - (p3.x - p1.x) / 6
    const c2y = p2.y - (p3.y - p1.y) / 6
    d += ` C ${n(c1x)} ${n(c1y)} ${n(c2x)} ${n(c2y)} ${n(p2.x)} ${n(p2.y)}`
  }
  return d
}

function singlePath(pts: Pt[], shape: ChartStyle['line_shape']): string {
  if (shape === 'step') return stepPath(pts)
  if (shape === 'smooth') return smoothPath(pts)
  return straightPath(pts)
}

/** 折线 / 阶梯 / 平滑；`connect` 为真时跨过空值继续连。 */
export function linePath(
  points: (Pt | null)[],
  shape: ChartStyle['line_shape'],
  connect: boolean,
): string {
  return segmentsOf(points, connect)
    .map((seg) => singlePath(seg, shape))
    .join(' ')
}

/** 面积 = 折线 + 回到基线（0 轴）+ 闭合；空值断开时每段各自闭合。 */
export function areaPath(
  points: (Pt | null)[],
  shape: ChartStyle['line_shape'],
  connect: boolean,
  base: number,
): string {
  return segmentsOf(points, connect)
    .map((seg) => {
      const first = seg[0]!
      const last = seg[seg.length - 1]!
      return `${singlePath(seg, shape)} L ${n(last.x)} ${n(base)} L ${n(first.x)} ${n(base)} Z`
    })
    .join(' ')
}

function fullRing(cx: number, cy: number, r: number, inner: number): string {
  // 整圆用两段半圆：起终点相同的一段 A 弧在浏览器里不画东西
  let d = `M ${n(cx - r)} ${n(cy)} A ${n(r)} ${n(r)} 0 1 0 ${n(cx + r)} ${n(cy)} A ${n(r)} ${n(r)} 0 1 0 ${n(cx - r)} ${n(cy)} Z`
  if (inner > 0.5) {
    d += ` M ${n(cx - inner)} ${n(cy)} A ${n(inner)} ${n(inner)} 0 1 1 ${n(cx + inner)} ${n(cy)} A ${n(inner)} ${n(inner)} 0 1 1 ${n(cx - inner)} ${n(cy)} Z`
  }
  return d
}

/** 扇形 / 圆环扇形；`inner = 0` 就是实心扇形。 */
export function arcPath(
  cx: number,
  cy: number,
  r: number,
  inner: number,
  start: number,
  end: number,
): string {
  const span = end - start
  if (span >= Math.PI * 2 - 1e-6) return fullRing(cx, cy, r, inner)
  const at = (radius: number, angle: number): [number, number] => [
    cx + radius * Math.cos(angle),
    cy + radius * Math.sin(angle),
  ]
  const [x0, y0] = at(r, start)
  const [x1, y1] = at(r, end)
  const large = span > Math.PI ? 1 : 0
  if (inner <= 0.5) {
    return `M ${n(cx)} ${n(cy)} L ${n(x0)} ${n(y0)} A ${n(r)} ${n(r)} 0 ${large} 1 ${n(x1)} ${n(y1)} Z`
  }
  const [ix0, iy0] = at(inner, start)
  const [ix1, iy1] = at(inner, end)
  return `M ${n(x0)} ${n(y0)} A ${n(r)} ${n(r)} 0 ${large} 1 ${n(x1)} ${n(y1)} L ${n(ix1)} ${n(iy1)} A ${n(inner)} ${n(inner)} 0 ${large} 0 ${n(ix0)} ${n(iy0)} Z`
}
