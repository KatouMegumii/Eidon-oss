import type { ReactNode } from 'react'

/**
 * 页签 / 分段控件（2026-10-22，结构审计判据 4）。
 *
 * 为什么要有它：同一件事原来有三处各写一遍 ——
 * ① 取色盘的「纯色 / 线性渐变 / 径向渐变」（`.mode-tabs`，`role="tablist"` + `aria-selected`）；
 * ② 画布右栏的「数据 / 样式 / 交互」（`.inspector-tabs`，却用 `aria-pressed`）；
 * ③ 右栏那个局部 `Segment` 组件（`.segment`，`role="group"` + `aria-pressed`）。
 * 三处的按钮都是"一行、互斥、选中的那个带 `.active`"，只是外观由各自的父类给。
 *
 * 所以原语**只管结构、类名与状态语义**：视觉留给调用方的 `className`（`.mode-tabs` / `.segment` …），
 * 与 `Button` 同一套思路（拼类名，不接管样式）。
 *
 * 两种语义，别混：
 * - `kind="tabs"`（默认）：切换的是**视图**，`role="tablist"` / `role="tab"` + `aria-selected`；
 * - `kind="segmented"`：几个**并列取值**里选一个（渲染模式、对齐参考），`role="group"` + `aria-pressed`。
 *
 * 可关闭的**文档页签**（SQL 工作台的 `.sqlw-tabs`）不在这里：那是"标签条 + 关闭键 + 中键关闭"，
 * 与"切视图"不是一回事。
 */
export interface TabItem<T extends string | number = string> {
  id: T
  label: string
  icon?: ReactNode
}

export interface TabsProps<T extends string | number = string> {
  items: readonly TabItem<T>[]
  value: T
  onChange: (id: T) => void
  /** 父类，视觉全由它给（`.mode-tabs` / `.inspector-tabs` / `.segment`）。 */
  className: string
  /** 这一组页签的名字（`aria-label`）。 */
  ariaLabel?: string
  kind?: 'tabs' | 'segmented'
  /** 每个按钮都带的类（`cwork__mode` / `usage-seg__btn`）；默认不加。 */
  itemClassName?: string
  /** 选中时追加的类；默认 `active`（`.mode-tabs` / `.segment` 那套）。 */
  activeClassName?: string
}

export function Tabs<T extends string | number = string>({
  items,
  value,
  onChange,
  className,
  ariaLabel,
  kind = 'tabs',
  itemClassName,
  activeClassName = 'active',
}: TabsProps<T>) {
  const tabs = kind === 'tabs'
  return (
    <div
      className={className}
      role={tabs ? 'tablist' : 'group'}
      aria-label={ariaLabel}
      data-kind={kind === 'segmented' ? 'segmented' : undefined}
    >
      {items.map((item) => {
        const active = item.id === value
        return (
          <button
            key={String(item.id)}
            type="button"
            role={tabs ? 'tab' : undefined}
            aria-selected={tabs ? active : undefined}
            aria-pressed={tabs ? undefined : active}
            className={[itemClassName, active ? activeClassName : ''].filter(Boolean).join(' ')}
            onClick={() => onChange(item.id)}
          >
            {item.icon}
            {item.label}
          </button>
        )
      })}
    </div>
  )
}
