import { forwardRef, type ButtonHTMLAttributes } from 'react'
import styles from './IconButton.module.css'

/**
 * 图标按钮（2026-10-22，结构审计判据 4）。
 *
 * 为什么要有它：全仓原来有 **20 处**手写 `<button className="iconbtn …">`（形状一模一样、
 * 每处都把 `aria-label` 和 `title` 抄一遍），外加数据洞察里一套 `.dw-iconbtn`
 * —— 那套的 hover 用的 token（`--bg-hover` / `--sidebar-item-fg`）其实就是
 * `--accent-soft` / `--accent-primary`，差别只有静止色与尺寸。
 *
 * 它只做三件事：拼类名、把 `label` 同时给到 `aria-label` 与 `title`、透传其余属性。
 * 样式在同目录的 `IconButton.module.css`（2026-11-03 §10 B 档归位；类名不变）。
 *
 * - `variant`：`neutral`（素按钮，hover 浅底+强调色）/ `danger`（✕、移除）/
 *   `primary`（某个面板唯一的"运行"）/ `quiet`（静止更淡，hover 同上 —— 数据洞察的行内小件）。
 * - `size`：`sm` 24px（默认，工具条与行内）/ `md` 32px（面板小件）。
 */
export type IconButtonVariant = 'neutral' | 'danger' | 'primary' | 'quiet'

/** 变体 → 模块类名。写死映射而不是拼字符串：拼出来的 key 一旦改名是 `undefined`，静默掉样式。 */
const VARIANT_CLASS: Record<IconButtonVariant, string> = {
  neutral: '',
  danger: styles.iconbtnDanger,
  primary: styles.iconbtnPrimary,
  quiet: styles.iconbtnQuiet,
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** 可访问名，同时作为 `title`（除非显式传 title）。图标按钮没有可见文字，这个必填。 */
  label: string
  variant?: IconButtonVariant
  size?: 'sm' | 'md'
  /** 只出语义（aria/title/type），不加 `.iconbtn` 基类；给画布那种 `.icon-button` 密度档用。 */
  unstyled?: boolean
  /** 不写原生 `title`（已有 `data-tooltip` 时避免两套提示叠在一起）。 */
  hideTitle?: boolean
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  {
    label,
    variant = 'neutral',
    size = 'sm',
    unstyled = false,
    hideTitle = false,
    className,
    title,
    type = 'button',
    ...rest
  },
  ref,
) {
  const classes = unstyled
    ? (className ?? '')
    : [
        styles.iconbtn,
        VARIANT_CLASS[variant],
        size === 'md' ? styles.iconbtnMd : '',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')

  return (
    <button
      ref={ref}
      type={type}
      className={classes}
      aria-label={label}
      title={hideTitle ? undefined : (title ?? label)}
      {...rest}
    />
  )
})
