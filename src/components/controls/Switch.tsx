import { forwardRef, type ButtonHTMLAttributes } from 'react'
import styles from './Switch.module.css'

/**
 * 开关（2026-10-22，结构审计判据 4：原语只有一份）。
 *
 * 为什么要有它：同一件事原来有三份实现、三种标记结构 ——
 * ① 设置页 `.ap-switch`（`<button>` + `--on` + 一个 thumb `<span>`）；
 * ② 数据预览 `.preview-switch`（`<label>` + 隐藏 `<input type=checkbox>` + `__track`）；
 * ③ 页面编辑器 `.dash .switch`（`<button>` + `.on`，滑块靠 `::after`）。
 * 三份都是 15–24px 高的胶囊，却各写一遍 off/on 底色、滑块位移与过渡。
 *
 * 现在只有一份：`role="switch"` + `aria-checked` 是**唯一**的状态来源，
 * 滑块一律 `::after` 画（不用再各带一个 `<span>`）。
 *
 * 两档尺寸对应两种密度，不是两套视觉：
 * - `md`（默认）40×24，滑块 20px —— 设置页 / 常规表单；
 * - `sm` 27×15，滑块 11px —— 菜单行、预览工具条这类紧密排布（`.dash` 工作台也用这档）。
 * 颜色一律走 `--toggle-off` / `--toggle-on`，`.dash` 只需在局部改这两个变量，
 * 尺寸与状态语义跟全站一致（"语义统一、密度自由"）。
 */
export interface SwitchProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'onChange' | 'type' | 'role'
> {
  checked: boolean
  /** 只在用户操作时触发（受控组件：不点就不改，调用方决定要不要翻）。 */
  onChange?: (next: boolean) => void
  size?: 'sm' | 'md'
  /** 可访问名。开关没有可见文字时**必须给**（`aria-label`）。 */
  label?: string
}

export const Switch = forwardRef<HTMLButtonElement, SwitchProps>(function Switch(
  { checked, onChange, size = 'md', label, className, disabled, onClick, ...rest },
  ref,
) {
  const classes = [styles.switch, size === 'sm' ? styles.switchSm : '', className ?? '']
    .filter(Boolean)
    .join(' ')

  return (
    <button
      ref={ref}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={classes}
      disabled={disabled}
      onClick={(e) => {
        onClick?.(e)
        if (!e.defaultPrevented) onChange?.(!checked)
      }}
      {...rest}
    />
  )
})
