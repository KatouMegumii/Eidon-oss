/**
 * 一个安静的「单选 + 菜单」（输入卡上那些"这一轮怎么跑"的设置用它）。
 *
 * 为什么不用原生 `<select>`：浏览器默认长相既不跟随本仓 token，也不跟旁边的
 * 模型选择器一致（用户 2026-10-19 点名过）。这里给的是同一套菜单外观。
 *
 * 选项**超过 4 项**时，菜单顶部给搜索框 —— 与模型选择器同一套出现逻辑、同一个匹配
 * 函数、同一份样式（用户 2026-10-21："仿照模型，再给项目那里也加一个搜索框吧，
 * 出现的逻辑、样式都可以拉齐"）。项目多的部署会走到这里；自主档位只有三档，用不到。
 */
import { useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { MENU_SEARCH_THRESHOLD, matchNameRank } from '../../lib/menuSearch'
import { MenuRows } from '../../components/controls/MenuRows'
import { Menu } from '../../components/controls/Menu'

interface ChoiceOption<T extends string> {
  value: T
  label: string
  hint?: string
  icon?: ReactNode
}

export interface ChoiceMenuProps<T extends string> {
  /** 无障碍名，同时作为触发器的语义标签。 */
  label: string
  value: T
  options: ReadonlyArray<ChoiceOption<T>>
  onChange: (value: T) => void
  disabled?: boolean
  /**
   * 触发器最前面的小图标（项目那枚文件夹）。
   *
   * 必须放进 `<button>` 里：hover / 展开时的底色由触发器自己画，图标留在外面就只能
   * 罩住文字（用户 2026-10-19："一起选中前面那个图标"）。
   */
  icon?: ReactNode
  /**
   * 菜单往哪边展开。默认向上（输入卡贴底，自主档位再往下就出窗口了）；
   * 项目那枚在卡片上沿，向上会盖住 hero 标题，所以它要 `down`（用户 2026-10-19）。
   */
  direction?: 'up' | 'down'
  /** 追加到菜单面板上的类名（短菜单用 compact：宽度跟内容走）。 */
  menuClassName?: string
  /**
   * 当前值没有对应选项时，触发器显示什么。
   *
   * 项目那枚用得上：去掉「无项目」之后，`value` 为空表示"还没选"，不能显示成空字符串。
   */
  placeholder?: string
  /**
   * 窄对话（三栏里那条竖栏）里**只留图标**：标签与箭头都让位（用户 2026-11-06：
   * 「模式（缩小到一个 icon）」）。触发器本身还是同一枚 `.agent__picker-trigger`，
   * hover / 展开态一行代码都不用改；无障碍名仍是 `label`。
   */
  compact?: boolean
  /**
   * 菜单底部的**固定项**（分隔线之后，不随列表滚动）—— 项目的「新建项目…」。
   *
   * 照 DSH：列表自己在 `overflow-y: auto` 里滚，底部那一项留在滚动区外面，
   * 项目再多也永远点得到。收到 `close` 用来关掉菜单（点完要收起来）。
   */
  footer?: (close: () => void) => ReactNode
}

export function ChoiceMenu<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  icon,
  direction = 'up',
  menuClassName,
  placeholder,
  footer,
  compact = false,
}: ChoiceMenuProps<T>) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  /** 搜索时的**高亮**下标（焦点留在搜索框里，跟模型选择器一致）。 */
  const [active, setActive] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const uid = useId()

  const showSearch = options.length > MENU_SEARCH_THRESHOLD
  const filtered = useMemo(() => {
    if (!showSearch) return options
    return options
      .map((option) => ({ option, rank: matchNameRank(option.label, query) }))
      .filter((row): row is { option: ChoiceOption<T>; rank: number } => row.rank !== null)
      .sort((a, b) => a.rank - b.rank)
      .map((row) => row.option)
  }, [options, query, showSearch])

  const activeIndex = filtered.length === 0 ? -1 : Math.min(active, filtered.length - 1)

  const current = options.find((o) => o.value === value)
  // 箭头跟着**菜单方向**走：往下开的（项目）闭合时朝下；往上开的（自主档位）朝上。
  // 展开时 CSS 统一转 180°（见 `.agent__picker-trigger[aria-expanded='true'] ...`）。
  const Caret = direction === 'down' ? ChevronDown : ChevronUp

  const close = () => {
    setOpen(false)
    setQuery('')
  }

  const choose = (next: T) => {
    onChange(next)
    close()
  }

  /** 搜索时的键盘：↑/↓ 只挪高亮、Enter/Tab 选中、Shift+Tab 收起（照模型选择器）。 */
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!showSearch || e.nativeEvent.isComposing) return
    const atSearch = e.target === searchRef.current

    if (e.key === 'Tab') {
      if (e.shiftKey) {
        e.preventDefault()
        close()
        return
      }
      if (atSearch && filtered.length > 0) {
        e.preventDefault()
        choose(filtered[activeIndex].value)
      }
      return
    }

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (filtered.length === 0) return
      e.preventDefault()
      const delta = e.key === 'ArrowDown' ? 1 : -1
      setActive(
        (i) => (Math.min(i, filtered.length - 1) + delta + filtered.length) % filtered.length,
      )
      searchRef.current?.focus()
      return
    }

    if (e.key === 'Enter' && atSearch && filtered.length > 0) {
      e.preventDefault()
      choose(filtered[activeIndex].value)
    }
  }

  const optionId = (index: number) => `${uid}-options-opt-${index}`

  return (
    <div className="agent__picker" ref={rootRef}>
      <button
        type="button"
        className={`agent__picker-trigger${compact ? ' agent__picker-trigger--icon' : ''}`}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        data-tooltip={compact ? `${label}：${current?.label ?? placeholder ?? value}` : undefined}
        disabled={disabled}
        onClick={() => {
          const next = !open
          if (next) {
            setQuery('')
            setActive(
              Math.max(
                0,
                options.findIndex((o) => o.value === value),
              ),
            )
          }
          setOpen(next)
        }}
      >
        {icon && (
          <span className="agent__picker-leading" aria-hidden="true">
            {icon}
          </span>
        )}
        {!compact && (
          <>
            <span className="agent__picker-model">{current?.label ?? placeholder ?? value}</span>
            <Caret size={13} className="agent__picker-caret" aria-hidden="true" />
          </>
        )}
      </button>

      {/* 触发器在左边（项目 / 自主档位）：菜单从它的**左缘**往右展开（`align="start"`），
          跟模型选择器（在右半边、右缘对齐）共用一套面板。点外面 / Esc 关在 `Menu` 里。 */}
      <Menu
        anchor={rootRef}
        open={open}
        onClose={close}
        className={`agent__picker-menu${showSearch ? ' agent__picker-menu--searchable' : ''}${
          menuClassName ? ` ${menuClassName}` : ''
        }`}
        side={direction === 'down' ? 'below' : 'above'}
        sideOffset={8}
        // 有搜索框时，面板是 group、里面的列表才是 menu（照 DSH；输入框不该落在 menu 里）。
        role={showSearch ? 'group' : 'menu'}
        ariaLabel={label}
        onKeyDown={onKeyDown}
      >
        {showSearch && (
          <div className="agent__picker-search">
            <input
              ref={searchRef}
              // 打开就把焦点放进搜索框（跟模型列表下钻时一致）：进来就能打字。
              // 面板 portal 出去、晚一拍才挂上，所以在输入框挂上时聚焦，不在打开那一刻
              autoFocus
              type="text"
              role="searchbox"
              aria-label={`搜索${label}`}
              placeholder={`搜索${label}…`}
              aria-controls={`${uid}-options`}
              aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setActive(0)
              }}
            />
            {query !== '' && (
              <button
                type="button"
                className="agent__picker-search-clear"
                aria-label="清除搜索"
                onClick={() => {
                  setQuery('')
                  setActive(0)
                  searchRef.current?.focus()
                }}
              >
                ✕
              </button>
            )}
          </div>
        )}

        <MenuRows
          id={`${uid}-options`}
          role={showSearch ? 'menu' : undefined}
          ariaLabel={label}
          className="sel__list--menu"
          options={filtered}
          value={value}
          activeIndex={showSearch ? activeIndex : -1}
          itemRole="menuitemradio"
          showCheck
          tabIndex={showSearch ? -1 : 0}
          empty={`没有匹配的${label}。`}
          onHighlight={(index) => {
            if (showSearch && index !== activeIndex) setActive(index)
          }}
          onPick={(option) => choose(option.value as T)}
        />

        {/* 底部固定项在滚动区**外面**：项目再多也永远看得到（照 DSH 的
              `.menu > .groups{overflow-y:auto}` + 分隔线之后那一行）。 */}
        {footer && (
          <>
            <div className="agent__picker-divider" role="separator" />
            {footer(close)}
          </>
        )}
      </Menu>
    </div>
  )
}
