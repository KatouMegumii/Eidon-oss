import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ColorPicker } from './ColorPicker'
import {
  DEFAULT_COLOR_PRESETS,
  PALETTE_GLOBAL_KEY,
  paletteFor,
  usePalette,
  useRecentColors,
} from '../../lib/colorHistory'

/**
 * 取色盘（用户 2026-10-14 给了设计稿要求"完全复刻"，并选了"渐变全覆盖"）。
 * 这份表钉三件事：① 设计稿那套结构都在；② 实际功能真的生效（值以**一条 CSS 背景值**进出）；
 * ③ 没实现的（吸管）不画出来。
 */
describe('ColorPicker · 设计稿那套结构', () => {
  beforeEach(() => {
    localStorage.clear()
    useRecentColors.setState({ recent: [] })
    usePalette.setState({ byProject: {} })
  })

  it('点开才出；头部是「填充」+ 复制 + 关闭', async () => {
    render(<ColorPicker label="填充" value="#536DE9" onChange={() => {}} />)
    expect(screen.queryByRole('dialog', { name: '填充' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: '填充' }))
    const panel = screen.getByRole('dialog', { name: '填充' })
    expect(within(panel).getByText('填充')).toBeInTheDocument()
    // 复制的就是**整条 CSS 值**（纯色是 #rrggbbaa，渐变是 linear-gradient(...)），
    // 所以提示与无障碍名都写清是"复制 CSS"（用户 2026-10-14 让确认过）
    expect(within(panel).getByRole('button', { name: '复制 填充 CSS' })).toBeInTheDocument()
    // 关闭
    await userEvent.click(within(panel).getByRole('button', { name: '关闭' }))
    expect(screen.queryByRole('dialog', { name: '填充' })).toBeNull()
  })

  it('三档填充模式都在，点线性渐变会**真的换成渐变值**（受控组件：父级要回写）', async () => {
    const onChange = vi.fn()
    const { rerender } = render(<ColorPicker label="填充" value="#536DE9" onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: '填充' }))
    const panel = screen.getByRole('dialog', { name: '填充' })
    for (const t of ['纯色', '线性渐变', '径向渐变']) {
      expect(within(panel).getByRole('tab', { name: t })).toBeInTheDocument()
    }
    await userEvent.click(within(panel).getByRole('tab', { name: '线性渐变' }))
    const css = onChange.mock.calls[onChange.mock.calls.length - 1]?.[0] as string
    expect(css.startsWith('linear-gradient(135deg, ')).toBe(true)
    expect(onChange.mock.calls[onChange.mock.calls.length - 1]?.[1]).toBe(true)
    // 它是**受控**的：父级把新值回写进来，才轮到「渐变色标」那一节出现
    rerender(<ColorPicker label="填充" value={css} onChange={onChange} />)
    const p2 = screen.getByRole('dialog', { name: '填充' })
    expect(within(p2).getByText('渐变色标')).toBeInTheDocument()
    expect(within(p2).getByLabelText('色标位置')).toBeInTheDocument()
    expect(within(p2).getByLabelText('渐变角度')).toBeInTheDocument()
  })

  it('`gradient={false}` 时不出模式切换（纯色场景）', async () => {
    render(<ColorPicker label="填充" value="#536DE9" onChange={() => {}} gradient={false} />)
    await userEvent.click(screen.getByRole('button', { name: '填充' }))
    expect(screen.queryByRole('tab', { name: '线性渐变' })).toBeNull()
  })

  it('SV 区 / 色相条 / 透明度条都在，且 SV 是自绘那套（不是第三方 DOM）', async () => {
    render(<ColorPicker label="填充" value="#536DE9" onChange={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: '填充' }))
    const panel = screen.getByRole('dialog', { name: '填充' })
    expect(panel.querySelector('.sv')).not.toBeNull()
    expect(panel.querySelector('.sv-white')).not.toBeNull()
    expect(panel.querySelector('.sv-black')).not.toBeNull()
    expect(panel.querySelector('.sv-pointer')).not.toBeNull()
    expect(panel.querySelector('.track--hue')).not.toBeNull()
    expect(panel.querySelector('.alpha-fill')).not.toBeNull()
    expect(panel.querySelector('.react-colorful')).toBeNull()
    expect(within(panel).getByLabelText('色相')).toBeInTheDocument()
    expect(within(panel).getByLabelText('透明度')).toBeInTheDocument()
  })

  it('通道：HEX 输入真的改值；非法 HEX 出红字且不改值', async () => {
    const onChange = vi.fn()
    render(<ColorPicker label="填充" value="#536DE9" onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: '填充' }))
    const hex = screen.getByLabelText('HEX颜色值')
    expect(hex).toHaveValue('536de9')
    fireEvent.change(hex, { target: { value: 'FF0000' } })
    fireEvent.blur(hex)
    // 统一小写（仓库既有数据与 DEFAULT_COLOR_PRESETS 都是小写）
    expect(onChange.mock.calls[onChange.mock.calls.length - 1]?.[0]).toBe('#ff0000')
    // 非法：红字 + 不回调
    onChange.mockClear()
    fireEvent.change(hex, { target: { value: 'ZZZ' } })
    fireEvent.blur(hex)
    expect(screen.getByRole('status')).toHaveTextContent('HEX')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('格式切到 RGB 后通道变成三个数字框', async () => {
    render(<ColorPicker label="填充" value="#FF0000" onChange={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: '填充' }))
    await userEvent.selectOptions(screen.getByLabelText('颜色格式'), 'rgb')
    expect(screen.getByLabelText('R颜色值')).toHaveValue(255)
    expect(screen.getByLabelText('G颜色值')).toHaveValue(0)
    expect(screen.getByLabelText('B颜色值')).toHaveValue(0)
  })

  it('项目色板：点一个色块 = 换成那个纯色', async () => {
    const onChange = vi.fn()
    render(<ColorPicker label="填充" value="#536DE9" onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: '填充' }))
    const first = DEFAULT_COLOR_PRESETS[0]!
    await userEvent.click(screen.getByRole('button', { name: `选择颜色 ${first}` }))
    expect(onChange.mock.calls[onChange.mock.calls.length - 1]?.[0]).toBe(first)
    expect(onChange.mock.calls[onChange.mock.calls.length - 1]?.[1]).toBe(true)
  })

  it('「＋ 添加当前颜色」真的把当前色**加进项目色板**（并顺带进最近使用）', async () => {
    // 用户 2026-10-14："这个色板的添加当前颜色，是把当前颜色添加到色板啊，为啥不生效"
    // 原来那排色板渲染的是写死的常量、"＋"却 push 到最近使用 → 加什么都进不去色板。
    render(<ColorPicker label="填充" value="#123456" onChange={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: '填充' }))
    const before = paletteFor(usePalette.getState().byProject, PALETTE_GLOBAL_KEY)
    expect(before).not.toContain('#123456')
    await userEvent.click(screen.getByRole('button', { name: '添加当前颜色' }))
    // 色板真的多了一个，而且**界面上的色板**也多了一个色块
    expect(paletteFor(usePalette.getState().byProject, PALETTE_GLOBAL_KEY)).toContain('#123456')
    expect(screen.getByRole('button', { name: '选择颜色 #123456' })).toBeInTheDocument()
    expect(useRecentColors.getState().recent[0]).toBe('#123456')
    // 再加一次：不重复
    await userEvent.click(screen.getByRole('button', { name: '添加当前颜色' }))
    expect(
      paletteFor(usePalette.getState().byProject, PALETTE_GLOBAL_KEY).filter(
        (c) => c === '#123456',
      ),
    ).toHaveLength(1)
  })

  it('复制完给反馈：图标变对号 + 提示改「已复制」，约 1.2s 后复原（用户 2026-10-14）', async () => {
    render(<ColorPicker label="填充" value="#536de9" onChange={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: '填充' }))
    const panel = screen.getByRole('dialog', { name: '填充' })
    const copy = within(panel).getByRole('button', { name: '复制 填充 CSS' })
    expect(copy.querySelector('.icon')).not.toBeNull()
    await userEvent.click(copy)
    // 立刻变成"已复制"（图标换成对号 + 提示改字 + 点亮）
    const done = await within(panel).findByRole('button', { name: '已复制 填充 CSS' })
    expect(done.getAttribute('data-tooltip')).toBe('已复制')
    expect(done).toHaveClass('active')
    // 之后自己复原
    await waitFor(
      () =>
        expect(within(panel).getByRole('button', { name: '复制 填充 CSS' })).toBeInTheDocument(),
      { timeout: 2500 },
    )
  })

  it('**没有 EyeDropper 就不画吸管**（不许"看着能点"）', async () => {
    expect('EyeDropper' in window).toBe(false)
    render(<ColorPicker label="填充" value="#536DE9" onChange={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: '填充' }))
    expect(screen.queryByRole('button', { name: '吸管取色' })).toBeNull()
  })

  it('透明：值是 transparent 时触发器不画色块底色（走棋盘格）', () => {
    render(<ColorPicker label="填充" value="transparent" onChange={() => {}} />)
    const swatch = document.querySelector('.color-picker__swatch') as HTMLElement
    expect(swatch.style.background).toBe('')
  })

  it('底部那条 wording 条已经删掉（用户 2026-10-14："这个 wording 的单独的条不要了"）', async () => {
    render(<ColorPicker label="填充" value="#536de9" onChange={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: '填充' }))
    const panel = screen.getByRole('dialog', { name: '填充' })
    expect(panel.querySelector('.picker-foot')).toBeNull()
    expect(screen.queryByText(/实时预览|点击渐变条添加色标/)).toBeNull()
  })

  it('色标位置 / 渐变角度：**两个字段并成一行**，单位在框里靠右，复用可拖动数字框', async () => {
    const g = 'linear-gradient(135deg, #536de9ff 0%, #c798ddff 100%)'
    render(<ColorPicker label="填充" value={g} onChange={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: '填充' }))
    const panel = screen.getByRole('dialog', { name: '填充' })
    // 两个字段同属那一行（同一个 .grad-inputs 容器）
    const wrap = panel.querySelector('.grad-inputs') as HTMLElement
    expect(wrap).not.toBeNull()
    for (const name of ['色标位置', '渐变角度']) {
      const input = within(panel).getByLabelText(name)
      // 单位在**框里**：输入框与 .unit 是同一个 .unit-field 的子元素
      const field = input.closest('.unit-field') as HTMLElement
      expect(field).not.toBeNull()
      expect(wrap.contains(field)).toBe(true)
      expect(field.querySelector('.unit')).not.toBeNull()
    }
    // 那两枚 scrub icon 不再存在
    expect(panel.querySelector('.scrub')).toBeNull()
    expect(within(panel).queryByText('↔')).toBeNull()
    expect(within(panel).queryByText('↻')).toBeNull()
  })
})

describe('调色盘 · 拖动不许把文字选蓝（用户第三次报，2026-10-14）', () => {
  beforeEach(() => {
    localStorage.clear()
    useRecentColors.setState({ recent: [] })
    usePalette.setState({ byProject: {} })
  })

  const openPanel = async () => {
    render(<ColorPicker label="填充" value="#536de9" onChange={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: '填充' }))
    return screen.getByRole('dialog', { name: '填充' })
  }

  it('SV 区：**按下那一刻**就拦默认行为，并且上了整窗的锁', async () => {
    const panel = await openPanel()
    const sv = panel.querySelector('.sv') as HTMLElement
    const down = new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 10,
      clientY: 10,
    })
    sv.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    expect(document.body.classList.contains('is-dragging-canvas')).toBe(true)
    fireEvent.pointerUp(sv)
    expect(document.body.classList.contains('is-dragging-canvas')).toBe(false)
  })

  it('渐变条：按下也拦默认行为 + 上锁（原来漏了这一处）', async () => {
    const g = 'linear-gradient(135deg, #536de9ff 0%, #c798ddff 100%)'
    render(<ColorPicker label="填充" value={g} onChange={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: '填充' }))
    const panel = screen.getByRole('dialog', { name: '填充' })
    const track = panel.querySelector('.gradient-track') as HTMLElement
    const down = new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 10,
      clientY: 10,
    })
    track.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    expect(document.body.classList.contains('is-dragging-canvas')).toBe(true)
    fireEvent.pointerUp(track)
    expect(document.body.classList.contains('is-dragging-canvas')).toBe(false)
  })

  it('色标把手：按下也拦默认行为 + 上锁', async () => {
    const g = 'linear-gradient(135deg, #536de9ff 0%, #c798ddff 100%)'
    render(<ColorPicker label="填充" value={g} onChange={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: '填充' }))
    const panel = screen.getByRole('dialog', { name: '填充' })
    const stop = panel.querySelector('.stop') as HTMLElement
    const down = new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 10,
      clientY: 10,
    })
    stop.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    expect(document.body.classList.contains('is-dragging-canvas')).toBe(true)
    fireEvent.pointerUp(stop)
  })
})

describe('项目色板按项目分开（用户 2026-10-14："改成每个项目一份"）', () => {
  beforeEach(() => {
    localStorage.clear()
    usePalette.setState({ byProject: {} })
    useRecentColors.setState({ recent: [] })
  })

  const openWith = async (key: string, value: string) => {
    render(<ColorPicker label="填充" value={value} onChange={() => {}} paletteKey={key} />)
    await userEvent.click(screen.getByRole('button', { name: '填充' }))
    return screen.getByRole('dialog', { name: '填充' })
  }

  it('项目 A 加的颜色，项目 B 的色板里没有', async () => {
    const a = await openWith('proj-a', '#123456')
    await userEvent.click(within(a).getByRole('button', { name: '添加当前颜色' }))
    expect(paletteFor(usePalette.getState().byProject, 'proj-a')).toContain('#123456')
    // B 那一格没被写过
    expect(usePalette.getState().byProject['proj-b']).toBeUndefined()
    expect(paletteFor(usePalette.getState().byProject, 'proj-b')).not.toContain('#123456')
  })

  it('没存过的项目回落到默认那排色（不写库）', () => {
    expect(paletteFor({}, 'proj-x')).toEqual(DEFAULT_COLOR_PRESETS)
    expect(usePalette.getState().byProject['proj-x']).toBeUndefined()
  })
})

describe('项目色板 · 删除（用户 2026-10-14）', () => {
  beforeEach(() => {
    localStorage.clear()
    usePalette.setState({ byProject: {} })
    useRecentColors.setState({ recent: [] })
  })

  const openWith = async () => {
    render(<ColorPicker label="填充" value="#123456" onChange={() => {}} paletteKey="p1" />)
    await userEvent.click(screen.getByRole('button', { name: '填充' }))
    return screen.getByRole('dialog', { name: '填充' })
  }

  it('头部是**两枚 icon only**（＋ 与 删除），详细说明在 tooltip 里', async () => {
    const panel = await openWith()
    const add = within(panel).getByRole('button', { name: '添加当前颜色' })
    const del = within(panel).getByRole('button', { name: '删除色板里的颜色' })
    for (const b of [add, del]) {
      expect(b.textContent).toBe('')
      expect(b.querySelector('.icon')).not.toBeNull()
      expect(b.getAttribute('data-tooltip')).toBeTruthy()
    }
  })

  it('点删除进**删除模式**：色块上出现圆圈叉；点叉 → 确认弹窗（带颜色信息）→ 确认才删', async () => {
    const panel = await openWith()
    // 先把 #123456 加进色板
    await userEvent.click(within(panel).getByRole('button', { name: '添加当前颜色' }))
    expect(paletteFor(usePalette.getState().byProject, 'p1')).toContain('#123456')
    // 还没进删除模式：没有叉
    expect(within(panel).queryByRole('button', { name: '删除色板颜色 #123456' })).toBeNull()

    await userEvent.click(within(panel).getByRole('button', { name: '删除色板里的颜色' }))
    const x = within(panel).getByRole('button', { name: '删除色板颜色 #123456' })
    await userEvent.click(x)
    // **通用确认弹窗**（共享 ConfirmDialog → 共享 Modal）：
    // 它自带 role="dialog" / aria-modal / aria-labelledby / 标题图标 —— 这些正是自己拼 markup 时漏掉的
    const dialog = screen.getByRole('dialog', { name: '从色板中删除颜色' })
    expect(dialog).toHaveClass('modal')
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog.querySelector('.modal__title-icon')).not.toBeNull()
    // 句式照仓库那张通用确认弹窗（"删除 1 个数据集：此操作不可恢复。"），
    // 并把"哪一个"说具体（色块 + 十六进制）
    const msg = dialog.querySelector('.modal-confirm__message')?.textContent ?? ''
    expect(msg).toContain('删除 1 个颜色')
    expect(msg).toContain('#123456')
    expect(msg).toContain('此操作不可恢复')
    expect(dialog.querySelector('.confirm-color__chip')).not.toBeNull()
    // 键位也照那张：取消 + 危险档「删除」
    expect(within(dialog).getByRole('button', { name: '取消' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: '删除' })).toHaveClass('btn--danger')
    // 取消 → 不删
    await userEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    expect(paletteFor(usePalette.getState().byProject, 'p1')).toContain('#123456')
    // 再来一次并确认 → 真的删掉，界面上也没了
    await userEvent.click(within(panel).getByRole('button', { name: '删除色板颜色 #123456' }))
    const d2 = screen.getByText('从色板中删除颜色').closest('.modal') as HTMLElement
    await userEvent.click(within(d2).getByRole('button', { name: '删除' }))
    expect(paletteFor(usePalette.getState().byProject, 'p1')).not.toContain('#123456')
    expect(within(panel).queryByRole('button', { name: '选择颜色 #123456' })).toBeNull()
  })

  it('删除确认开着时 Esc 只关确认、面板还在；再按一下才关面板', async () => {
    // 面板在 document 上听 Esc 并截住冒泡，确认弹窗自己等不到 window 上那一下（踩过：按了没反应）
    const panel = await openWith()
    await userEvent.click(within(panel).getByRole('button', { name: '添加当前颜色' }))
    await userEvent.click(within(panel).getByRole('button', { name: '删除色板里的颜色' }))
    await userEvent.click(within(panel).getByRole('button', { name: '删除色板颜色 #123456' }))
    expect(screen.getByRole('dialog', { name: '从色板中删除颜色' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: '从色板中删除颜色' })).toBeNull()
    expect(screen.getByRole('dialog', { name: '填充' })).toBeInTheDocument()
    expect(paletteFor(usePalette.getState().byProject, 'p1')).toContain('#123456')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: '填充' })).toBeNull()
  })

  it('删除模式下点色块本身不改颜色（避免误操作）', async () => {
    const panel = await openWith()
    await userEvent.click(within(panel).getByRole('button', { name: '删除色板里的颜色' }))
    const swatch = within(panel).getByRole('button', { name: '选择颜色 #ffffff' })
    await userEvent.click(swatch)
    // 只是进删除模式，点它不该把当前色改成白色（input 仍是 123456）
    expect(within(panel).getByLabelText('HEX颜色值')).toHaveValue('123456')
  })
})
