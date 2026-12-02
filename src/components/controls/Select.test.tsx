import { useRef, useState } from 'react'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Select, type SelectOption } from './Select'
import { Popover } from './Popover'
import { AnchoredLayer } from './AnchoredLayer'

// jsdom 没有 canvas：把 getContext 明确桩成 null，走"按字符估算"那条兜底路径
// （不打这个桩，jsdom 会往 stderr 吐一条 "Not implemented"）
HTMLCanvasElement.prototype.getContext = (() => null) as never

const OPTIONS: SelectOption[] = [
  { value: 'a', label: '站点', hint: 'string' },
  { value: 'b', label: 'gmv', hint: 'decimal' },
  { value: 'c', label: '成交额', hint: 'integer' },
]

function Host({
  searchable = false,
  disabled = false,
  onChange = vi.fn(),
  options = OPTIONS,
}: {
  searchable?: boolean
  disabled?: boolean
  onChange?: (v: string) => void
  options?: SelectOption[]
}) {
  const [value, setValue] = useState('')
  return (
    <Select
      ariaLabel="字段"
      value={value}
      options={options}
      searchable={searchable}
      disabled={disabled}
      placeholder="选择字段"
      onChange={(v) => {
        setValue(v)
        onChange(v)
      }}
    />
  )
}

describe('Select（Eidon 规范控件）', () => {
  it('未选中时显示占位文案，点击打开候选列表', async () => {
    render(<Host />)
    const button = screen.getByRole('button', { name: '字段' })
    expect(button).toHaveTextContent('选择字段')
    expect(button).toHaveAttribute('aria-expanded', 'false')

    await userEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    const list = screen.getByRole('listbox', { name: '字段' })
    expect(within(list).getAllByRole('option')).toHaveLength(3)
    // 选项带类型提示
    expect(within(list).getByRole('option', { name: /站点/ })).toHaveTextContent('string')
  })

  it('`variant="panel"` 在尺寸类后面加面板档，调用方的类接在最后', () => {
    render(
      <Select
        ariaLabel="点击行为"
        value="none"
        options={[{ value: 'none', label: '无操作' }]}
        variant="panel"
        className="extra"
        onChange={() => {}}
      />,
    )
    expect(screen.getByRole('button', { name: '点击行为' }).className).toBe(
      'sel sel--md sel--panel extra',
    )
  })

  /**
   * 字段面板档（2026-11-19）：图表右栏「数据源」用它 —— 32px / 13px，
   * 行首可以带一枚图标（`leadingIcon`）。它下面是 30 高、12px 的字段 chip，
   * 下拉若还是 11px 会比 chip 里那行字还小，整块字阶就倒了。
   */
  it('`variant="panel-lg"` + `leadingIcon`：32 档，图标住在值前面', () => {
    render(
      <Select
        ariaLabel="数据集"
        value="d1"
        options={[{ value: 'd1', label: '订单明细 · v1' }]}
        variant="panel-lg"
        leadingIcon={<svg data-testid="leading-icon" />}
        onChange={() => {}}
      />,
    )
    const trigger = screen.getByRole('button', { name: '数据集' })
    expect(trigger.className).toBe('sel sel--md sel--panel-lg')
    // 行首图标是触发器里的第一个孩子，且不参与可访问名
    const leading = screen.getByTestId('leading-icon').closest('.sel__leading')
    expect(leading).not.toBeNull()
    expect(trigger.firstElementChild).toBe(leading)
    expect(leading!.getAttribute('aria-hidden')).toBe('true')
    expect(trigger).toHaveTextContent('订单明细 · v1')
  })

  /**
   * **图标触发器**（2026-11-10）：给了 `triggerIcon` 就只画那枚图标 —— 不画当前值、不画 caret，
   * 值由 `title` / `aria-label` 表达。浮层与键盘那一套不变（画布「尺寸预设」用它，好挤进别的行里）。
   */
  it('`triggerIcon`：触发器只有图标，浮层与选中逻辑照旧', async () => {
    const onChange = vi.fn()
    render(
      <Select
        ariaLabel="尺寸预设"
        title="尺寸预设 · 1440 × 900"
        value="a"
        options={[
          { value: 'a', label: '1440 × 900' },
          { value: 'b', label: '1920 × 1080' },
        ]}
        triggerIcon={<svg data-testid="trigger-icon" />}
        onChange={onChange}
      />,
    )
    const trigger = screen.getByRole('button', { name: '尺寸预设' })
    expect(trigger.className).toContain('sel--icon')
    // 只有那枚图标：没有值文字、没有 caret
    expect(screen.getByTestId('trigger-icon')).toBeInTheDocument()
    expect(trigger.textContent).toBe('')
    expect(trigger.querySelector('.sel__caret')).toBeNull()
    // 展开时触发器要能被落点认成"激活"（`active`）：颜色由落点那套图标按钮规则给，
    // 原语只报状态 —— 否则"展开着却还是一副 hover 灰"（用户 2026-11-11）
    expect(trigger.className).not.toContain('active')
    // 浮层照旧：点开能选，选完写回并关闭
    await userEvent.click(trigger)
    expect(trigger.className).toContain('active')
    expect(screen.getByRole('option', { name: '1920 × 1080' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('option', { name: '1920 × 1080' }))
    expect(onChange).toHaveBeenCalledWith('b')
    expect(screen.queryByRole('option')).toBeNull()
  })

  /**
   * 单选下拉**不画勾**（用户："只要选单项的，不需要展示选中状态"）：
   * 当前值已经写在控件上，列表里再用文字强调一次就够了，第三遍（勾）是多余的。
   */
  it('选项里没有勾：当前值只靠控件文字 + 列表里的文字强调标出来', async () => {
    render(<Host />)
    const button = screen.getByRole('button', { name: '字段' })
    await userEvent.click(button)
    await userEvent.click(screen.getByRole('option', { name: /gmv/ }))

    // 重开：当前值在控件上
    expect(button).toHaveTextContent('gmv')
    await userEvent.click(button)
    const list = screen.getByRole('listbox', { name: '字段' })
    expect(list.querySelector('.sel__check')).toBeNull()
    expect(list.querySelectorAll('svg.lucide-check')).toHaveLength(0)
    // 但"当前是哪个"仍然标出来了（文字强调，不是勾）
    expect(within(list).getByRole('option', { name: /gmv/ })).toHaveClass('sel__opt--selected')
  })

  /**
   * 浮层的宽度下限是**按最长那条选项量出来的**。
   *
   * 只给 `minWidth: 触发器宽度` 时，长选项会被自己的省略号截掉——用户截图报的就是
   * 「大于或等于」在下拉里显示成「大于…」。
   */
  it('浮层宽度下限装得下最长的选项（长选项不会被截）', async () => {
    render(
      <Host
        options={[
          { value: 'a', label: '大于或等于' },
          { value: 'b', label: '小于' },
        ]}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: '字段' }))
    const pop = document.querySelector('.sel__pop') as HTMLElement
    // 5 个全角字按 1em 估 = 5 × 13 = 65，再加选项内边距 16 + 浮层内边距 8 + 边框 2 + 滚动条 16
    expect(parseFloat(pop.style.minWidth)).toBeGreaterThanOrEqual(65 + 42)
  })

  it('选项带 hint 时把 hint 的宽度也算进去', async () => {
    render(
      <Host
        options={[
          { value: 'a', label: '短', hint: 'decimal' },
          { value: 'b', label: '长一点点' },
        ]}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: '字段' }))
    const pop = document.querySelector('.sel__pop') as HTMLElement
    // 最长的一条是「短 + decimal」：1 字(13) + 间距(8) + 7×0.6×11(≈46) + 内边距(26+16) ≈ 110
    expect(parseFloat(pop.style.minWidth)).toBeGreaterThan(105)
  })

  it('选中后写回并关闭，按钮显示所选值', async () => {
    const onChange = vi.fn()
    render(<Host onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: '字段' }))
    await userEvent.click(screen.getByRole('option', { name: /gmv/ }))

    expect(onChange).toHaveBeenCalledWith('b')
    expect(screen.getByRole('button', { name: '字段' })).toHaveTextContent('gmv')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('键盘可用：Enter 打开、↓ 移动、Enter 选中、Esc 关闭', async () => {
    const onChange = vi.fn()
    render(<Host onChange={onChange} />)
    const button = screen.getByRole('button', { name: '字段' })
    button.focus()

    await userEvent.keyboard('{Enter}')
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(onChange).toHaveBeenCalledWith('b')

    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('可搜索：输入过滤候选', async () => {
    render(<Host searchable />)
    await userEvent.click(screen.getByRole('button', { name: '字段' }))
    await userEvent.type(screen.getByLabelText('搜索 字段'), '成交')
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(1)
    expect(options[0]).toHaveTextContent('成交额')
  })

  it('没有匹配项时给出空态而不是空白浮层', async () => {
    render(<Host searchable />)
    await userEvent.click(screen.getByRole('button', { name: '字段' }))
    await userEvent.type(screen.getByLabelText('搜索 字段'), 'zzz')
    expect(screen.getByText('没有匹配项')).toBeInTheDocument()
  })

  it('点击浮层外部关闭', async () => {
    render(<Host />)
    await userEvent.click(screen.getByRole('button', { name: '字段' }))
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    await userEvent.click(document.body)
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('禁用时不打开', async () => {
    render(<Host disabled />)
    const button = screen.getByRole('button', { name: '字段' })
    expect(button).toBeDisabled()
    await userEvent.click(button)
    expect(screen.queryByRole('listbox')).toBeNull()
  })
})

describe('全仓不许再出现原生 <select>（`.dash` 设计稿孤岛除外）', () => {
  it('只允许 DashToolbar / DashInspector / ColorPicker', () => {
    // 原生 select 在 macOS 上完全是另一套外观与交互（圆角/蓝色高亮/无 hover），
    // 一眼就不像 Eidon。这三个文件都属于 `.dash` 工作台（设计稿 1:1 移植、整份豁免）。
    const root = resolve(process.cwd(), 'src')
    const allowed = new Set([
      'products/canvas/DashToolbar.tsx',
      'products/canvas/DashInspector.tsx',
      'components/controls/ColorPicker.tsx',
    ])
    const offenders: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = resolve(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (entry.name.endsWith('.tsx') && !entry.name.includes('.test.')) {
          const rel = full.slice(root.length + 1)
          if (allowed.has(rel)) continue
          const src = readFileSync(full, 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/^\s*\/\/.*$/gm, '')
          if (/<select[\s>]/.test(src)) offenders.push(rel)
        }
      }
    }
    walk(root)
    expect(offenders, '用 components/controls/Select；设计稿孤岛要显式列进 allowed').toEqual([])
  })
})

/**
 * 选项列表**不预留滚动条槽**（2026-11-10）。
 *
 * 用户圈着「尺寸预设」那个下拉："右侧有一列空的，找到根因修掉"。根因是 `.sel__list` 上的
 * `scrollbar-gutter: stable` —— 它在**根本不滚动**的短列表里也预留 5–15px，于是每一行右边多出
 * 一条空列（行比列表窄、高亮够不到列表右缘）。改成 `auto` 之后只有真要滚时才占宽度，
 * 长列表那点余量由 `measureContent()` 的 16px 备着。
 */
describe('选项列表的滚动条槽（2026-11-10）', () => {
  it('`.sel__list` 用 `scrollbar-gutter: auto`，短列表不留空列', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/controls.css'), 'utf8')
    const at = css.indexOf('\n.sel__list {')
    expect(at).toBeGreaterThan(-1)
    const rule = css.slice(at, css.indexOf('}', at) + 1)
    expect(rule).toContain('scrollbar-gutter: auto')
    expect(rule).not.toContain('scrollbar-gutter: stable')
  })
})

/**
 * 浮层套浮层（2026-11-03 起 `Select` 一律 portal 出去，`inline` 档删掉；画布浮层也换成 `AnchoredLayer`）。
 *
 * 以前画布那几枚 `Select` 要原地渲染：宿主浮层用手写的"点外面"判断，portal 出去的选项不是宿主后代，
 * 点选项会把宿主整个关掉。现在钉的是**行为**本身：点里层的选项只关里层。
 */
function PopoverHost({ onPick }: { onPick: (v: string) => void }) {
  const anchorRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(true)
  return (
    <>
      <button ref={anchorRef} type="button">
        锚点
      </button>
      <Popover anchorRef={anchorRef} open={open} onClose={() => setOpen(false)} ariaLabel="宿主">
        <div data-testid="host-body">
          <Select value="a" options={OPTIONS} ariaLabel="里层下拉" onChange={onPick} />
        </div>
      </Popover>
    </>
  )
}

/** 画布那种宿主：点开时挂到产品根（`[data-product]`，画布那个就是 `.dash`） */
function ScopedHost() {
  const hostRef = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <div className="dash" data-product="canvas" data-testid="scope">
      <span ref={hostRef}>
        <button type="button" onClick={() => setOpen(true)}>
          打开宿主
        </button>
        <AnchoredLayer
          anchorRef={hostRef}
          container="product"
          open={open}
          onClose={() => {}}
          role="dialog"
          ariaLabel="宿主"
        >
          <Select value="a" options={OPTIONS} ariaLabel="里层下拉" onChange={() => {}} />
        </AnchoredLayer>
      </span>
    </div>
  )
}

describe('Select · 浮层套浮层', () => {
  it('共享 Popover 宿主：点选项写回，宿主不关', async () => {
    const onPick = vi.fn()
    render(<PopoverHost onPick={onPick} />)
    await userEvent.click(await screen.findByRole('button', { name: '里层下拉' }))
    await userEvent.click(screen.getByRole('option', { name: /gmv/ }))
    expect(onPick).toHaveBeenCalledWith('b')
    expect(screen.getByRole('dialog', { name: '宿主' })).toBeInTheDocument()
  })

  it('点宿主里的空白：只关里层', async () => {
    render(<PopoverHost onPick={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: '里层下拉' }))
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    await userEvent.click(screen.getByTestId('host-body'))
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.getByRole('dialog', { name: '宿主' })).toBeInTheDocument()
  })

  it('宿主挂在 `.dash` 里时，里层下拉仍挂 body（不跟进 `.dash`，不吃工作台样式）', async () => {
    render(<ScopedHost />)
    await userEvent.click(screen.getByRole('button', { name: '打开宿主' }))
    const host = await screen.findByRole('dialog', { name: '宿主' })
    expect(screen.getByTestId('scope').contains(host)).toBe(true)
    await userEvent.click(within(host).getByRole('button', { name: '里层下拉' }))
    const list = screen.getByRole('listbox')
    expect(list.closest('.dash')).toBeNull()
  })
})
