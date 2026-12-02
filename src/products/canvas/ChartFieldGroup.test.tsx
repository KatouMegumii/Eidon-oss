import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ChartFieldGroup, type PickableField } from './ChartFieldGroup'

/**
 * 图表右栏的字段分组卡（2026-11-20：一根通道可以放多个字段）。
 *
 * 钉五件事：**卡头是这一组的入口**、多枚 chip 的顺序、空态那枚虚线行、
 * 点名字换字段 / ✕ 移除、指标那枚聚合下拉；加上"已添加"的字段在列表里不可再选。
 */
const FIELDS: PickableField[] = [
  { name: '区域', dtype: 'varchar', role: 'dimension' },
  { name: '所属中心', dtype: 'varchar', role: 'dimension' },
  { name: '城市', dtype: 'varchar', role: 'dimension' },
  { name: '大盘GMV(目的地)_Total', dtype: 'decimal', role: 'measure' },
  { name: '订单数', dtype: 'integer', role: 'measure' },
]

const base = {
  channel: 'rows' as const,
  role: 'dimension' as const,
  label: '行',
  fields: FIELDS,
  items: [] as { name: string; agg?: string }[],
  usedNames: [] as string[],
  dragging: null,
  dropIndex: null,
  onGripDown: vi.fn(),
  onAdd: vi.fn(),
  onReplace: vi.fn(),
  onRemove: vi.fn(),
  onAgg: vi.fn(),
}

describe('字段分组 · 空态', () => {
  it('卡头是这一组的入口，卡身是一枚虚线行（可选会多一句「可选」）', () => {
    const { container } = render(<ChartFieldGroup {...base} />)
    const head = screen.getByRole('button', { name: '添加行字段' })
    expect(head.className).toContain('chart-group__head')
    expect(head.textContent).toContain('行')
    // 卡头不写"维度 / 指标"这类小字（用户 2026-11-20："砍掉次要标签"）
    expect(head.querySelector('.chart-group__hint')).toBeNull()
    const empty = screen.getByRole('button', { name: '选择行字段' })
    expect(empty.className).toContain('chart-group__empty')
    expect(empty.textContent).toContain('添加维度')
    expect(container.querySelector('.chart-group')!.getAttribute('data-channel')).toBe('rows')
    expect(container.querySelector('.chart-group__opt')).toBeNull()
  })

  it('列的卡头与空态：只有「列」与「添加维度」，不再多一句话', () => {
    const { container } = render(<ChartFieldGroup {...base} channel="cols" label="列" />)
    expect(container.querySelector('.chart-group__opt')).toBeNull()
    expect(container.querySelector('.chart-group__empty')!.textContent).toContain('添加维度')
  })
})

describe('字段分组 · 多个字段', () => {
  it('按顺序画多枚 chip：每枚都有把手、类型标、名字、移除', () => {
    const { container } = render(
      <ChartFieldGroup {...base} items={[{ name: '区域' }, { name: '所属中心' }]} />,
    )
    const chips = [...container.querySelectorAll('.chart-chip')]
    expect(chips).toHaveLength(2)
    expect(chips.map((c) => c.querySelector('.chart-chip__name')?.textContent)).toEqual([
      '区域',
      '所属中心',
    ])
    // 维度那一组的类型标是 `Aa`
    expect(chips[0]!.querySelector('.chart-chip__mark')!.textContent).toBe('Aa')
    // 多字段时把手回来了（顺序是真实语义）
    expect(chips[0]!.querySelector('.chart-chip__grip')).not.toBeNull()
    // 有字段时不再画那枚虚线行
    expect(container.querySelector('.chart-group__empty')).toBeNull()
  })

  it('指标 chip：类型标是 `#`，尾巴上有聚合（默认合计）', () => {
    const { container } = render(
      <ChartFieldGroup
        {...base}
        channel="values"
        role="measure"
        label="值"
        items={[{ name: '大盘GMV(目的地)_Total', agg: 'sum' }]}
        usedNames={['大盘GMV(目的地)_Total']}
      />,
    )
    expect(container.querySelector('.chart-chip__mark')!.textContent).toBe('#')
    expect(screen.getByRole('button', { name: '值聚合方式：合计' })).toBeInTheDocument()
  })

  it('点聚合那枚：六档展开，选一档回调（带下标）并收起', async () => {
    const onAgg = vi.fn()
    render(
      <ChartFieldGroup
        {...base}
        channel="values"
        role="measure"
        label="值"
        items={[{ name: '订单数', agg: 'sum' }]}
        onAgg={onAgg}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: '值聚合方式：合计' }))
    const menu = await screen.findByRole('dialog', { name: '值聚合方式' })
    const items = within(menu).getAllByRole('button')
    expect(items.map((b) => b.textContent?.replace('✓', ''))).toEqual([
      '合计',
      '均值',
      '计数',
      '去重',
      '最小',
      '最大',
    ])
    await userEvent.click(within(menu).getByRole('button', { name: '均值' }))
    expect(onAgg).toHaveBeenCalledWith(0, 'avg')
    expect(screen.queryByRole('dialog', { name: '值聚合方式' })).toBeNull()
  })

  it('点 ✕ 移除的是那一枚（带下标）', async () => {
    const onRemove = vi.fn()
    render(
      <ChartFieldGroup
        {...base}
        items={[{ name: '区域' }, { name: '所属中心' }]}
        onRemove={onRemove}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: '移除行字段：所属中心' }))
    expect(onRemove).toHaveBeenCalledWith(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('字段列表', () => {
  it('点名字 = 换字段：标题写「更换」，选中后回调那一枚的下标', async () => {
    const onReplace = vi.fn()
    render(
      <ChartFieldGroup
        {...base}
        items={[{ name: '区域' }]}
        usedNames={['区域']}
        onReplace={onReplace}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: '行：区域' }))
    const pop = await screen.findByRole('dialog', { name: '选择行字段' })
    expect(within(pop).getByText('更换行字段')).toBeInTheDocument()
    // 当前字段不算"已添加"，其余已用 / 未用的都在
    await userEvent.click(within(pop).getByRole('button', { name: /城市/ }))
    expect(onReplace).toHaveBeenCalledWith(0, '城市')
  })

  it('卡头 ＋ = 添加：已用过的字段是「选中态」（蓝 + 勾），再点一下取消选中', async () => {
    const onAdd = vi.fn()
    const onRemove = vi.fn()
    render(
      <ChartFieldGroup
        {...base}
        items={[{ name: '区域' }]}
        usedNames={['区域']}
        onAdd={onAdd}
        onRemove={onRemove}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: '添加行字段' }))
    const pop = await screen.findByRole('dialog', { name: '选择行字段' })
    expect(within(pop).getByText('添加行字段')).toBeInTheDocument()
    const used = within(pop).getByRole('button', { name: /区域/ })
    // 选中态：不是禁用灰，而是强调色 + 行尾勾
    expect(used.className).toContain('is-on')
    expect(used.getAttribute('aria-pressed')).toBe('true')
    expect(used.querySelector('.chart-pick__ck')).not.toBeNull()
    // 再点一下 = 取消选中（从这一组移除），不是再加一次
    await userEvent.click(used)
    expect(onRemove).toHaveBeenCalledWith(0)
    expect(onAdd).not.toHaveBeenCalled()
    // **浮层不关**：可以接着挑下一个（用户 2026-11-20）
    expect(screen.getByRole('dialog', { name: '选择行字段' })).toBeInTheDocument()

    // 未添加的那一条点了才是添加；候选只有维度（度量不进这一组）
    expect(within(pop).queryByRole('button', { name: /订单数/ })).toBeNull()
    await userEvent.click(within(pop).getByRole('button', { name: /所属中心/ }))
    expect(onAdd).toHaveBeenCalledWith('所属中心')
    // 加完仍然开着
    expect(screen.getByRole('dialog', { name: '选择行字段' })).toBeInTheDocument()
  })

  it('拖动把手按下 → 上报「拖的是谁」（手势与落点在宿主：Tauri 里 HTML5 拖放拖不动）', () => {
    const onGripDown = vi.fn()
    const { container } = render(
      <ChartFieldGroup
        {...base}
        items={[{ name: '区域' }, { name: '所属中心' }]}
        onGripDown={onGripDown}
      />,
    )
    const grip = container.querySelectorAll<HTMLElement>('.chart-chip__grip')[1]!
    fireEvent.pointerDown(grip, { button: 0 })
    expect(onGripDown).toHaveBeenCalledTimes(1)
    expect(onGripDown.mock.calls[0]?.[1]).toBe('所属中心')
    // chip 不再是 HTML5 可拖元素（`draggable` 在 Tauri 里会被窗口的拖文件抢走）
    expect(container.querySelector('.chart-chip')!.hasAttribute('draggable')).toBe(false)
  })

  it('宿主给的插入位 → 画在那一枚的上沿（最后一枚下面 = 下沿）', () => {
    const { container, rerender } = render(
      <ChartFieldGroup {...base} items={[{ name: '区域' }, { name: '所属中心' }]} dropIndex={1} />,
    )
    let slots = container.querySelectorAll('.chart-group__slot')
    expect(slots[0]!.className).not.toContain('is-before')
    expect(slots[1]!.className).toContain('is-before')
    rerender(
      <ChartFieldGroup {...base} items={[{ name: '区域' }, { name: '所属中心' }]} dropIndex={2} />,
    )
    slots = container.querySelectorAll('.chart-group__slot')
    expect(slots[1]!.className).toContain('is-after')
  })
})

describe('字段列表 · 点别处收起', () => {
  it('点卡片里别的控件（移除 chip）也收起 —— 不只是"浮层外面"', async () => {
    // 用户 2026-11-20："点击除下拉框之外的任何地方应该关闭下拉框"。
    // 锚点是整张卡，卡里的 ✕ / 别的 chip 都算"里面"，Base UI 不会收，这里补。

    const onRemove = vi.fn()
    render(
      <ChartFieldGroup
        {...base}
        items={[{ name: '区域' }]}
        usedNames={['区域']}
        onRemove={onRemove}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: '添加行字段' }))
    expect(screen.getByRole('dialog', { name: '选择行字段' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '移除行字段：区域' }))
    expect(onRemove).toHaveBeenCalledWith(0)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('字段列表 · 开合', () => {
  it('再点一次卡头 / 空态那枚虚线行：关掉浮层（不是重开）', async () => {
    const { container } = render(<ChartFieldGroup {...base} />)
    const head = screen.getByRole('button', { name: '添加行字段' })
    await userEvent.click(head)
    expect(screen.getByRole('dialog', { name: '选择行字段' })).toBeInTheDocument()
    await userEvent.click(head)
    expect(screen.queryByRole('dialog')).toBeNull()

    const empty = container.querySelector<HTMLElement>('.chart-group__empty')!
    await userEvent.click(empty)
    expect(screen.getByRole('dialog', { name: '选择行字段' })).toBeInTheDocument()
    await userEvent.click(empty)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
