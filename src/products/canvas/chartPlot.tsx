import { useMemo } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { AnalysisProps, ChartStyle } from '../../lib/chartProps'
import { formatValue } from '../../lib/chartSpec'
import type { ChartModel } from './chartModel'
import { axisRange, dashOf, extentOf, shapeOf, sideOf, textWidth } from './chartScale'
import type { AxisRange, PlotLayout, Rect } from './chartScale'
import { barNodes, markNodes, pieSvg } from './chartMarks'
import { usePlotSize } from './usePlotSize'
import { axisTitleNodes, labelNode } from './chartLabels'
import type { LabelSpec } from './chartLabels'

/**
 * 坐标区的 SVG 绘制层（2026-11-20 重写）。
 *
 * 分工：这里算坐标区（边距 / 刻度 / 映射）并画轴、网格、参考线；
 * 图形元素在 `chartMarks`，纯算法在 `chartScale`。标题 / 图例 / 容器归 `ChartFrame`。
 *
 * 几何按**实测的绘图区尺寸**算（`usePlotSize`），文字不会被 `preserveAspectRatio` 拉变形；
 * 尺寸拿不到时（测试 / 首帧）退回节点尺寸。
 */

function widest(labels: string[], size: number): number {
  return labels.reduce((max, label) => Math.max(max, textWidth(label, size)), 0)
}

/** 一列刻度标签：左右轴只差位置与锚点，抽出来省掉三段复制。 */
function tickSpecs(
  prefix: string,
  ticks: number[],
  pos: (tick: number) => { x: number; y: number },
  anchor: LabelSpec['anchor'],
  style: ChartStyle,
  digits: number,
): LabelSpec[] {
  return ticks.map((tick) => {
    const p = pos(tick)
    return {
      key: `${prefix}-${tick}`,
      x: p.x,
      y: p.y,
      text: formatValue(tick, style, digits),
      anchor,
    }
  })
}

/** 把样式翻成坐标区：范围 → 刻度 → 边距 → 映射函数。 */
function layoutOf(
  model: ChartModel,
  style: ChartStyle,
  mark: AnalysisProps['mark'],
  W: number,
  H: number,
): PlotLayout {
  const shapes = model.series.map((s) => shapeOf(s, mark, style))
  const sides = model.series.map((s) => sideOf(s, style))
  const hasRight = sides.includes('right')
  const hasLeft = sides.includes('left')
  // 横向只做单系列柱：多系列的横向分组并排这版不做（见 ChartStyle.dir 的口径）；
  // 单系列被覆盖成线/面时也回落竖向 —— 横过来的折线没有可读的读法
  const horizontal =
    mark === 'bar' && style.dir === 'h' && model.series.length <= 1 && shapes[0] === 'bar'
  const vertical = !horizontal

  const leftExtent = extentOf(model, shapes, sides, style, 'left')
  const rightExtent = extentOf(model, shapes, sides, style, 'right')
  const leftRange =
    hasLeft || !hasRight ? axisRange(leftExtent.lo, leftExtent.hi, style.y_min, style.y_max) : null
  const rightRange = hasRight
    ? axisRange(rightExtent.lo, rightExtent.hi, style.right_min, style.right_max)
    : null
  const primaryRange: AxisRange =
    (horizontal ? (rightRange ?? leftRange) : (leftRange ?? rightRange)) ??
    axisRange(0, 1, null, null)

  const digitsOf = (side: 'left' | 'right') =>
    model.series.find((_, i) => sides[i] === side)?.digits ?? 0
  const leftDigits = digitsOf('left')
  const rightDigits = digitsOf('right')
  const primaryDigits = hasLeft || !hasRight ? leftDigits : rightDigits
  const labelsOf = (range: AxisRange | null, digits: number) =>
    (range?.ticks ?? []).map((t) => formatValue(t, style, digits))
  const outside = style.label && style.label_pos === 'outside'
  const angle = (Math.max(-90, Math.min(90, style.x_angle)) * Math.PI) / 180
  const catWidth = Math.min(W * 0.5, widest(model.categories, style.axis_size))

  let padTop = 10 + (outside ? style.label_size : 0)
  let padBottom: number
  let padLeft: number
  let padRight: number
  if (vertical) {
    const leftTickW = style.y_axis ? widest(labelsOf(leftRange, leftDigits), style.axis_size) : 0
    const rightTickW =
      hasRight && style.y_axis ? widest(labelsOf(rightRange, rightDigits), style.axis_size) : 0
    // 旋转后的分类标签按投影高度占位（sin 决定垂直占用，cos 决定字号那一档）
    const catH = style.x_axis
      ? angle !== 0
        ? Math.abs(Math.sin(angle)) * catWidth + Math.abs(Math.cos(angle)) * style.axis_size * 1.3
        : style.axis_size * 1.5
      : 0
    padBottom = catH + 6 + (style.x_title.trim() ? style.axis_size + 8 : 0)
    padLeft =
      6 + (style.y_axis ? leftTickW + 8 : 0) + (style.y_title.trim() ? style.axis_size + 8 : 0)
    padRight =
      10 +
      (hasRight && style.y_axis ? rightTickW + 8 : 0) +
      (hasRight && style.right_title.trim() ? style.axis_size + 8 : 0)
  } else {
    padBottom =
      6 +
      (style.y_axis ? style.axis_size * 1.5 : 0) +
      (style.y_title.trim() ? style.axis_size + 8 : 0)
    padLeft =
      6 + (style.x_axis ? catWidth + 8 : 0) + (style.x_title.trim() ? style.axis_size + 8 : 0)
    padRight =
      12 + (outside ? widest(labelsOf(primaryRange, primaryDigits), style.axis_size) + 8 : 0)
  }
  // 节点很窄时边距不能吃掉整块画布（宁可刻度挤一点）
  padLeft = Math.min(padLeft, W * 0.4)
  padRight = Math.min(padRight, W * 0.3)
  padBottom = Math.min(padBottom, H * 0.4)
  padTop = Math.min(padTop, H * 0.25)
  const rect: Rect = {
    x: padLeft,
    y: padTop,
    w: Math.max(24, W - padLeft - padRight),
    h: Math.max(24, H - padTop - padBottom),
  }

  const geom = (range: AxisRange | null) => {
    if (!range) return null
    const span = range.max - range.min || 1
    return {
      range,
      at: (v: number) =>
        vertical
          ? rect.y + rect.h - ((v - range.min) / span) * rect.h
          : rect.x + ((v - range.min) / span) * rect.w,
    }
  }
  const left = geom(leftRange)
  const right = geom(rightRange)
  const primary = geom(primaryRange) ?? { range: primaryRange, at: () => rect.y + rect.h }

  const count = Math.max(1, model.categories.length)
  const band = (vertical ? rect.w : rect.h) / count
  const centers = model.categories.map((_, i) =>
    vertical ? rect.x + band * (i + 0.5) : rect.y + band * (i + 0.5),
  )

  return {
    horizontal,
    rect,
    band,
    centers,
    shapes,
    sides,
    left,
    right,
    primary,
    hasRight,
    leftDigits,
    rightDigits,
    primaryDigits,
  }
}

function CartesianSvg({
  model,
  style,
  mark,
  width,
  height,
  ariaLabel,
}: {
  model: ChartModel
  style: ChartStyle
  mark: AnalysisProps['mark']
  width: number
  height: number
  ariaLabel: string
}) {
  const L = useMemo(
    () => layoutOf(model, style, mark, width, height),
    [model, style, mark, width, height],
  )
  const {
    rect,
    horizontal,
    centers,
    primary,
    left,
    right,
    hasRight,
    leftDigits,
    rightDigits,
    primaryDigits,
  } = L
  const axisColor = style.axis_color.trim() || undefined
  const dash = dashOf(style.grid_style)
  const dot = style.grid_style === 'dot'
  const angle = Math.max(-90, Math.min(90, style.x_angle))
  const catY = rect.y + rect.h + style.axis_size + 2

  const grid: ReactNode[] = []
  if (style.grid) {
    const gridStyle: CSSProperties | undefined = style.grid_color.trim()
      ? { stroke: style.grid_color }
      : undefined
    // 方向按屏幕口径：横向 = 横线，竖向 = 竖线（横向柱图也就不用再解释一遍）
    const line = (key: string, x1: number, y1: number, x2: number, y2: number) => (
      <line
        key={key}
        className="grid"
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        strokeWidth={style.grid_width}
        strokeDasharray={dash}
        strokeLinecap={dot ? 'round' : undefined}
        style={gridStyle}
      />
    )
    if (style.grid_direction !== 'vertical') {
      const ys = horizontal ? centers : primary.range.ticks.map((t) => primary.at(t))
      ys.forEach((y) => grid.push(line(`gh-${y}`, rect.x, y, rect.x + rect.w, y)))
    }
    if (style.grid_direction !== 'horizontal') {
      const xs = horizontal ? primary.range.ticks.map((t) => primary.at(t)) : centers
      xs.forEach((x) => grid.push(line(`gv-${x}`, x, rect.y, x, rect.y + rect.h)))
    }
  }

  const labels: LabelSpec[] = []
  const tickY = (y: number) => y + style.axis_size * 0.35
  if (style.y_axis) {
    if (horizontal) {
      labels.push(
        ...tickSpecs(
          'xv',
          primary.range.ticks,
          (t) => ({ x: primary.at(t), y: catY }),
          'middle',
          style,
          primaryDigits,
        ),
      )
    } else if (left) {
      const pos = (t: number) => ({ x: rect.x - 6, y: tickY(left.at(t)) })
      labels.push(...tickSpecs('lv', left.range.ticks, pos, 'end', style, leftDigits))
    }
    if (!horizontal && hasRight && right) {
      const pos = (t: number) => ({ x: rect.x + rect.w + 6, y: tickY(right.at(t)) })
      labels.push(...tickSpecs('rv', right.range.ticks, pos, 'start', style, rightDigits))
    }
  }
  if (style.x_axis) {
    model.categories.forEach((text, i) =>
      labels.push(
        horizontal
          ? { key: `cl-${i}`, x: rect.x - 8, y: tickY(centers[i]), text, anchor: 'end', angle }
          : {
              key: `cl-${i}`,
              x: centers[i],
              y: catY,
              text,
              anchor: angle === 0 ? 'middle' : angle < 0 ? 'end' : 'start',
              angle,
            },
      ),
    )
  }

  let reference: ReactNode = null
  if (style.reference_value !== null) {
    const range = style.reference_axis === 'right' && right ? right : (left ?? right)
    if (range) {
      const pos = range.at(style.reference_value)
      const color = style.reference_color.trim() || 'var(--status-warning)'
      const text = style.reference_label.trim()
      const value = horizontal
        ? Math.min(rect.x + rect.w, Math.max(rect.x, pos))
        : Math.min(rect.y + rect.h, Math.max(rect.y, pos))
      const line = horizontal
        ? { x1: value, y1: rect.y, x2: value, y2: rect.y + rect.h }
        : { x1: rect.x, y1: value, x2: rect.x + rect.w, y2: value }
      const label = horizontal
        ? { x: value + 4, y: rect.y + style.axis_size, anchor: 'start' as const }
        : { x: rect.x + rect.w - 2, y: value - 4, anchor: 'end' as const }
      reference = (
        <g>
          <line {...line} stroke={color} strokeDasharray="6 4" strokeWidth={1} />
          {text && labelNode({ key: 'refl', ...label, text }, style.axis_size, color)}
        </g>
      )
    }
  }

  return (
    <svg
      className="chart-node__svg"
      role="img"
      aria-label={ariaLabel}
      width="100%"
      height="100%"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
    >
      {grid}
      {reference}
      {labels.map((spec) => labelNode(spec, style.axis_size, axisColor))}
      {axisTitleNodes(style, rect, width, height, horizontal, hasRight, axisColor)}
      {markNodes(model, style, L, 'area')}
      {barNodes(model, style, L)}
      {markNodes(model, style, L, 'line')}
    </svg>
  )
}

export interface ChartPlotProps {
  spec: AnalysisProps
  model: ChartModel
  style: ChartStyle
  width: number
  height: number
  ariaLabel: string
}

export function ChartPlot({ spec, model, style, width, height, ariaLabel }: ChartPlotProps) {
  const { ref, w, h } = usePlotSize(width, height)
  return (
    <div className="chart-node__plot" ref={ref}>
      {spec.mark === 'pie' ? (
        pieSvg({ model, style, width: w, height: h, ariaLabel })
      ) : (
        <CartesianSvg
          model={model}
          style={style}
          mark={spec.mark}
          width={w}
          height={h}
          ariaLabel={ariaLabel}
        />
      )}
    </div>
  )
}
