import type { HTMLAttributes, ReactNode } from 'react'

/**
 * 「标签 + 控件」同一行（2026-10-22，结构审计判据 4）。
 *
 * 这一行是 `.dash` 工作台右栏 / 工具栏 / 状态栏的那套排法（设计稿本来就是同行：
 * `网格样式 [select]` / `显示网格 [switch]`）：标签固定一列（68px），控件从**同一条竖线**
 * 开始占满剩下那列，于是分段控件与相邻行的输入框左右缘对齐。
 *
 * 为什么要原语：21 处手写 `<div className="field-row-label"><span>…</span>…</div>`，
 * 每处都自带 `<span>` 壳；写成 `.form-group` + `.form-label` 会变成"标签独占一行、
 * 控件块级撑满整行"（用户 2026-10-10："这个 switch 怎么预留了这么多宽度？"）。
 *
 * 它**只管结构**：类名默认 `field-row-label`（样式在 `dashboardBuilder.css` 里，
 * 整份限定在 `.dash` 之下），要额外的位置类就用 `className` 叠。
 */
export interface FieldRowProps extends HTMLAttributes<HTMLDivElement> {
  /** 左列标签（文字，或需要自带外观时给一个元素）。 */
  label: ReactNode
  /** 标签自身的类（`group-subtitle` 这类小节标题样式）。 */
  labelClassName?: string
  children: ReactNode
}

export function FieldRow({ label, labelClassName, className, children, ...rest }: FieldRowProps) {
  return (
    <div className={`field-row-label${className ? ` ${className}` : ''}`} {...rest}>
      <span className={labelClassName}>{label}</span>
      {children}
    </div>
  )
}
