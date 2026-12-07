import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import styles from './Button.module.css'

/**
 * 按钮（2026-10-22，结构审计 G7 的第一个原语）。
 *
 * 为什么要有它：全仓原来有 144 处手写 `<button className="btn …">`，14 个变体里
 * 7 个已无消费者 —— 同一个"按钮"有十几种写法，新代码只能靠抄旧代码学。
 *
 * **它只负责"生成类名"**，不接管样式（样式在同目录 `Button.module.css`）、不改浏览器默认行为：
 * - 渲染出来的类与手写时**逐字相同**（`btn btn--primary`），所以视觉零变化；
 * - 不默认 `type="button"`（有些按钮在表单里就是 submit，替它决定是行为变化）；
 * - 其余属性（onClick / disabled / aria-* / title / ref）原样透传。
 *
 * 用法：
 *   <Button variant="primary" onClick={save}>保存</Button>
 *   <Button variant="tool" iconOnly title="撤销"><Undo size={14} /></Button>
 *   <Button variant="secondary" size="sm" className="dataset-card__action">…</Button>
 */
export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost' | 'tool'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  /** 紧凑档（`--control-h-sm`）。默认是常规档。 */
  size?: 'sm' | 'md'
  /** 工具条上只出图标的那种（自动补 `btn--icon`）。 */
  iconOnly?: boolean
  /** 只出语义，不加 `.btn` 基类；给画布 `.button` 这种自带密度档的场景。 */
  unstyled?: boolean
  children?: ReactNode
}

/**
 * 档位 → 模块类名。写死映射而不是拼 `btn--${variant}`：拼出来的 key 不是模块导出，
 * 拿到的永远是 `undefined`，按钮会静默掉样式（CSS Modules 只导出文件里真实存在的类）。
 */
const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: styles.btnPrimary,
  secondary: styles.btnSecondary,
  /** 与 `Select` 默认档同一身：设置里和下拉并排的次要动作 */
  outline: styles.btnOutline,
  danger: styles.btnDanger,
  ghost: styles.btnGhost,
  tool: styles.btnTool,
}

/** 类名拼装（模块私有：组件文件只导出组件，Fast Refresh 才不退化）。 */
function buttonClassName({
  variant,
  size,
  iconOnly,
  unstyled,
  className,
}: Pick<ButtonProps, 'variant' | 'size' | 'iconOnly' | 'unstyled' | 'className'>): string {
  if (unstyled) return className ?? ''
  return [
    styles.btn,
    variant ? VARIANT_CLASS[variant] : '',
    size === 'sm' ? styles.btnSm : '',
    iconOnly ? styles.btnIcon : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ')
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant, size, iconOnly, unstyled, className, children, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      className={buttonClassName({ variant, size, iconOnly, unstyled, className })}
      {...rest}
    >
      {children}
    </button>
  )
})
