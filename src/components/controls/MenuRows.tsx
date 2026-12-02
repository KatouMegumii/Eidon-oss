import { Fragment, type ReactNode } from 'react'
import { Check } from 'lucide-react'

/**
 * 菜单的一行（**全仓唯一一份**）。
 *
 * 收口背景（2026-10-22）：原来有**三套菜单行**——`Select` 的 `.sel__opt`（28 高 / 8 圆角）、
 * AI 输入卡那两个 picker 的 `.agent__picker-option`（34 高 / 12 圆角 / padding 5·7）、
 * 以及 `.dash` 工作台的设计稿菜单（整份豁免）。同一件事三种长相，于是"这处贴、那处圆"
 * 反复出现。现在行只有这一份：**28 高、8 圆角、行间 2px**，两套菜单共用 `.sel__*` 那组类名。
 *
 * 保留的差异只有两处，都是**语义**差异，不是各写一套：
 * 1. 单选下拉是 `role=listbox` + `aria-selected`，picker 是 `role=menu` + `aria-checked`
 *    （`itemRole`）；picker 会在当前行尾画一枚勾（`showCheck`）。
 * 2. picker 的行文字是主文字色、单选下拉是次级灰（`.sel__list--menu` 一条修饰规则）。
 */
export interface MenuOption {
  value: string
  label: string
  /** 行尾的次要说明（如类型、快捷键）。 */
  hint?: string
  /** 行首图标。 */
  icon?: ReactNode
  /** 原生 title（名字被缩写时用，hover 看全称）。 */
  title?: string
  disabled?: boolean
  /** 这一条**上面**画一条分隔线（不参与高亮与上下键）。 */
  dividerBefore?: boolean
}

export interface MenuRowsProps {
  /** 已经过滤好的选项（过滤由调用方负责：各自有搜索框与排序口径）。 */
  options: readonly MenuOption[]
  /** 当前值：行上据此画"选中"底色与勾。 */
  value?: string
  /** 键盘高亮那一行（-1 = 没有）。 */
  activeIndex?: number
  /** 鼠标移到某一行：调用方据此更新高亮。 */
  onHighlight?: (index: number) => void
  onPick: (option: MenuOption, index: number) => void
  /** 列表容器的 id（`aria-controls` / `aria-activedescendant` 要用）。 */
  id?: string
  ariaLabel?: string
  role?: 'listbox' | 'menu'
  /**
   * `option`（单选下拉）/ `menuitemradio`（picker）/ `menuitem`（纯动作行，比如「跳到第 N 轮」——
   * 没有"当前值"这回事，既不该画勾也不该报 `aria-selected`）。
   */
  itemRole?: 'option' | 'menuitemradio' | 'menuitem'
  /** 行尾画勾：picker 用（单选下拉不画，当前值已经写在控件上）。 */
  showCheck?: boolean
  /** 行的 tabIndex（picker 有搜索框时用 -1，焦点留在搜索框里）。 */
  tabIndex?: number
  /** 空态文案（默认"没有匹配项"）。 */
  empty?: ReactNode
  /** 列表容器附加类名（`sel__list--menu` 这类）。 */
  className?: string
  /** 单行的附加类名（不加 = 默认样式）。 */
  rowClassName?: (option: MenuOption, index: number) => string | undefined
  /**
   * 「现在在这一行」（不是"选中的值"，而是"你正停在那儿"）：行上给 `aria-current="true"`。
   * 窄栏那枚「会话导航」用它标出读到第几轮（用户 2026-11-11）。
   */
  currentIndex?: number
}

export function MenuRows({
  options,
  value,
  activeIndex = -1,
  onHighlight,
  onPick,
  id,
  ariaLabel,
  role,
  itemRole = 'option',
  showCheck = false,
  tabIndex,
  empty,
  className,
  rowClassName,
  currentIndex = -1,
}: MenuRowsProps) {
  return (
    <div
      id={id}
      className={`sel__list${className ? ` ${className}` : ''}`}
      role={role}
      aria-label={role ? ariaLabel : undefined}
    >
      {options.length === 0 && (empty ?? <div className="sel__empty">没有匹配项</div>)}
      {options.map((o, index) => {
        const selected = value != null && o.value === value
        const cls = [
          'sel__opt',
          index === activeIndex ? 'sel__opt--active' : '',
          selected ? 'sel__opt--selected' : '',
          rowClassName?.(o, index) ?? '',
        ]
          .filter(Boolean)
          .join(' ')
        const selectedAttr =
          itemRole === 'option'
            ? { 'aria-selected': selected }
            : itemRole === 'menuitemradio'
              ? { 'aria-checked': selected }
              : {}
        return (
          <Fragment key={o.value}>
            {/* 分隔线不是选项（不参与上下键与高亮），所以它单独一个元素 */}
            {o.dividerBefore && index > 0 && (
              <div className="sel__sep" role="presentation" aria-hidden="true" />
            )}
            <button
              type="button"
              id={id ? `${id}-opt-${index}` : undefined}
              role={itemRole}
              {...selectedAttr}
              disabled={o.disabled}
              /* `data-row`：picker 的键盘逻辑（↑↓ 移焦点、Tab 选中当前行）靠它认"行" */
              data-row
              tabIndex={tabIndex}
              title={o.title}
              data-highlighted={index === activeIndex ? '' : undefined}
              aria-current={index === currentIndex ? 'true' : undefined}
              className={cls}
              onPointerEnter={() => onHighlight?.(index)}
              onMouseMove={() => onHighlight?.(index)}
              onClick={() => onPick(o, index)}
            >
              {o.icon && (
                <span className="sel__opt-icon" aria-hidden="true">
                  {o.icon}
                </span>
              )}
              <span className="sel__label">{o.label}</span>
              {o.hint && <span className="sel__hint">{o.hint}</span>}
              {showCheck && selected && (
                <Check size={14} className="sel__opt-check" aria-hidden="true" />
              )}
            </button>
          </Fragment>
        )
      })}
    </div>
  )
}
