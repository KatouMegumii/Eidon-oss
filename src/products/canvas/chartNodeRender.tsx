import { useMemo } from 'react'
import type { CSSProperties } from 'react'
import type { AnalysisProps, ChartStyle } from '../../lib/chartProps'
import { chartStyleOf } from '../../lib/chartProps'
import { chartTitle, measureLabels, specRows, specValues } from '../../lib/chartSpec'
import type { QueryData } from '../../lib/queryPlan'
import { buildChartModel } from './chartModel'
import { legendItems } from './chartLegend'
import type { LegendItem } from './chartLegend'
import { ChartPlot } from './chartPlot'
import { ChartTable } from './chartTable'

/**
 * 图表组件的容器层（2026-11-20 重写）。
 *
 * 只负责：容器外观（背景 / 边框 / 圆角 / 内边距）、标题、图例位置、以及把绘图区交出去。
 * 数据摊平在 `chartModel`，图形在 `chartMarks` / `chartPlot`，表格在 `chartTable`。
 * `ChartNodeBody` 对外只认 `ChartFrame` 与这四个 props，保持不变。
 */

export interface ChartFrameProps {
  spec: AnalysisProps
  data: QueryData
  width: number
  height: number
}

export function ChartFrame({ spec, data, width, height }: ChartFrameProps) {
  const style = useMemo(() => chartStyleOf(spec), [spec])
  const model = useMemo(() => buildChartModel(spec, data, style), [spec, data, style])
  // 旧页面的自动标题：没有 title_text 时才用；tooltip / 无障碍标签也拿它兜底
  const fallbackTitle = useMemo(
    () => chartTitle(specRows(spec).join(' · '), measureLabels(specValues(spec)).join(' / ')),
    [spec],
  )
  const titleText = style.title_text.trim()
  const title = titleText || (style.title ? fallbackTitle : '')
  const ariaLabel = titleText || fallbackTitle
  const items = useMemo(() => legendItems(spec, model, style), [spec, model, style])
  const showLegend = style.legend && items.length > 0
  const empty =
    model.categories.length === 0 ||
    (spec.mark === 'pie' ? items.length === 0 : model.series.length === 0)

  if (empty) {
    return (
      <div className="chart-node chart-node--empty">
        <span>这个组合没有数据</span>
      </div>
    )
  }

  const boxStyle: CSSProperties = {
    background: style.background.trim() || undefined,
    border:
      style.border_width > 0
        ? `${style.border_width}px solid ${style.border_color.trim() || 'var(--dash-line)'}`
        : undefined,
    borderRadius: style.radius > 0 ? style.radius : undefined,
    padding: style.padding,
  }
  const legend = showLegend ? <Legend items={items} style={style} /> : null
  const legendRight = style.legend_position === 'right'
  // 绘图区的兜底尺寸：真实尺寸由 `ChartPlot` 量 DOM，这里只顾"至少能画"
  const innerW = Math.max(120, width - style.padding * 2)
  const innerH = Math.max(100, height - style.padding * 2)

  return (
    <div className="chart-node" style={boxStyle} aria-label={ariaLabel}>
      {title && (
        <div className="chart-node__head">
          <div
            className="chart-node__title"
            style={{
              textAlign: style.title_align,
              fontSize: style.title_size,
              color: style.title_color.trim() || undefined,
            }}
          >
            {title}
          </div>
        </div>
      )}
      <div className={`chart-node__body${legendRight ? ' chart-node__body--legend-right' : ''}`}>
        {showLegend && style.legend_position === 'top' ? legend : null}
        {spec.mark === 'table' ? (
          <ChartTable model={model} style={style} ariaLabel={ariaLabel} />
        ) : (
          <ChartPlot
            spec={spec}
            model={model}
            style={style}
            width={innerW}
            height={innerH}
            ariaLabel={ariaLabel}
          />
        )}
        {showLegend && style.legend_position !== 'top' ? legend : null}
      </div>
    </div>
  )
}

/** 图例用 HTML：文本可以换行、能选中，也比 SVG 里手算排版稳。 */
function Legend({ items, style }: { items: LegendItem[]; style: ChartStyle }) {
  return (
    <div
      className="chart-node__legend"
      style={{ fontSize: style.legend_size, color: style.legend_color.trim() || undefined }}
    >
      {items.map((item) => (
        <div className="chart-node__legend-item" key={item.key}>
          <span className="chart-node__legend-dot" style={{ background: item.color }} />
          <span className="chart-node__legend-label">{item.name}</span>
        </div>
      ))}
    </div>
  )
}
