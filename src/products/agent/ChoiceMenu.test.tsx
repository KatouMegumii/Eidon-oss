/**
 * 单选菜单（项目 / 自主档位）。2026-10-21 起：选项超过 4 项时顶部给搜索框，
 * 出现逻辑、匹配方式、样式都与模型选择器共用一份（`lib/menuSearch`）。
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ChoiceMenu } from './ChoiceMenu'

const makeOptions = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ value: `p${i + 1}`, label: `测试项目${i + 1}` }))

const setup = (n: number, over: Partial<React.ComponentProps<typeof ChoiceMenu<string>>> = {}) => {
  const onChange = vi.fn()
  render(
    <ChoiceMenu label="项目" value="p1" options={makeOptions(n)} onChange={onChange} {...over} />,
  )
  return { onChange }
}

const trigger = () => screen.getByRole('button', { name: '项目' })
const open = () => fireEvent.click(trigger())

describe('ChoiceMenu 的窄对话形态（2026-11-06）', () => {
  it('compact：触发器只留图标 —— 标签与箭头都不画，菜单与无障碍名照旧', () => {
    const { onChange } = setup(3, { icon: <span data-testid="lead" />, compact: true })
    const btn = screen.getByRole('button', { name: '项目' })

    expect(btn).toHaveClass('agent__picker-trigger--icon')
    expect(btn).not.toHaveTextContent('测试项目1')
    expect(btn.querySelector('.lucide-chevron-up')).toBeNull()
    expect(screen.getByTestId('lead')).toBeInTheDocument()

    fireEvent.click(btn)
    fireEvent.click(screen.getByRole('menuitemradio', { name: /测试项目2/ }))
    expect(onChange).toHaveBeenCalledWith('p2')
  })
})

describe('ChoiceMenu 的搜索（照模型选择器，2026-10-21）', () => {
  it('4 项及以下没有搜索框；5 项起才有', () => {
    const four = render(
      <ChoiceMenu label="项目" value="p1" options={makeOptions(4)} onChange={() => {}} />,
    )
    fireEvent.click(screen.getByRole('button', { name: '项目' }))
    expect(screen.queryByRole('searchbox')).toBeNull()
    four.unmount()

    setup(5)
    open()
    expect(screen.getByRole('searchbox', { name: '搜索项目' })).toBeInTheDocument()
  })

  it('搜索框的占位与模型那边同一套写法', () => {
    setup(5)
    open()
    expect(screen.getByRole('searchbox', { name: '搜索项目' })).toHaveAttribute(
      'placeholder',
      '搜索项目…',
    )
  })

  it('按不连续子序列过滤；无匹配时给空态', () => {
    setup(6)
    open()
    const search = screen.getByRole('searchbox', { name: '搜索项目' })

    fireEvent.change(search, { target: { value: '测3' } })
    expect(screen.getAllByRole('menuitemradio').map((o) => o.textContent?.trim())).toEqual([
      '测试项目3',
    ])

    fireEvent.change(search, { target: { value: 'zzz' } })
    expect(screen.queryAllByRole('menuitemradio')).toHaveLength(0)
    expect(screen.getByText('没有匹配的项目。')).toBeInTheDocument()
  })

  it('清除搜索恢复全部选项', () => {
    const { onChange } = setup(6)
    open()
    const search = screen.getByRole('searchbox', { name: '搜索项目' })
    fireEvent.change(search, { target: { value: '测3' } })
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: '清除搜索' }))
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(6)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('键盘：↑/↓ 挪高亮（焦点留在搜索框），Enter 选中并收起', () => {
    const { onChange } = setup(6)
    open()
    const search = screen.getByRole('searchbox', { name: '搜索项目' })
    expect(search).toHaveFocus()
    // 打开时高亮落在当前值（p1）
    expect(document.querySelector('[data-highlighted]')?.textContent?.trim()).toBe('测试项目1')

    fireEvent.keyDown(search, { key: 'ArrowDown' })
    const highlighted = document.querySelector('[data-highlighted]')
    expect(highlighted?.textContent?.trim()).toBe('测试项目2')

    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith('p2')
    expect(screen.queryByRole('searchbox')).toBeNull()
  })

  it('点选项就是选中并收起；底部「新建项目…」仍在', () => {
    const { onChange } = setup(6, {
      footer: () => <button type="button">新建项目…</button>,
    })
    open()
    expect(screen.getByRole('button', { name: '新建项目…' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('menuitemradio', { name: /测试项目4/ }))
    expect(onChange).toHaveBeenCalledWith('p4')
    expect(screen.queryByRole('searchbox')).toBeNull()
  })

  it('没有搜索框时（≤4 项）选项照旧可 Tab 到达', () => {
    setup(3)
    open()
    expect(screen.getByRole('menuitemradio', { name: /测试项目2/ })).toHaveAttribute(
      'tabindex',
      '0',
    )
  })
})
