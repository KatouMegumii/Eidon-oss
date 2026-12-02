import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { DEFAULT_CHART_STYLE, type AnalysisProps } from '../../lib/pageLayoutApi'
import type { QueryData } from '../../lib/queryPlan'
import { ChartFrame } from './chartNodeRender'

/**
 * 绘制层（2026-11-20 补全样式后）。
 *
 * 这里只钉"样式真的画出来了"：标题文字 / 图例位置 / 参考线 / 数据标签 / 系列覆盖色 / 表格。
 * 几何细节（刻度、路径）在 `chartScale` 是纯函数，别在这一层重复断言。
 */
function spec(patch: Partial<AnalysisProps> = {}): AnalysisProps {
  return {
    dataset_id: 'ds-1',
    version_id: 'v1',
    mark: 'bar',
    rows: ['region'],
    cols: ['channel'],
    values: [{ field: 'gmv', agg: 'sum' }],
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
  ],
  rows: [
    ['华东', '线上', 100],
    ['华东', '线下', 50],
    ['华南', '线上', 80],
  ],
  run: { status: 'succeeded', row_count: 3, elapsed_ms: 1, limit: 1000 },
  quality: [],
}

function style(patch: Partial<typeof DEFAULT_CHART_STYLE> = {}) {
  return { ...DEFAULT_CHART_STYLE, ...patch }
}

describe('ChartFrame · 样式真的画出来', () => {
  it('标题 / 图例 / 数据标签 / 参考线', () => {
    const { container } = render(
      <ChartFrame
        spec={spec({
          style: style({
            title_text: '订单表现',
            title_align: 'center',
            legend: true,
            legend_position: 'top',
            label: true,
            reference_value: 60,
            reference_label: '目标',
          }),
        })}
        data={data}
        width={720}
        height={360}
      />,
    )
    expect(container.querySelector('.chart-node__title')?.textContent).toBe('订单表现')
    expect(container.querySelector('.chart-node__title')?.getAttribute('style')).toContain(
      'text-align: center',
    )
    expect(container.querySelectorAll('.chart-node__legend-item')).toHaveLength(2)
    const svg = container.querySelector('svg.chart-node__svg')!
    expect(svg.textContent).toContain('目标')
    expect(svg.textContent).toContain('100')
  })

  it('系列覆盖按真实系列 id 生效（列值 × 指标）', () => {
    const { container } = render(
      <ChartFrame
        spec={spec({
          style: style({
            series: [
              {
                key: JSON.stringify(['线上', 'gmv']),
                color: '#654321',
                shape: 'line',
                axis: 'right',
              },
            ],
          }),
        })}
        data={data}
        width={720}
        height={360}
      />,
    )
    expect(container.querySelector('path[stroke="#654321"]')).not.toBeNull()
  })

  it('饼图标签是百分比（原型口径）', () => {
    const { container } = render(
      <ChartFrame
        spec={spec({ mark: 'pie', style: style({ label: true }) })}
        data={data}
        width={720}
        height={360}
      />,
    )
    const texts = [...container.querySelectorAll('svg text')].map((el) => el.textContent)
    expect(texts.some((t) => t?.endsWith('%'))).toBe(true)
  })

  it('系列覆盖色写进图元（颜色是用户数据，不是设计值）', () => {
    const { container } = render(
      <ChartFrame
        spec={spec({
          style: style({
            series: [{ key: 'gmv', color: '#123456', shape: 'line', axis: 'right' }],
          }),
        })}
        data={data}
        width={720}
        height={360}
      />,
    )
    const line = container.querySelector('path[stroke="#123456"]')
    expect(line).not.toBeNull()
  })

  it('表格：行高 / 表头 / 数据条 / 阈值', () => {
    const { container } = render(
      <ChartFrame
        spec={spec({
          mark: 'table',
          style: style({
            table_density: 'compact',
            table_header: '#f0f0f0',
            table_format: 'threshold',
            table_threshold: 60,
          }),
        })}
        data={data}
        width={720}
        height={360}
      />,
    )
    const table = container.querySelector('table.chart-node__table')!
    expect(table.className).toContain('chart-node__table--compact')
    expect(table.querySelector('thead th')?.getAttribute('style')).toContain('background')
    // 两层表头：列值分组在上、指标在下；行维度仍是自己的列
    expect(table.querySelector('th[scope="colgroup"]')?.textContent).toBe('线上')
    expect(table.textContent).toContain('gmv')
    expect(table.textContent).toContain('华东')
    expect(table.textContent).toContain('100')
  })

  it('没有数据时给空态，不画半拉子图', () => {
    const { container } = render(
      <ChartFrame spec={spec()} data={{ ...data, rows: [] }} width={720} height={360} />,
    )
    expect(container.querySelector('.chart-node--empty')).not.toBeNull()
  })
})
