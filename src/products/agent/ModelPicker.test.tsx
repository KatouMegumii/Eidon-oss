/**
 * 输入卡的「模型 / 推理等级」选择器（交互照 DSH 的两段式，用户 2026-10-21）。
 *
 * 钉住这几件事（都是"改一行就静默跑坏"的）：
 * ① 常态就把**两个值**摆在触发器上（不必点开才知道这一轮用哪个模型、想多深）；
 * ② 打开是**根菜单两行**：模型 / 推理等级；
 * ③ 点一行，**整个浮层换成那一项的列表**（两行消失），不是把列表插在两行之间；
 * ④ 模型超过 4 个才给搜索框（照 DSH 的 `choices.length > 4`）；
 * ⑤ 选完**立即关闭**并把焦点还给触发器（照 DSH，不是"留着继续设另一行"）；
 * ⑥ Esc / Shift+Tab 先从列表退回根菜单，再按才关。
 */
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ModelPicker } from './ModelPicker'

const MODELS = [
  { id: 'm1', name: 'DeepSeek-V4.1-Flash' },
  { id: 'm2', name: 'qwen3.7-max' },
]

/** 5 个模型（> 4）—— 会出现搜索框。 */
const MANY = [
  { id: 'm1', name: 'DeepSeek-V4.1-Flash' },
  { id: 'm2', name: 'qwen3.7-max' },
  { id: 'm3', name: 'qwen3.7-plus' },
  { id: 'm4', name: 'claude-haiku-4-5' },
  { id: 'm5', name: 'qwen3.8-max' },
]

const setup = (over: Partial<React.ComponentProps<typeof ModelPicker>> = {}) => {
  const onModel = vi.fn()
  const onLevel = vi.fn()
  render(
    <ModelPicker
      models={MODELS}
      model="m1"
      level="high"
      loading={false}
      onModel={onModel}
      onLevel={onLevel}
      {...over}
    />,
  )
  return { onModel, onLevel }
}

const trigger = () => screen.getByRole('button', { name: /DeepSeek-V4\.1-Flash|无可用模型/ })
const openRoot = () => fireEvent.click(trigger())
const drillModel = () => {
  openRoot()
  fireEvent.click(screen.getByRole('menuitem', { name: /模型/ }))
}

describe('ModelPicker', () => {
  it('常态把当前模型与推理等级都摆在触发器上', () => {
    setup()
    expect(trigger()).toHaveTextContent('高')
    // 菜单没点开时不存在
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('窄对话（compact）：只剩一枚 Astroid，名字 / 档位 / 箭头都不画，菜单照旧', () => {
    setup({ compact: true })
    const btn = screen.getByRole('button', { name: '模型：DeepSeek-V4.1-Flash，推理等级：高' })

    expect(btn.querySelector('.lucide-astroid')).not.toBeNull()
    expect(btn).not.toHaveTextContent('DeepSeek')
    expect(btn.querySelector('.lucide-chevron-up')).toBeNull()
    expect(btn).toHaveClass('agent__picker-trigger--icon')

    fireEvent.click(btn)
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('打开是根菜单：只有「模型 / 推理等级」两行，列表还没出来', () => {
    setup()
    openRoot()

    expect(screen.getByRole('menu')).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: /模型/ })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: /推理等级/ })).toBeInTheDocument()
    // 列表/搜索都还没有：必须再点一行才进
    expect(screen.queryAllByRole('menuitemradio')).toHaveLength(0)
    expect(screen.queryByRole('searchbox')).toBeNull()
  })

  it('点「模型」后整层换成列表：根菜单两行消失', () => {
    setup()
    drillModel()

    expect(screen.queryByRole('menuitem', { name: /推理等级/ })).toBeNull()
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(2)
    expect(screen.getByRole('menuitemradio', { name: 'DeepSeek-V4.1-Flash' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
  })

  it('选模型：回调 + **立即关闭**', () => {
    const { onModel } = setup()
    drillModel()

    fireEvent.click(screen.getByRole('menuitemradio', { name: 'qwen3.7-max' }))
    expect(onModel).toHaveBeenCalledWith('m2')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('选推理等级：回调 + 立即关闭', () => {
    const { onLevel } = setup()
    openRoot()
    fireEvent.click(screen.getByRole('menuitem', { name: /推理等级/ }))

    fireEvent.click(screen.getByRole('menuitemradio', { name: '最高' }))
    expect(onLevel).toHaveBeenCalledWith('max')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('模型 ≤ 4 个时没有搜索框；> 4 个才有（照 DSH）', () => {
    setup()
    drillModel()
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(2)
  })

  it('模型 > 4 个时给搜索框，按不连续子序列过滤，可清除', () => {
    setup({ models: MANY })
    drillModel()

    const search = screen.getByRole('searchbox', { name: '搜索模型' })
    expect(search).toHaveAttribute('placeholder', '搜索模型…')

    fireEvent.change(search, { target: { value: 'q3' } })
    let options = screen.getAllByRole('menuitemradio')
    expect(options.map((o) => o.textContent?.trim())).toEqual([
      'qwen3.7-max',
      'qwen3.7-plus',
      'qwen3.8-max',
    ])

    fireEvent.change(search, { target: { value: 'zzz' } })
    expect(screen.queryAllByRole('menuitemradio')).toHaveLength(0)
    expect(screen.getByText('没有匹配的模型。')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '清除搜索' }))
    options = screen.getAllByRole('menuitemradio')
    expect(options).toHaveLength(5)
  })

  it('键盘：搜索时 ↑/↓ 只挪高亮，Enter 选中高亮项', () => {
    const { onModel } = setup({ models: MANY })
    drillModel()

    const search = screen.getByRole('searchbox', { name: '搜索模型' })
    // 打开时高亮落在当前模型（m1）
    expect(document.getElementById('agent-model-options-opt-0')).toHaveAttribute('data-highlighted')

    fireEvent.keyDown(search, { key: 'ArrowDown' })
    expect(document.getElementById('agent-model-options-opt-1')).toHaveAttribute('data-highlighted')
    expect(search).toHaveFocus()

    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onModel).toHaveBeenCalledWith('m2')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('Esc：列表 → 根菜单 → 关（先退一层）', () => {
    setup()
    drillModel()
    expect(screen.queryByRole('menuitem', { name: /推理等级/ })).toBeNull()

    fireEvent.keyDown(document, { key: 'Escape' })
    // 退回根菜单
    expect(screen.getByRole('menuitem', { name: /推理等级/ })).toBeInTheDocument()
    expect(screen.queryAllByRole('menuitemradio')).toHaveLength(0)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('Shift+Tab：列表 → 根菜单；根菜单上再按才关', () => {
    setup()
    drillModel()

    fireEvent.keyDown(screen.getAllByRole('menuitemradio')[0], { key: 'Tab', shiftKey: true })
    expect(screen.getByRole('menuitem', { name: /模型/ })).toBeInTheDocument()

    fireEvent.keyDown(screen.getByRole('menuitem', { name: /模型/ }), {
      key: 'Tab',
      shiftKey: true,
    })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('行上按 Tab = 选中这一行（照 DSH）', () => {
    const { onModel } = setup()
    drillModel()

    fireEvent.keyDown(screen.getByRole('menuitemradio', { name: 'qwen3.7-max' }), { key: 'Tab' })
    expect(onModel).toHaveBeenCalledWith('m2')
  })

  it('菜单**往上弹**、右缘对齐（输入卡贴底，往下会翻出视野）', async () => {
    setup()
    openRoot()
    // 定位层 = 面板的父元素，Base UI 把实际朝向写在 data-side / data-align 上
    const menu = screen.getByRole('menu', { name: '模型与推理等级' })
    await waitFor(() => expect(menu.parentElement).toHaveAttribute('data-side', 'top'))
    expect(menu.parentElement).toHaveAttribute('data-align', 'end')
    // 位置只归定位层：面板的类里不能再有自己的绝对定位（两套一起生效就会偏出一截）
    const css = readFileSync(resolve(process.cwd(), 'src/products/agent/ai-chat.css'), 'utf8')
    const i = css.indexOf('.agent__picker-menu {')
    expect(i).toBeGreaterThan(-1)
    const rule = css.slice(i, css.indexOf('}', i))
    expect(rule).not.toMatch(/position:\s*(absolute|fixed)|\b(top|bottom|left|right):/)
  })

  it('没有模型时列表里说"没有可用模型"，不假装有', () => {
    setup({ models: [], model: '', loading: false })
    expect(trigger()).toHaveTextContent('无可用模型')

    drillModel()
    expect(screen.getByText('没有可用模型')).toBeInTheDocument()
  })
})
