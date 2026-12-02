import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { ChevronDown } from 'lucide-react'
import { AnchoredLayer } from './AnchoredLayer'
import { MenuRows } from './MenuRows'
import { textWidth } from './textWidth'

/**
 * 自定义下拉（Eidon 的规范控件，替代浏览器默认 `<select>`）。
 *
 * 为什么必须有它：AGENTS 明令 "no browser-default control appearance"，而原生
 * `<select>` 在 macOS 上完全是另一套外观与交互（圆角、蓝色高亮、无 hover 态、
 * 无法做搜索/分组/提示），一眼就不像 Eidon。这里按规范实现：
 * - 高度只有 `sm`(24px) / `md`(28px) 两档，13px 文字，6px 圆角；
 * - hover / pressed / focus-visible / disabled 四态齐全；
 * - 浮层 10px 圆角 + Level-2 阴影，定位与关闭走共享的 `AnchoredLayer`（Base UI）；
 * - 键盘：Enter/Space 打开、↑↓ 移动、Enter 选中、Esc 关闭、Home/End 跳首尾、可选打字搜索。
 *
 * **选项不画勾**：这个控件的值就是一个（`value: string`），当前值已经写在控件上、在列表里也用
 * `.sel__opt--selected` 的文字强调标出来了，再画一枚勾是把同一件事说第三遍
 * （用户："只要选单项的，不需要展示选中状态"）。真正要"多选/勾选"的地方是另一套东西
 * （`CompositeSourcePicker` 那种复选列表，它自己拼 `sel__opt` + `sel__check`）。
 */
export interface SelectOption {
  value: string
  label: string
  /** 右侧次要说明（如类型、行数）。 */
  hint?: string
  disabled?: boolean
  /**
   * 这一条**上面**画一条分隔线：把"顺手一起的几档"和"另一种玩法"分开
   * （字段设置里就是 `计算/维度/分桶` 与 `高级（自定义SQL）` 之间那一条）。
   */
  dividerBefore?: boolean
}

/**
 * 一份选项列表铺开要占多宽：最长的那条（文字 + 可选 hint）+ 各种内边距。
 *
 * 数字都来自 `controls.css`：选项左右各 `var(--sp-2)`(8px)、浮层 `var(--sp-1)`(4px) 两圈、
 * 边框 2px、hint 前有 `var(--sp-2)`(8px) 间距；再给滚动条留 16px——经典滚动条会占宽度
 * （`.sel__list` 上已经写了 `scrollbar-gutter: stable`），不给它留位置就等于把标签挤到省略号里。
 *
 * 字体取触发器上的那套（family 一致），但**字号按选项自己的档位**（`.sel__opt` 是 13px、
 * `.sel__hint` 是 11px）——触发器可能被某个模块压到 12px（比如数据集详情页那个紧凑面板），
 * 按它量会把选项量窄。
 */
function measureContent(options: SelectOption[], anchor: HTMLElement | null): number {
  if (!anchor) return 0
  let font = '13px sans-serif'
  try {
    const cs = getComputedStyle(anchor)
    if (cs.font) font = cs.font
  } catch {
    // 取不到就用上面的兜底字体
  }
  const optionFont = font.replace(/\d+(?:\.\d+)?px/, '13px')
  const hintFont = font.replace(/\d+(?:\.\d+)?px/, '11px')
  let widest = 0
  for (const o of options) {
    const w = textWidth(o.label, optionFont) + (o.hint ? 8 + textWidth(o.hint, hintFont) : 0)
    if (w > widest) widest = w
  }
  return widest === 0 ? 0 : Math.ceil(widest) + 8 * 2 + 4 * 2 + 2 + 16
}

export function Select({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = '请选择',
  size = 'md',
  searchable = false,
  disabled = false,
  showCheck = false,
  triggerIcon,
  leadingIcon,
  popoverAlign = 'start',
  popoverBoundary,
  title,
  className,
  onOpen,
  variant = 'default',
}: {
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
  ariaLabel: string
  placeholder?: string
  size?: 'sm' | 'md'
  /**
   * `panel` = 画布检查器 / 工具弹层那一档（与 `<Input variant="panel">` 同一套：30px、11px 字、
   * 8px 圆角、占满列宽）。以前这身外观是 `.dash .field-input` / `.field-select` 从岛里盖上来的，
   * 盖住了这里的 hover / pressed，只好在岛里再补一层（`docs/ENGINEERING.md` §4.4）。
   */
  /**
   * 触发器那档（`default` / `panel`）之外，`menu` 还让**浮层**按"菜单基准档"画：
   * 14px 行、`--sp-2/--sp-3` 内边距、行贴行、**纯文字不画行首图标**、
   * 选中只靠行尾一枚勾（底与字色留主色）、**宽度取触发器的宽度**（左右缘都齐）。
   * 画布「对齐参考」那枚用它 —— 要跟左侧栏那份单选菜单长得一模一样（用户 2026-11-10）。
   * 触发器那边要把尺寸定好（高 / 最小宽 / 左右内边距）；这一档只有两个短标签，
   * 触发器的宽度就是浮层的宽度。
   */
  variant?: 'default' | 'panel' | 'panel-lg' | 'menu'
  searchable?: boolean
  disabled?: boolean
  title?: string
  className?: string
  /** 展开时通知调用方（异步拉选项的场景：先给一两条"加载中…"，打开后再补全）。 */
  onOpen?: () => void
  /**
   * 行尾画一枚勾（当前值那一行）。
   *
   * 单选下拉默认**不画**：值已经写在触发器上、行里也用 `--selected` 的文字强调标过，
   * 再画一枚勾是把同一件事说第三遍（2026-10-22 的决定，见文件头）。
   * 但有些场景用户要"对号入座"——画布「组件」面板里那枚「所选组件 / 整个画布」就是
   * （用户 2026-11-10："选中的样式（包括那个对号入座）"：它要跟左侧栏那份菜单长得一样，
   * 而侧栏菜单的当前项带勾）。所以做成**按需打开**，不改默认。
   */
  showCheck?: boolean
  /**
   * **图标触发器**：给了它就只画这一枚图标（方形 24，`--r-sm`），不画当前值与 caret ——
   * 值改由 `title` / `aria-label` 表达。浮层、键盘、选中那一套**一点不动**。
   * 用在"没有自己的行、要挤进别的行里"的地方（画布「尺寸预设」那枚，2026-11-10）。
   */
  triggerIcon?: React.ReactNode
  /**
   * 触发器**行首**那枚图标（值前面）。给"这个下拉代表什么"有语义的地方用：
   * 图表的「数据源」前面是一枚库标（用户 2026-11-19 的字段面板 demo）。
   * 与 `triggerIcon` 互斥：那个是把整个触发器变成一枚图标按钮，这个是值前面的装饰位。
   */
  leadingIcon?: React.ReactNode
  /**
   * 浮层贴哪一缘：`start`（默认）= 与触发器左缘齐、往右展开；`end` = 与右缘齐、**往左展开**。
   *
   * 触发器靠面板/窗口右缘时要用 `end`，否则浮层会往右溢出、盖到隔壁的栏上去
   * （用户 2026-11-11：画布「尺寸预设」那枚就是这样，"点击位置往左展开吧"）。
   */
  popoverAlign?: 'start' | 'end'
  /**
   * 浮层的**碰撞边界**：`dialog`（默认）= 锚点所在的那个弹窗/面板；`viewport` = 整个窗口。
   *
   * 浮层比它所在的面板还宽时必须用 `viewport`：夹在面板里会被 `align: shift` 顶回去 ——
   * 画布「尺寸预设」那枚（面板 200 宽、浮层也是 200 宽）就卡在这儿：想往左展开，结果只挪了 28px
   * 又被弹回面板里（2026-11-11 实测 772 vs 期望 740）。取色盘当初同一个原因。
   */
  popoverBoundary?: 'dialog' | 'viewport'
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  /**
   * 浮层的**宽度下限**：装得下最长的那条选项。
   *
   * 打开时按触发器自己的字体量一遍（见 `textWidth`）。只给 `minWidth: 触发器宽度` 是不够的：
   * 选项文字是 `flex:1 + min-width:0 + 省略号`，浮层就不会为了内容变宽，长选项被自己的省略号
   * 截掉（用户截图：操作符下拉里「大于或等于」显示成「大于…」）。量不出来就退回 0（老行为）。
   */
  const [contentWidth, setContentWidth] = useState(0)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listId = useId()

  const selected = options.find((o) => o.value === value) ?? null
  const filtered = useMemo(() => {
    if (!searchable || query.trim() === '') return options
    const q = query.trim().toLowerCase()
    return options.filter((o) => o.label.toLowerCase().includes(q))
  }, [options, query, searchable])

  const close = useCallback(() => setOpen(false), [])

  /** 打开时按当前值定位高亮项。 */
  const openPopover = useCallback(() => {
    if (disabled) return
    onOpen?.()
    setQuery('')
    const idx = options.findIndex((o) => o.value === value)
    // 菜单档打开时**不高亮任何一行**：侧栏那份菜单静止时只有行尾一枚勾，
    // 当前项不能一打开就顶着蓝底（用户 2026-11-10 截图里的样子）。
    // 键盘照样能用：第一下 ↑↓ 会从 -1 落到首 / 末行。
    setActiveIndex(variant === 'menu' ? -1 : idx < 0 ? 0 : idx)
    // 至少和触发器一样宽（对齐好看），但**宽度由内容决定**：见 `.sel__pop { width: max-content }`
    // 菜单档还要给行尾那枚勾留一格（14 + 8 间距），否则量出来的宽度会让「所选组件」被省略号截掉。
    const triggerWidth = buttonRef.current?.getBoundingClientRect().width ?? 0
    setContentWidth(
      triggerIcon
        ? // 图标触发器只有 24 宽，按它算浮层会窄成一条 —— 退回按内容量（与菜单基准档同一起宽）
          Math.max(200, measureContent(options, buttonRef.current) + (showCheck ? 22 : 0))
        : variant === 'menu'
          ? // 菜单档**就是触发器那个宽度**：两枚短标签按内容算出来的宽度和上面那枚 chip 对不上，
            // 一宽一窄看着就是"没对齐"（用户 2026-11-10）。触发器那边用 CSS 钉了 min-width，
            // 保证装得下「文本 + 行尾勾」，所以这里不量内容，直接用它的宽度。
            triggerWidth
          : Math.max(
              triggerWidth,
              measureContent(options, buttonRef.current) + (showCheck ? 22 : 0),
            ),
    )
    setOpen(true)
  }, [disabled, options, value, onOpen, showCheck, variant, triggerIcon])

  const commit = useCallback(
    (idx: number) => {
      const opt = filtered[idx]
      if (!opt || opt.disabled) return
      onChange(opt.value)
      close()
      buttonRef.current?.focus()
    },
    [close, filtered, onChange],
  )

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
      e.preventDefault()
      if (!open) {
        openPopover()
        return
      }
    }
    if (!open) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((i) => Math.min(i + 1, filtered.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Home') {
      e.preventDefault()
      setActiveIndex(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      setActiveIndex(Math.max(filtered.length - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      commit(activeIndex)
    }
  }

  // 内容再长也不出界（放不下就自己省略号）、放不下就在内部滚：上限都由 `AnchoredLayer` 给
  const popover = (
    <AnchoredLayer
      anchorRef={buttonRef}
      open={open}
      onClose={close}
      className={`sel__pop${variant === 'menu' ? ' sel__pop--menu' : ''}`}
      align={popoverAlign}
      boundary={popoverBoundary}
      /* 菜单档的宽度**取触发器的宽度**（不是内容宽，也不是写死的 200）：两行短标签配 200
         会在行尾的勾后面留一大片空白，按内容算又会和上面那枚 chip 一宽一窄（用户 2026-11-10：
         "为什么这右边有这么多留空" + "把这个下拉框跟上面的框宽度对齐"）。
         `min` 与 `max` 同时给 → 宽度就是那个数，左右缘都跟触发器齐。 */
      minWidth={contentWidth}
      maxWidth={variant === 'menu' && contentWidth > 0 ? contentWidth : undefined}
      // 打开后聚焦搜索框（键盘用户可以直接打字过滤）；不可搜索时焦点留在触发器上
      initialFocus={searchable ? searchRef : false}
    >
      {searchable && (
        <input
          ref={searchRef}
          className="sel__search"
          value={query}
          placeholder="搜索…"
          aria-label={`搜索 ${ariaLabel}`}
          onChange={(e) => {
            setQuery(e.target.value)
            setActiveIndex(0)
          }}
          onKeyDown={onKeyDown}
        />
      )}
      <MenuRows
        id={listId}
        role="listbox"
        className={variant === 'menu' ? 'sel__list--menu-dense' : undefined}
        ariaLabel={ariaLabel}
        options={filtered}
        value={value}
        activeIndex={activeIndex}
        onHighlight={setActiveIndex}
        onPick={(_option, index) => commit(index)}
        showCheck={showCheck}
      />
    </AnchoredLayer>
  )

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`sel sel--${size}${
          variant === 'panel' ? ' sel--panel' : variant === 'panel-lg' ? ' sel--panel-lg' : ''
        }${triggerIcon ? ' sel--icon' : ''}${
          /* 展开时给落点一个 `active`：颜色由落点那套图标按钮规则给（画布是 `.icon-button.active`），
             原语只负责"报告状态"。**必须靠这个类**——`hover` 那条在 products 层，光靠原语层的
             `[aria-expanded]` 压不住它，于是"展开着却还是一副 hover 灰"（用户 2026-11-11）。 */
          open ? ' active' : ''
        }${className ? ` ${className}` : ''}`}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={disabled}
        title={title ?? selected?.label}
        onClick={() => (open ? close() : openPopover())}
        onKeyDown={onKeyDown}
      >
        {triggerIcon ? (
          triggerIcon
        ) : (
          <>
            {leadingIcon && (
              <span className="sel__leading" aria-hidden="true">
                {leadingIcon}
              </span>
            )}
            <span className={`sel__value${selected ? '' : ' sel__value--empty'}`}>
              {selected?.label ?? placeholder}
            </span>
            {selected?.hint && <span className="sel__hint">{selected.hint}</span>}
            <ChevronDown size={12} className="sel__caret" aria-hidden="true" />
          </>
        )}
      </button>

      {popover}
    </>
  )
}
