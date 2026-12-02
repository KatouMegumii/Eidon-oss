import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { GridStepField } from './GridStepField'

/**
 * 「网格步长」那一行（2026-11-10 改版）：
 * 标签靠左、数字靠右，hover 展开二级侧边菜单（8 / 16 / 24 / 32 / 自定义）；
 * 选中那一档只在行尾落一枚勾；「自定义」点下去**就地变成输入框**。
 *
 * 单测落在这里而不是 `PageEditorPage.test.tsx`：那是整页的用例（已贴着 1000 行上限），
 * 而这一块的行为只跟自己有关。
 */
const renderField = (props: Partial<Parameters<typeof GridStepField>[0]> = {}) => {
  const onChange = vi.fn()
  const utils = render(
    <GridStepField value={24} presets={[8, 16, 24, 32]} onChange={onChange} {...props} />,
  )
  return { ...utils, onChange }
}

/** 行本身（hover 挂在这一层，不是那个数字按钮） */
const rowOf = (el: HTMLElement) => el.parentElement as HTMLElement
const openMenu = async (value: HTMLElement) => {
  fireEvent.mouseEnter(rowOf(value))
  return screen.findByRole('menu', { name: '网格步长' })
}

describe('GridStepField — 网格步长那一行', () => {
  it('标签靠左、值靠右，平时只有这一行（没有常驻的预设方片）', () => {
    const { container } = renderField()
    const row = container.firstElementChild as HTMLElement
    expect(row.querySelector('.grid-step__label')?.textContent).toBe('网格步长')
    expect(row.querySelector('.grid-step__value')?.textContent).toBe('24›')
    // 菜单没开时，DOM 里没有那一排档位
    expect(screen.queryByRole('menu', { name: '网格步长' })).toBeNull()
  })

  it('hover 展开侧边菜单：四个档位 + 自定义，当前那一档带勾', async () => {
    renderField()
    const menu = await openMenu(screen.getByLabelText('网格步长'))
    const rows = within(menu).getAllByRole('menuitemradio')
    expect(rows.map((r) => r.textContent)).toEqual(['8', '16', '24', '32', '自定义'])
    const checked = rows.filter((r) => r.getAttribute('aria-checked') === 'true')
    expect(checked).toHaveLength(1)
    expect(checked[0]!.textContent).toBe('24')
    // 勾在行尾那枚图标上（选中不靠底色表达）
    expect(checked[0]!.querySelector('.icon')).not.toBeNull()
  })

  it('点一档 = 提交并收起菜单', async () => {
    const { onChange } = renderField()
    const menu = await openMenu(screen.getByLabelText('网格步长'))
    await userEvent.click(within(menu).getByRole('menuitemradio', { name: '32' }))
    expect(onChange).toHaveBeenCalledWith(32, true)
    expect(screen.queryByRole('menu', { name: '网格步长' })).toBeNull()
  })

  it('值不在预设里时，勾落在「自定义」那一行', async () => {
    renderField({ value: 40 })
    const menu = await openMenu(screen.getByLabelText('网格步长'))
    const checked = within(menu)
      .getAllByRole('menuitemradio')
      .filter((r) => r.getAttribute('aria-checked') === 'true')
    expect(checked.map((r) => r.textContent)).toEqual(['自定义'])
  })

  it('「自定义」点下去就地变成输入框：输入的是预览（commit=false），回车才落库', async () => {
    const { onChange } = renderField()
    const menu = await openMenu(screen.getByLabelText('网格步长'))
    await userEvent.click(within(menu).getByRole('menuitemradio', { name: '自定义' }))

    const input = within(menu).getByLabelText('自定义步长')
    expect(input).toHaveFocus()
    await userEvent.clear(input)
    await userEvent.type(input, '40')
    // 打字过程中是"预览"：格线跟着变、但不落库
    expect(onChange).toHaveBeenLastCalledWith(40, false)
    await userEvent.keyboard('{Enter}')
    expect(onChange).toHaveBeenLastCalledWith(40, true)
    // 落库后收起
    expect(screen.queryByRole('menu', { name: '网格步长' })).toBeNull()
  })

  it('Esc 收起这一层菜单（不把值提交上去）', async () => {
    const { onChange } = renderField()
    const menu = await openMenu(screen.getByLabelText('网格步长'))
    await userEvent.click(within(menu).getByRole('menuitemradio', { name: '自定义' }))
    const input = within(menu).getByLabelText('自定义步长')
    await userEvent.clear(input)
    await userEvent.type(input, '40')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('menu', { name: '网格步长' })).toBeNull()
    expect(onChange).not.toHaveBeenCalledWith(40, true)
  })

  it('指针离开这一行（含菜单）就收起', async () => {
    renderField()
    const row = rowOf(screen.getByLabelText('网格步长'))
    await openMenu(screen.getByLabelText('网格步长'))
    fireEvent.mouseLeave(row)
    expect(screen.queryByRole('menu', { name: '网格步长' })).toBeNull()
  })
})
