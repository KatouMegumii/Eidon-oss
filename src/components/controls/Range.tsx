import { forwardRef, type InputHTMLAttributes } from 'react'

/**
 * 范围滑块（2026-10-23，3.7 画布控件收口）。
 *
 * 只做一件事：固定 `type="range"`，其余属性原样透传。
 * **不接管样式**：画布那枚 `.zoom-slider` 要打掉浏览器默认外观（`tokens.css` 给所有 input
 * 上了边框/底色，range 必须自己归零），这是使用方的密度/材质，不是 Range 的职责。
 */
export type RangeProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>

export const Range = forwardRef<HTMLInputElement, RangeProps>(function Range(
  { className, ...rest },
  ref,
) {
  return <input ref={ref} type="range" className={className} {...rest} />
})
