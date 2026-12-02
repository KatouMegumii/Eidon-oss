import { forwardRef, type InputHTMLAttributes } from 'react'
import styles from './Input.module.css'

/**
 * `Input` — 文本框原语（2026-10-22，判据 4 的 `Input` 一档）。
 *
 * ## 它解决什么
 *
 * 输入框的**外观**本来就只有一份（`tokens.css` 的 `input, select, textarea {}`），
 * 所以这个组件**不碰视觉**，它只管两件散在各处的事：
 *
 * 1. **类名的出处**。仓里其实有两套：`.field-input`（基础档，岛外等于空类）与
 *    `.modal-form__input`（弹窗里那一档：更高、带内边距、`width:100%`）。
 *    以前这两套由 17 个调用点各自写字符串决定用哪套 —— 改口径要去 17 个地方。
 *    这里把"用哪一套"收成 `variant`：
 *    - 默认 → `field-input`（工作台 / 一般输入）
 *    - `variant="form"` → `modal-form__input`（弹窗表单）
 * 2. **会不会被 `NumberField` 复用**。以前 `NumberField` 的 `bare` 档自己写
 *    `<input className="field-input">`，与其它输入框**没有共同祖先**；现在它建在这个原语上。
 *
 * ## 它不做什么（故意的）
 *
 * - **不包标签、不包错误文字**：`.field-row-label` 那种"标签 + 控件同一行"的结构由
 *   `FieldRow` 负责，两者组合而不是嵌套（`<FieldRow label="宽"><Input /></FieldRow>`）。
 * - **不接管校验**：仓里目前没有字段级校验（唯一的 `validationError` 是格式编辑器的）。
 *   `invalid` 只是把口子留好：传了就落 `aria-invalid`，将来真有字段级校验时不用再改 API。
 *
 * ## DOM 输出必须逐字不变
 *
 * 迁移这 17 处时**渲染出来的 class 与原来一模一样**（`className="field-input"` /
 * `className="modal-form__input"`），所以是零视觉变化的重构。
 *
 * ## 面板档（2026-11-03）
 *
 * `variant="panel"` = 画布检查器 / 工具弹层那一档（样式在同目录 `Input.module.css`）。
 * 以前它是 `.dash .field-input` 从岛里按类名盖上来的，岛内凡是 `field-input` 都被盖；
 * 现在由调用方显式选档，输出 `field-input field-input--panel`（基础类留着，岛里的布局规则照旧命中）。
 */
export type InputVariant = 'default' | 'form' | 'panel'

const VARIANT_CLASS: Record<InputVariant, string> = {
  default: 'field-input',
  form: 'modal-form__input',
  panel: `field-input ${styles.fieldInputPanel}`,
}

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'className'> {
  /** 用哪一套外观类：默认 `field-input`，`form` = 弹窗表单那档，`panel` = 画布面板那档 */
  variant?: InputVariant
  /** 追加类名（与 `variant` 的类合并，顺序稳定） */
  className?: string
  /** 标红/读屏用：落 `aria-invalid` */
  invalid?: boolean
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { variant = 'default', className, invalid, ...rest },
  ref,
) {
  const cls = [VARIANT_CLASS[variant], className].filter(Boolean).join(' ')
  return <input ref={ref} className={cls} aria-invalid={invalid || undefined} {...rest} />
})
