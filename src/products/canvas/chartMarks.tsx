import type { ReactNode } from 'react'
import type { ChartStyle } from '../../lib/chartProps'
import { formatValue } from '../../lib/chartSpec'
import type { ChartModel } from './chartModel'
import { arcPath, areaPath, linePath, valueColor } from './chartScale'
import { pieSlices } from './chartPie'
import type { PlotLayout, Pt } from './chartScale'

/**
 * 图形元素本身（柱 / 线 / 面积 / 饼）。
 *
 * 与 `chartPlot` 分开是因为两者回答的问题不同：这里只回答"一条数据长什么样"，
 * `chartPlot` 回答"画在哪、轴怎么排"。塞在一个文件里会同时越过 400 行与巨函数两条守卫。
 */

/** 柱：分组并排 / 堆叠累加，横向图只有单系列（多系列已在 layout 回落竖向）。 */
export function barNodes(model: ChartModel, style: ChartStyle, L: PlotLayout): ReactNode[] {
  const nodes: ReactNode[] = []
  const slotsList = model.series
    .map((_, i) => (L.shapes[i] === 'bar' ? i : -1))
    .filter((i) => i >= 0)
  if (slotsList.length === 0) return nodes
  const stacked = style.stack === 'stack'
  const slots = stacked ? 1 : slotsList.length
  const groupSize = L.band * (Math.min(100, Math.max(1, style.bar_width)) / 100)
  const gap = slots > 1 ? Math.min(style.bar_gap, groupSize / (slots * 2)) : 0
  const thickness = Math.max(1, (groupSize - gap * (slots - 1)) / slots)
  const radius = Math.max(0, style.bar_radius)
  const labelColor = style.label_color.trim()
  const insideFill = labelColor || 'var(--text-on-accent)'

  for (let ci = 0; ci < model.categories.length; ci += 1) {
    // 正负分开累计：+5 与 -3 堆在两侧，不能相互抵消
    const acc = { left: { pos: 0, neg: 0 }, right: { pos: 0, neg: 0 } }
    for (let k = 0; k < slotsList.length; k += 1) {
      const si = slotsList[k]
      const series = model.series[si]
      const side = L.sides[si]
      const axis = side === 'right' ? L.right : L.left
      const raw = series.values[ci]
      if (!axis || raw === null || !Number.isFinite(raw)) continue
      let base = 0
      if (stacked) {
        const bucket = side === 'right' ? acc.right : acc.left
        base = raw >= 0 ? bucket.pos : bucket.neg
        if (raw >= 0) bucket.pos += raw
        else bucket.neg += raw
      }
      const from = axis.at(stacked ? base : 0)
      const to = axis.at(stacked ? base + raw : raw)
      const offset =
        (L.horizontal ? L.rect.y : L.rect.x) +
        L.band * ci +
        (L.band - groupSize) / 2 +
        (stacked ? 0 : k * (thickness + gap))
      const x = L.horizontal ? Math.min(from, to) : offset
      const y = L.horizontal ? offset : Math.min(from, to)
      const w = L.horizontal ? Math.max(1, Math.abs(to - from)) : thickness
      const h = L.horizontal ? thickness : Math.max(1, Math.abs(to - from))
      nodes.push(
        <rect
          key={`b-${series.id}-${ci}`}
          x={x}
          y={y}
          width={w}
          height={h}
          rx={Math.min(radius, w / 2, h / 2)}
          fill={valueColor(series, style)}
        >
          {style.tooltip && (
            <title>{`${model.categories[ci]} · ${series.name}：${formatValue(raw, style, series.digits)}`}</title>
          )}
        </rect>,
      )
      if (!style.label) continue
      const inside = style.label_pos === 'inside'
      let lx = x + w / 2
      let ly = y + h / 2
      let anchor: 'start' | 'middle' | 'end' = 'middle'
      if (!inside && L.horizontal) {
        lx = raw >= 0 ? x + w + 4 : x - 4
        ly = y + h / 2 + style.label_size * 0.35
        anchor = raw >= 0 ? 'start' : 'end'
      } else if (!inside) {
        ly = raw >= 0 ? y - 4 : y + h + style.label_size
      }
      nodes.push(
        <text
          key={`bl-${series.id}-${ci}`}
          x={lx}
          y={ly}
          textAnchor={anchor}
          dominantBaseline={inside ? 'middle' : undefined}
          fontSize={style.label_size}
          style={{ fill: inside ? insideFill : labelColor || undefined }}
        >
          {formatValue(raw, style, series.digits)}
        </text>,
      )
    }
  }
  return nodes
}

/** 折线 / 面积：空值按 `connect_nulls` 决定断开还是跨过。 */
export function markNodes(
  model: ChartModel,
  style: ChartStyle,
  L: PlotLayout,
  shape: 'line' | 'area',
): ReactNode[] {
  const nodes: ReactNode[] = []
  const labelColor = style.label_color.trim()
  model.series.forEach((series, si) => {
    if (L.shapes[si] !== shape) return
    const axis = L.sides[si] === 'right' ? L.right : L.left
    if (!axis) return
    const points: (Pt | null)[] = series.values.map((v, ci) =>
      v === null || !Number.isFinite(v) ? null : { x: L.centers[ci], y: axis.at(v) },
    )
    const color = valueColor(series, style)
    const opacity = Math.max(0, Math.min(100, style.area_opacity)) / 100
    const d =
      shape === 'area'
        ? areaPath(points, style.line_shape, style.connect_nulls, axis.at(0))
        : linePath(points, style.line_shape, style.connect_nulls)
    nodes.push(
      <g key={`${shape}-${series.id}`}>
        {style.tooltip && <title>{series.name}</title>}
        <path
          d={d}
          fill={shape === 'area' ? color : 'none'}
          fillOpacity={shape === 'area' ? opacity : undefined}
          stroke={color}
          strokeWidth={shape === 'area' ? style.area_line_width : style.line_width}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {style.points &&
          points.map((p, ci) =>
            p ? <circle key={`p-${ci}`} cx={p.x} cy={p.y} r={3} fill={color} /> : null,
          )}
        {/* 关掉圆点也留悬停点：否则整条线只剩"系列名"一个提示，读不出是哪一项 */}
        {style.tooltip &&
          !style.points &&
          points.map((p, ci) =>
            p ? (
              <circle key={`h-${ci}`} cx={p.x} cy={p.y} r={8} fill="transparent">
                <title>
                  {`${model.categories[ci]} · ${series.name}：${formatValue(series.values[ci] ?? 0, style, series.digits)}`}
                </title>
              </circle>
            ) : null,
          )}
        {style.label &&
          points.map((p, ci) =>
            p ? (
              <text
                key={`l-${ci}`}
                x={p.x}
                y={style.label_pos === 'inside' ? p.y + style.label_size : p.y - 5}
                textAnchor="middle"
                fontSize={style.label_size}
                style={labelColor ? { fill: labelColor } : undefined}
              >
                {formatValue(series.values[ci] ?? 0, style, series.digits)}
              </text>
            ) : null,
          )}
      </g>,
    )
  })
  return nodes
}

/** 饼图标签按原型显示百分比（一位小数、去尾零）。 */
function percentOf(value: number, total: number): string {
  return `${String(Math.round((Math.max(0, value) / total) * 1000) / 10)}%`
}

/** 饼 / 环：内径取 `donut`（字段上限 85）。命名小写 = 它不是组件，只是返回一段 SVG。 */
export function pieSvg({
  model,
  style,
  width,
  height,
  ariaLabel,
}: {
  model: ChartModel
  style: ChartStyle
  width: number
  height: number
  ariaLabel: string
}) {
  const slices = pieSlices(model, style)
  const total = slices.reduce((sum, slice) => sum + Math.max(0, slice.value), 0) || 1
  const labelColor = style.label_color.trim()
  const outsideStyle = labelColor ? { fill: labelColor } : undefined
  const insideStyle = labelColor ? { fill: labelColor } : { fill: 'var(--text-on-accent)' }
  const outside = style.label_pos === 'outside'
  // 外置标签要有地方放，否则会贴着边界被裁掉
  const pad = style.label && outside ? style.label_size * 2.2 : 12
  const radius = Math.max(10, Math.min(width, height) / 2 - pad)
  const cx = width / 2
  const cy = height / 2
  const inner = (radius * Math.min(85, Math.max(0, style.donut))) / 100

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
      {slices.map((slice) => {
        const mid = (slice.start + slice.end) / 2
        const span = slice.end - slice.start
        return (
          <g key={slice.key}>
            <path d={arcPath(cx, cy, radius, inner, slice.start, slice.end)} fill={slice.color}>
              {style.tooltip && (
                <title>{`${slice.label}：${formatValue(slice.value, style)}（${percentOf(slice.value, total)}）`}</title>
              )}
            </path>
            {style.label &&
              (outside ? (
                <text
                  x={cx + Math.cos(mid) * (radius + 6)}
                  y={cy + Math.sin(mid) * (radius + 6)}
                  textAnchor={Math.cos(mid) >= 0 ? 'start' : 'end'}
                  dominantBaseline="middle"
                  fontSize={style.label_size}
                  style={outsideStyle}
                >
                  {percentOf(slice.value, total)}
                </text>
              ) : (
                // 太窄的扇区放不下字：跳过，别让标签糊成一团
                span > 0.24 && (
                  <text
                    x={cx + Math.cos(mid) * (inner + (radius - inner) * 0.55)}
                    y={cy + Math.sin(mid) * (inner + (radius - inner) * 0.55)}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fontSize={style.label_size}
                    style={insideStyle}
                  >
                    {percentOf(slice.value, total)}
                  </text>
                )
              ))}
          </g>
        )
      })}
    </svg>
  )
}
