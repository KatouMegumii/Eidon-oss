import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react'
import styles from './Badge.module.css'

/**
 * 徽章（2026-10-22，结构审计判据 4）。
 *
 * 为什么要有它：`.badge` 与它的五个色档定义在 `layout.css` 里，而业务代码是**手拼**的
 * （`badge badge--green`、`badge badge--gray`…）。另外还有五个"私名 chip"
 * （`fcard__badge` / `ap-preview__badge` / `task-center__badge` / `dw-blk-badge` / `cjoin__card-badge`），
 * 其中三个其实就是"同一枚胶囊换个尺寸/圆角"，各自又写了一遍高度、内边距、字号。
 *
 * 现在：**形状与尺寸由原语给，颜色只由 `tone` 给**；业务侧只允许用 `className` 补位置（`flex` / `margin`）。
 * - `tone`：`gray`（带描边的中性）/ `quiet`（无描边的中性底）/ `blue` / `green` / `amber` / `red`
 *   （语义色，跟状态色同一套）+ `solid`（实底计数气泡）；
 * - `size`：`xs` 16 / `sm` 18 / `md` 20（默认）/ `lg` 22；
 * - `shape`：`pill`（默认）/ `rect`（8px 圆角，用于"字段设置"这类方一点的 chip）。
 */
export type BadgeTone = 'gray' | 'quiet' | 'blue' | 'green' | 'amber' | 'red' | 'solid'
export type BadgeSize = 'xs' | 'sm' | 'md' | 'lg'
export type BadgeShape = 'pill' | 'rect'

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone
  size?: BadgeSize
  shape?: BadgeShape
  children?: ReactNode
}

/** `tone` → 模块里的类（2026-11-03 起样式与组件同目录、类名哈希，见 Badge.module.css 头注） */
const TONE_CLASS: Record<BadgeTone, string> = {
  gray: styles.badgeGray,
  quiet: styles.badgeQuiet,
  blue: styles.badgeBlue,
  green: styles.badgeGreen,
  amber: styles.badgeAmber,
  red: styles.badgeRed,
  solid: styles.badgeSolid,
}

/** `md` 是基准档，没有修饰类 */
const SIZE_CLASS: Record<BadgeSize, string | undefined> = {
  xs: styles.badgeXs,
  sm: styles.badgeSm,
  md: undefined,
  lg: styles.badgeLg,
}

/** 类名拼装（模块私有：组件文件只导出组件，Fast Refresh 才不退化）。 */
function badgeClassName({
  tone,
  size = 'md',
  shape = 'pill',
  className,
}: Pick<BadgeProps, 'tone' | 'size' | 'shape' | 'className'>): string {
  return [
    styles.badge,
    tone ? TONE_CLASS[tone] : '',
    SIZE_CLASS[size] ?? '',
    shape === 'rect' ? styles.badgeRect : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ')
}

export function Badge({ tone, size, shape, className, children, ...rest }: BadgeProps) {
  return (
    <span className={badgeClassName({ tone, size, shape, className })} {...rest}>
      {children}
    </span>
  )
}

export interface BadgeButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  tone?: BadgeTone
  size?: BadgeSize
  shape?: BadgeShape
  children?: ReactNode
}

/**
 * 能点的徽章（`<button type="button">`，形状与色档跟 `Badge` 同一份类名）。
 * "能点"的样子（去边框、cursor、hover 色）由调用方的 `className` 补 —— 原语不替业务决定 hover 成什么色。
 * 2026-11-03 之前唯一的用法（JoinCards 的"设为主表"）是手拼 `badge badge--gray`；类名哈希以后拼不出来。
 */
export function BadgeButton({ tone, size, shape, className, children, ...rest }: BadgeButtonProps) {
  return (
    <button type="button" className={badgeClassName({ tone, size, shape, className })} {...rest}>
      {children}
    </button>
  )
}
