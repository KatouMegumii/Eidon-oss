/**
 * 对话原语（按 DSH 的结构重搭）。
 *
 * 三条要钉住的：① 状态用**点**表达、且"进行中"是唯一非圆点的状态；
 * ② 折叠行的展开/收起与 aria 状态一致（键盘与读屏都靠它）；
 * ③ 微光只加一层装饰，**不改变文字本身**（不然选中的文字会变样）。
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { DisclosureRow, StateDot, TextShimmer } from './transcriptPrimitives'

describe('StateDot', () => {
  it('实心状态画一枚圆点，并带上状态（颜色由 CSS 按 data-state 给）', () => {
    const { container } = render(<StateDot state="done" />)
    const dot = container.querySelector('.dot')
    expect(dot).toHaveAttribute('data-state', 'done')
    // 槽位固定 10px、芯 6px —— 槽位固定才能让同一列的标题对齐（DSH 的做法）
    expect(container.querySelector('.dot-spin')).toBeNull()
  })

  it('"进行中"是唯一非圆点的状态：一枚转圈', () => {
    const { container } = render(<StateDot state="ongoing" />)
    expect(container.querySelector('.dot')).toBeNull()
    expect(container.querySelector('.dot-spin')).toBeInTheDocument()
    // 轨道 + 转动的弧
    expect(container.querySelector('.dot-spin__track')).toBeInTheDocument()
    expect(container.querySelector('.dot-spin__arc')).toBeInTheDocument()
  })

  it('四种实心状态都只是 data-state 不同', () => {
    for (const s of ['idle', 'done', 'warning', 'error'] as const) {
      const { container, unmount } = render(<StateDot state={s} />)
      expect(container.querySelector('.dot')).toHaveAttribute('data-state', s)
      unmount()
    }
  })
})

describe('TextShimmer', () => {
  it('不活跃时**不加任何装饰**（静止的界面不该有动画层）', () => {
    const { container } = render(<TextShimmer active={false}>正在思考</TextShimmer>)
    expect(container.querySelector('.shimmer')).toBeNull()
    expect(screen.getByText('正在思考')).toBeInTheDocument()
  })

  it('活跃时叠一层装饰，但**文字本身照常可读**（真内容仍在，只是被扫亮）', () => {
    const { container } = render(<TextShimmer active>正在思考</TextShimmer>)
    expect(container.querySelector('.shimmer__sweep')).toBeInTheDocument()
    // 真内容与副本各一份 —— 副本是 aria-hidden，读屏只读一次
    expect(screen.getAllByText('正在思考')).toHaveLength(2)
    expect(container.querySelector('.shimmer__sweep')).toHaveAttribute('aria-hidden', 'true')
  })
})

describe('DisclosureRow', () => {
  const setup = (expanded: boolean, onToggle = vi.fn()) => {
    render(
      <DisclosureRow
        leading={<StateDot state="done" />}
        title="读取数据集字段"
        collapsedContent="3 行 · 3 字段"
        trailing="1.2s"
        expanded={expanded}
        onToggle={onToggle}
      >
        <div>字段表</div>
      </DisclosureRow>,
    )
    return onToggle
  }

  it('收起时给一行摘要，展开才给内容（常态不铺说明）', () => {
    setup(false)
    expect(screen.getByText('读取数据集字段')).toBeInTheDocument()
    expect(screen.getByText('3 行 · 3 字段')).toBeInTheDocument()
    expect(screen.getByText('1.2s')).toBeInTheDocument()
    expect(screen.queryByText('字段表')).toBeNull()
  })

  it('展开时给内容，收起时不给', () => {
    setup(true)
    expect(screen.getByText('字段表')).toBeInTheDocument()
  })

  it('aria-expanded 跟着状态走（读屏与键盘靠它）', () => {
    setup(false)
    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'false')
  })

  it('点这一行就是切换', () => {
    const onToggle = setup(false)
    fireEvent.click(screen.getByRole('button'))
    expect(onToggle).toHaveBeenCalledTimes(1)
  })
})
