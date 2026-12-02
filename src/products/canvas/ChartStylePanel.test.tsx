import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DEFAULT_CHART_STYLE } from '../../lib/chartProps'
import type { AnalysisProps, ChartStyle } from '../../lib/chartProps'
import { ChartStylePanel } from './ChartStylePanel'

const GMV_ID = JSON.stringify(['GMV'])
const ORDERS_ID = JSON.stringify(['订单数'])

/**
 * 面板的真实系列来自 `useChartModel`（画布与右栏共用一份 query）。
 * 单测只关心"面板拿到系列后怎么写回"，所以这里把摊平结果固定住。
 */
vi.mock('./useChartModel', () => ({
  useChartModel: (spec: { values?: unknown[]; style?: { series_order?: string[] } }) => {
    const base = [
      {
        id: GMV_ID,
        colValues: [],
        colKey: '',
        field: 'GMV',
        agg: 'sum',
        name: 'GMV',
        measureLabel: 'GMV',
        values: [100],
        digits: 0,
        colorIndex: 0,
      },
      {
        id: ORDERS_ID,
        colValues: [],
        colKey: '',
        field: '订单数',
        agg: 'sum',
        name: '订单数',
        measureLabel: '订单数',
        values: [10],
        digits: 0,
        colorIndex: 1,
      },
    ]
    const order = spec.style?.series_order ?? []
    const rank = (id: string) => {
      const i = order.indexOf(id)
      return i < 0 ? order.length : i
    }
    return {
      model: spec.values?.length
        ? { series: [...base].sort((a, b) => rank(a.id) - rank(b.id)) }
        : null,
    }
  },
}))

/**
 * 图表「样式」面板（2026-11-20）。
 *
 * 钉四件事：分类切换（含表格那一组）、一次改动带**完整** style（宿主浅合并、
 * 少传键就丢）、系列覆盖 / 系列顺序写回 `style.series` / `series_order`、
 * 标题输入写 `title_text`。配色与取色盘只测按钮态，不开浮层（ColorPicker 走 portal）。
 */
function makeSpec(over: Partial<AnalysisProps> = {}): AnalysisProps {
  return {
    dataset_id: 'ds1',
    mark: 'bar',
    rows: ['区域'],
    values: [
      { field: 'GMV', agg: 'sum' },
      { field: '订单数', agg: 'sum' },
    ],
    style: { ...DEFAULT_CHART_STYLE },
    ...over,
  }
}

/**
 * 像宿主一样**浅合并** patch：面板是受控的，不合并就测不了连续操作
 * （点完「图形」再点「数值轴」时，第二次读到的是上一帧的 spec）。
 */
function setup(over: Partial<AnalysisProps> = {}) {
  const onPatch = vi.fn()
  function Harness() {
    const [spec, setSpec] = useState(() => makeSpec(over))
    return (
      <ChartStylePanel
        spec={spec}
        onPatch={(patch, commit) => {
          onPatch(patch, commit)
          setSpec((s) => ({ ...s, ...patch }))
        }}
      />
    )
  }
  const utils = render(<Harness />)
  const calls = () => onPatch.mock.calls
  const lastStyle = (): ChartStyle => calls()[calls().length - 1]![0].style as ChartStyle
  return { onPatch, lastStyle, ...utils }
}

const titles = (container: HTMLElement) =>
  [...container.querySelectorAll('.chart-style__title')].map((el) => el.textContent)

const tabLabels = (container: HTMLElement) =>
  within(container.querySelector('.chart-style__cats') as HTMLElement)
    .getAllByRole('button')
    .map((el) => el.textContent)

describe('图表样式 · 配色与分类', () => {
  it('三枚色板：6 段色条 + 文字，选中 = aria-pressed + is-on', async () => {
    const user = userEvent.setup()
    const { lastStyle } = setup()
    const blue = screen.getByRole('button', { name: '配色 蓝色' })
    expect(blue).toHaveAttribute('aria-pressed', 'true')
    expect(blue.className).toContain('is-on')
    expect(blue.querySelectorAll('.chart-style__swatch')).toHaveLength(6)
    expect(blue.textContent).toContain('蓝色')
    expect(screen.getByRole('button', { name: '配色 绿色' }).className).not.toContain('is-on')

    await user.click(screen.getByRole('button', { name: '配色 绿色' }))
    expect(lastStyle().palette).toBe('teal')
    expect(screen.getByRole('button', { name: '配色 绿色' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: '配色 蓝色' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('分类一行四项；切换分类只画这一页的 section', async () => {
    const user = userEvent.setup()
    const { container } = setup()
    expect(tabLabels(container)).toEqual(['图形', '坐标', '标注', '外观'])
    expect(titles(container)).toEqual(['图形与系列', '图形'])

    await user.click(screen.getByRole('button', { name: '坐标' }))
    expect(titles(container)).toEqual(['分类轴', '数值轴', '参考线'])

    await user.click(screen.getByRole('button', { name: '标注' }))
    expect(titles(container)).toEqual(['标题', '图例', '数据标签', '数值格式'])

    await user.click(screen.getByRole('button', { name: '外观' }))
    expect(titles(container)).toEqual(['网格', '容器'])
  })

  it('表格换成 表格 / 条件 / 外观；没有指标时不画空的「系列」', () => {
    const table = setup({ mark: 'table' })
    expect(tabLabels(table.container)).toEqual(['表格', '条件', '外观'])
    expect(titles(table.container)).toEqual(['表格'])
    table.unmount()

    const empty = setup({ values: [] })
    expect(titles(empty.container)).toEqual(['图形'])
  })
})

describe('图表样式 · 布局与轴', () => {
  it('section 的收起状态切分类后保留', async () => {
    const user = userEvent.setup()
    setup()
    await user.click(screen.getByText('图形与系列'))
    const closed = screen.getByText('图形与系列').closest('details') as HTMLDetailsElement
    expect(closed.open).toBe(false)

    await user.click(screen.getByRole('button', { name: '坐标' }))
    await user.click(screen.getByRole('button', { name: '图形' }))
    const again = screen.getByText('图形与系列').closest('details') as HTMLDetailsElement
    expect(again.open).toBe(false)
  })

  it('轴上下限吃小数；填反了不提交', async () => {
    const user = userEvent.setup()
    const { lastStyle } = setup()
    await user.click(screen.getByRole('button', { name: '坐标' }))

    const max = screen.getByLabelText('左轴最大值')
    await user.clear(max)
    await user.type(max, '10.5')
    await user.tab()
    expect(lastStyle().y_max).toBe(10.5)

    const min = screen.getByLabelText('左轴最小值')
    await user.clear(min)
    await user.type(min, '20')
    await user.tab()
    // min >= max：不写回（输入框会回退到旧值）
    expect(lastStyle().y_min).toBeNull()
  })

  it('标签角度滑块写 x_angle', async () => {
    const user = userEvent.setup()
    const { lastStyle } = setup()
    await user.click(screen.getByRole('button', { name: '坐标' }))
    const slider = screen.getByRole('slider', { name: '标签角度滑块' })
    fireEvent.change(slider, { target: { value: '-30' } })
    expect(lastStyle().x_angle).toBe(-30)
  })
})

describe('图表样式 · 写回整份 style', () => {
  it('改一个开关 = 完整 style 的 patch（宿主浅合并，少一个键就丢）', async () => {
    const user = userEvent.setup()
    const { onPatch, lastStyle } = setup()
    await user.click(screen.getByRole('button', { name: '标注' }))
    await user.click(screen.getByRole('switch', { name: '显示图例' }))

    expect(lastStyle().legend).toBe(true)
    expect(Object.keys(lastStyle()).sort()).toEqual(Object.keys(DEFAULT_CHART_STYLE).sort())
    expect(onPatch.mock.calls[onPatch.mock.calls.length - 1]![1]).toBe(true)
  })

  it('标题输入写 title_text，其它键原样带着', async () => {
    const user = userEvent.setup()
    const { lastStyle } = setup()
    await user.click(screen.getByRole('button', { name: '标注' }))
    await user.type(screen.getByRole('textbox', { name: '标题' }), '订单表现')

    expect(lastStyle().title_text).toBe('订单表现')
    expect(lastStyle().legend).toBe(DEFAULT_CHART_STYLE.legend)
  })

  it('恢复默认样式：整份回到 DEFAULT_CHART_STYLE', async () => {
    const user = userEvent.setup()
    const { lastStyle } = setup({
      style: { ...DEFAULT_CHART_STYLE, legend: true, palette: 'teal', title_text: '旧标题' },
    })
    await user.click(screen.getByRole('button', { name: '外观' }))
    await user.click(screen.getByRole('button', { name: '恢复默认样式' }))
    expect(lastStyle()).toEqual(DEFAULT_CHART_STYLE)
  })
})

describe('图表样式 · 系列', () => {
  it('图形 / 数值轴写回 style.series', async () => {
    const user = userEvent.setup()
    const { lastStyle } = setup()

    await user.click(screen.getByRole('button', { name: 'GMV 图形' }))
    await user.click(screen.getByRole('option', { name: '折线' }))
    expect(lastStyle().series).toEqual([{ key: GMV_ID, color: null, shape: 'line', axis: null }])

    await user.click(screen.getByRole('button', { name: '订单数 数值轴' }))
    await user.click(screen.getByRole('option', { name: '右轴' }))
    expect(lastStyle().series.map((s) => [s.key, s.axis])).toEqual([
      [GMV_ID, null],
      [ORDERS_ID, 'right'],
    ])
  })

  it('「跟随」的图标跟当前画法（切折线/面积后不能还画柱形图标）', () => {
    const line = setup({ mark: 'line' })
    expect(
      line.container.querySelector('.chart-style__series-shape svg')?.getAttribute('class'),
    ).toContain('chart-line')
    line.unmount()

    const area = setup({ mark: 'area' })
    expect(
      area.container.querySelector('.chart-style__series-shape svg')?.getAttribute('class'),
    ).toContain('chart-area')
  })

  it('恢复某一系列：把它的覆盖整条删掉', async () => {
    const user = userEvent.setup()
    const { lastStyle } = setup()
    await user.click(screen.getByRole('button', { name: 'GMV 图形' }))
    await user.click(screen.getByRole('option', { name: '柱形' }))
    expect(lastStyle().series).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: '恢复 GMV' }))
    expect(lastStyle().series).toEqual([])
  })
})

describe('图表样式 · 表格条件', () => {
  it('阈值只在阈值着色时出现', async () => {
    const user = userEvent.setup()
    const { container } = setup({ mark: 'table' })
    await user.click(screen.getByRole('button', { name: '条件' }))
    expect(titles(container)).toEqual(['条件格式'])
    expect(screen.queryByLabelText('阈值')).toBeNull()

    await user.click(screen.getByRole('button', { name: '阈值' }))
    expect(screen.getByLabelText('阈值')).toBeInTheDocument()
  })
})
