import { useEffect, useRef, useState } from 'react'
import { Input, type InputVariant } from './Input'
import { lockDrag, unlockDrag } from '../../lib/splitterDrag'

/**
 * NumberField — 数字输入（设计稿 `.number-field` 的样子：框内左侧一枚小标签、右侧可选单位）。
 *
 * 为什么还要"草稿值"：用户清空输入框准备重打一个数时，受控值会立刻被夹回下限
 * （清空 → 24、再打 "9" 变 "249"），数字根本打不进去。这里编辑期间只动草稿，
 * **失焦 / 回车**才夹进 [min, max] 并交给上层。
 *
 * `live` = 边打边生效（位置这类要看到东西跟着动的字段），默认 false。
 *
 * `bare` = **只出输入框**：给"标签 + 控件同一行"那种行用（`.field-row-label`）——
 * 那时标签已经在行的左列了，框里再放一枚小标签就成了两遍（用户 2026-10-10：
 * "这个也能不能做成标题 + 输入框，跟其他设置的样式拉齐？"）。
 * 注意 bare 不能套 `.number-field` 壳：那壳给 input 留了 27px 的 `padding-left` 给标签。
 *
 * ── 拖动调值（Scrubbable Number Input）────────────────────────────────────────
 * 用户 2026-10-13："这个页面编辑的数字输入框，都给我做成 Scrubbable Number Input
 * （可拖动数值输入框）Photoshop 官方称这种拖动调值交互为 Scrubby Slider；Figma 文档则用
 * Scrub fields / values 来描述"。
 *
 * 口径照 Photoshop / Figma：
 * - **横向拖**框内（boxed 模式还包含那枚小标签）即调值，光标是 `ew-resize`；
 * - `Shift` = ×10 粗调、`Alt` = ×0.1 细调（两家都是这个约定）；
 * - **单击仍然是打字**：没拖过阈值就什么都不做，焦点与光标照常落进输入框；
 * - **已经在框里打字时不抢**（焦点在输入框内 = 那一下是在选文字），这样"选一段数字重打"
 *   与"拖着调值"不打架 —— 这条是这套交互唯一容易踩的地方；
 * - 拖动期间走仓库那份唯一的锁 `lockDrag('scrub')`（整窗禁选 + 锁光标），
 *   并且按下起手就 `preventDefault` —— 见 `docs/ENGINEERING.md` §4.2。
 *
 * `scrub` = 每拖 1px 变多少个单位（默认 1）。范围很小的字段（列数 2–24）传小一点更稳。
 */
export function NumberField({
  value,
  min,
  max,
  label = '',
  suffix,
  ariaLabel,
  live = false,
  disabled = false,
  bare = false,
  scrub = 1,
  allowEmpty = false,
  precision = 0,
  onValue,
  onEmpty,
  className,
  placeholder,
  variant = 'default',
  onKeyDown,
}: {
  value: number | null
  min?: number
  max?: number
  /** 框内那枚小标签（列 / 行 / 跨列…）；`bare` 时不渲染 */
  label?: string
  suffix?: string
  ariaLabel: string
  live?: boolean
  disabled?: boolean
  bare?: boolean
  /** 每拖 1px 变多少个单位（默认 1）；范围小的字段传小一点 */
  scrub?: number
  /** 允许清空：清空后失焦/回车会调 `onEmpty`，而不是夹回边界 */
  allowEmpty?: boolean
  /**
   * 小数位（默认 0 = 整数）。
   *
   * 轴上下限 / 参考线 / 阈值这类字段要能填 `12.5`，不能四舍五入成 13；
   * 填 2 表示最多保留 2 位小数（不会补零，显示仍是 `12.5`）。
   */
  precision?: number
  /** `commit=true` = 这一笔结束（失焦 / 回车 / 松手）；live 模式下每次输入都是 commit=false */
  onValue: (v: number, commit: boolean) => void
  onEmpty?: () => void
  className?: string
  placeholder?: string
  variant?: InputVariant
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void
}) {
  const roundTo = (n: number) => {
    const factor = 10 ** Math.max(0, Math.min(6, precision))
    return Math.round(n * factor) / factor
  }
  const show = (n: number | null) => (n === null ? '' : String(roundTo(n)))
  const [draft, setDraft] = useState(show(value))
  const focused = useRef(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  /** 拖动调值的进行态：按下先记起点，横向过阈值才算真的开始拖 */
  const drag = useRef<{ x: number; base: number; active: boolean; last: number } | null>(null)
  /**
   * 正在"按 Esc 回滚"。
   *
   * 必须用 ref：`setDraft` 是异步的，而 `blur()` 会**同步**触发 `onBlur` → `commit()`，
   * 那时读到的还是旧草稿 —— 于是 Esc 会把用户刚打进去的值提交上去（2026-10-22 被单测抓到：
   * 8 改成 20 后按 Esc，提交的却是 20，不是回到 8）。这里标记一下，让 blur 那一趟直接跳过。
   */
  const reverting = useRef(false)

  useEffect(() => {
    if (!focused.current) setDraft(show(value))
    // show 只依赖 precision；value 变化是唯一要同步的输入
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, precision])

  const clamp = (raw: string, fallback: number): number | null => {
    const n = Number(raw)
    if (raw.trim() === '' || !Number.isFinite(n)) return allowEmpty ? null : fallback
    let next = roundTo(n)
    if (min !== undefined) next = Math.max(min, next)
    if (max !== undefined) next = Math.min(max, next)
    return next
  }

  const commit = () => {
    if (reverting.current) {
      reverting.current = false
      return
    }
    const next = clamp(draft, value ?? min ?? 0)
    if (next === null) {
      setDraft('')
      onEmpty?.()
      return
    }
    setDraft(show(next))
    onValue(next, true)
  }

  /** 拖动调值那一套指针处理：boxed 模式挂在小标签 + 输入框上，bare 只挂在输入框上。 */
  const scrubHandlers = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (disabled || e.button !== 0) return
      // 焦点已经在输入框里 = 用户正在打字 / 选数字，这一下不抢（否则没法选一段重打）
      if (inputRef.current && document.activeElement === inputRef.current) return
      /**
       * **按下那一刻就拦掉默认行为**（用户 2026-10-14："拖动的时候会选中文字或其他组件……
       * 左右任何地方拖动都不应该有选中这个行为"）。
       *
       * 这一条是仓库自己写过的规范（`docs/ENGINEERING.md` §4.2：拖动不许把文字选蓝 ——
       * "起手那一处 `e.preventDefault()`（**按下那一刻**就要拦，不能等移动了才拦）"），
       * 我上一版为了"单击还能落焦点打字"把 preventDefault 推到了越过阈值之后 —— 那是错的：
       * 浏览器的原生选择在 **pointerdown / mousedown 那一刻就开始**了，后面再 preventDefault
       * 已经拦不住（所以拖一下就把面板与画布上的文字、组件一起选蓝）。
       *
       * 代价是"点一下自动聚焦"没了 → 由 `onPointerUp` 里手动 `focus()` 补回来，
       * 于是"单击仍然是打字"这条行为一点没丢。
       */
      e.preventDefault()
      lockDrag('scrub')
      const base = value ?? min ?? 0
      drag.current = { x: e.clientX, base, active: false, last: base }
      e.currentTarget.setPointerCapture?.(e.pointerId)
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const d = drag.current
      if (!d) return
      if (!d.active) {
        if (Math.abs(e.clientX - d.x) < 3) return
        d.active = true
        inputRef.current?.blur()
      }
      const per = scrub * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1)
      let next = roundTo(d.base + (e.clientX - d.x) * per)
      if (min !== undefined) next = Math.max(min, next)
      if (max !== undefined) next = Math.min(max, next)
      d.last = next
      focused.current = false
      setDraft(show(next))
      onValue(next, false)
    },
    onPointerUp: () => {
      const d = drag.current
      drag.current = null
      if (!d) return
      unlockDrag()
      if (!d.active) {
        // 没拖过阈值 = 用户就是想打字：把焦点手动补上（默认行为已经被按下那一刻拦掉了）
        inputRef.current?.focus()
        return
      }
      onValue(d.last, true)
    },
    onPointerCancel: () => {
      drag.current = null
      unlockDrag()
    },
  }

  const typing = {
    onFocus: () => {
      focused.current = true
    },
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      setDraft(e.target.value)
      if (live) {
        const next = clamp(e.target.value, value ?? min ?? 0)
        if (next === null) onEmpty?.()
        else onValue(next, false)
      }
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      onKeyDown?.(e)
      if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
      if (e.key === 'Escape') {
        reverting.current = true
        setDraft(show(value))
        ;(e.target as HTMLInputElement).blur()
      }
    },
    onBlur: () => {
      focused.current = false
      commit()
    },
  }

  if (bare) {
    return (
      <Input
        ref={inputRef}
        type="number"
        min={min}
        max={max}
        step={precision > 0 ? 'any' : 1}
        value={draft}
        className={className}
        placeholder={placeholder}
        variant={variant}
        aria-label={ariaLabel}
        disabled={disabled}
        {...typing}
        {...scrubHandlers}
      />
    )
  }

  return (
    <div className="number-field">
      {/* 小标签也是拖动手柄（Photoshop 的 scrubby label 就是这块） */}
      <label {...scrubHandlers}>{label}</label>
      <Input
        ref={inputRef}
        type="number"
        min={min}
        max={max}
        step={precision > 0 ? 'any' : 1}
        value={draft}
        className={className}
        placeholder={placeholder}
        variant={variant}
        aria-label={ariaLabel}
        disabled={disabled}
        {...typing}
        {...scrubHandlers}
      />
      {suffix && <span className="suffix">{suffix}</span>}
    </div>
  )
}
