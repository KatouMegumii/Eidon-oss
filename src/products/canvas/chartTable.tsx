import { useMemo } from 'react'
import type { ChartStyle } from '../../lib/chartProps'
import { formatValue } from '../../lib/chartSpec'
import type { ChartModel, ChartSeries } from './chartModel'

/**
 * `mark='table'` 的 HTML 表格（2026-11-20 重写）。
 *
 * 形制照原型：**行维度各占一列；列维度做分组表头；指标列在组内；组间有分隔线**。
 * 条件格式（数据条 / 阈值）只作用于「应用指标」那一列，不会把整张表裁成单指标。
 */

interface ColumnGroup {
  key: string
  label: string
  series: ChartSeries[]
}

export interface ChartTableProps {
  model: ChartModel
  style: ChartStyle
  ariaLabel: string
}

export function ChartTable({ model, style, ariaLabel }: ChartTableProps) {
  const groups = useMemo(() => groupColumns(model.series), [model.series])
  const grouped = model.colLabels.length > 0
  const rowHeaders = model.rowLabels.length ? model.rowLabels : ['分类']
  const metric = style.table_metric.trim()

  // 数据条按"这一列自己的最大绝对值"归一：同列之间长短可比，跨列不误导
  const maxOf = useMemo(() => {
    const out = new Map<string, number>()
    for (const col of model.series) {
      let max = 0
      for (const v of col.values) {
        if (v !== null && Number.isFinite(v)) max = Math.max(max, Math.abs(v))
      }
      out.set(col.id, max || 1)
    }
    return out
  }, [model.series])

  const accent = style.table_accent.trim() || 'var(--chart-1)'
  const tint = `color-mix(in srgb, ${accent} 20%, transparent)`
  const tableClass = [
    'chart-node__table',
    `chart-node__table--${style.table_density}`,
    style.stripes ? 'chart-node__table--stripes' : '',
    style.row_lines ? 'chart-node__table--row-lines' : '',
  ]
    .filter(Boolean)
    .join(' ')
  const headStyle = style.table_header.trim() ? { background: style.table_header } : undefined

  const cellStyle = (series: ChartSeries, value: number | null) => {
    if (style.table_format === 'none' || value === null) return undefined
    if (metric && series.field !== metric) return undefined
    if (style.table_format === 'bars') {
      const pct = Math.min(1, Math.abs(value) / (maxOf.get(series.id) ?? 1)) * 100
      return { background: `linear-gradient(to right, ${tint} ${pct}%, transparent ${pct}%)` }
    }
    return value >= style.table_threshold ? { background: tint } : undefined
  }

  return (
    <div className="chart-node__table-scroll">
      <table className={tableClass} style={{ fontSize: style.table_font }} aria-label={ariaLabel}>
        <thead>
          {grouped && (
            <tr>
              <th
                scope="col"
                className="chart-node__table-caption"
                colSpan={rowHeaders.length}
                style={headStyle}
              >
                {model.colLabels.join(' / ')}
              </th>
              {groups.map((group) => (
                <th
                  key={group.key}
                  scope="colgroup"
                  colSpan={group.series.length}
                  className="chart-node__table-group is-group-start"
                  style={headStyle}
                >
                  {group.label}
                </th>
              ))}
            </tr>
          )}
          <tr>
            {rowHeaders.map((label) => (
              <th key={label} scope="col" style={headStyle}>
                {label}
              </th>
            ))}
            {groups.map((group) =>
              group.series.map((series, i) => (
                <th
                  key={series.id}
                  scope="col"
                  className={
                    i === 0 ? 'chart-node__table-num is-group-start' : 'chart-node__table-num'
                  }
                  style={headStyle}
                >
                  {series.measureLabel}
                </th>
              )),
            )}
          </tr>
        </thead>
        <tbody>
          {model.categories.map((category, ci) => (
            <tr key={`${ci}-${category}`}>
              {(model.categoryParts[ci] ?? [category]).map((part, i) => (
                <th key={`${ci}-${i}`} scope="row">
                  {part}
                </th>
              ))}
              {groups.map((group) =>
                group.series.map((series, i) => {
                  const value = series.values[ci] ?? null
                  return (
                    <td
                      key={series.id}
                      className={
                        i === 0 && grouped
                          ? 'chart-node__table-num is-group-start'
                          : 'chart-node__table-num'
                      }
                      style={cellStyle(series, value)}
                    >
                      {value === null || !Number.isFinite(value)
                        ? ''
                        : formatValue(value, style, series.digits)}
                    </td>
                  )
                }),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** 列按「列值」分组；没有列维度时只有一组（组名留空，不画分组表头）。 */
function groupColumns(series: ChartSeries[]): ColumnGroup[] {
  const map = new Map<string, ColumnGroup>()
  for (const s of series) {
    const key = s.colKey || '\u0000'
    let group = map.get(key)
    if (!group) {
      group = { key, label: s.colKey || '汇总', series: [] }
      map.set(key, group)
    }
    group.series.push(s)
  }
  return [...map.values()]
}
