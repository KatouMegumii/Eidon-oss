import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Tabs } from './Tabs'

const ITEMS = [
  { id: 'solid', label: '纯色' },
  { id: 'linear', label: '线性渐变' },
  { id: 'radial', label: '径向渐变' },
] as const

describe('Tabs（页签 / 分段控件只有一份）', () => {
  it('默认是页签语义：tablist + tab + aria-selected', () => {
    render(
      <Tabs
        className="mode-tabs"
        ariaLabel="填充类型"
        items={ITEMS}
        value="solid"
        onChange={() => {}}
      />,
    )
    const list = screen.getByRole('tablist', { name: '填充类型' })
    expect(list).toHaveClass('mode-tabs')
    const tabs = within(list).getAllByRole('tab')
    expect(tabs).toHaveLength(3)
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
    expect(tabs[0]).toHaveClass('active')
    expect(tabs[1]).toHaveAttribute('aria-selected', 'false')
    expect(tabs[1].className).toBe('')
  })

  it('segmented 语义：group + aria-pressed（并列取值，不是切视图）', () => {
    render(
      <Tabs
        kind="segmented"
        className="segment"
        ariaLabel="字重"
        items={[
          { id: 400, label: '常规' },
          { id: 700, label: '粗' },
        ]}
        value={700}
        onChange={() => {}}
      />,
    )
    const group = screen.getByRole('group', { name: '字重' })
    expect(group).toHaveAttribute('data-kind', 'segmented')
    const buttons = within(group).getAllByRole('button')
    expect(buttons[1]).toHaveAttribute('aria-pressed', 'true')
    expect(buttons[1]).toHaveClass('active')
    expect(buttons[0]).toHaveAttribute('aria-pressed', 'false')
  })

  it('点击只报 id，状态由调用方持有', async () => {
    const onChange = vi.fn()
    render(<Tabs className="mode-tabs" items={ITEMS} value="solid" onChange={onChange} />)
    await userEvent.click(screen.getByRole('tab', { name: '径向渐变' }))
    expect(onChange).toHaveBeenCalledWith('radial')
  })

  it('图标与文字一起渲染（右栏页签那种带 icon 的）', () => {
    render(
      <Tabs
        className="inspector-tabs"
        items={[{ id: 'data', label: '数据', icon: <span data-testid="ico" /> }]}
        value="data"
        onChange={() => {}}
      />,
    )
    expect(screen.getByTestId('ico')).toBeInTheDocument()
    expect(screen.getByRole('tab')).toHaveTextContent('数据')
  })
})
