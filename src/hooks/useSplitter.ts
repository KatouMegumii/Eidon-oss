import { useCallback, useRef } from 'react'
import { lockDrag, unlockDrag } from '../lib/splitterDrag'

/**
 * 一个**可拖 / 可键盘调**的分隔条（`lib/splitterDrag.ts` 负责"拖动期间的整窗锁"）。
 *
 * 为什么抽出来：复合数据集那一屏原来有**两套**几乎逐字相同的 handle ——
 * 一个管"输出区高度"（向上拖变高）、一个管"输出字段列宽度"（向左拖变宽），
 * 各 4 个 handler + 一个 dragRef + `lockDrag/unlockDrag` + 一套键盘分支，
 * 差别只有轴向。两套并存的直接后果是**键盘语义各写一遍**（哪一端是最大、哪一端是最小），
 * 改一处漏一处就会"上下两条分隔条手感不一样"。
 *
 * 轴向语义（唯一一份，两个分隔条共用）：
 * - `row`（上下）：`ArrowUp` 变大、`ArrowDown` 变小；
 * - `col`（左右，条在自己那一列的左边缘）：`ArrowLeft` 变大、`ArrowRight` 变小；
 * - 两条的 `Home` 都回到调用方给的 `homeValue`、`End` 都到 `min`。
 *   `homeValue` 由调用方定（行高 = 当前可用高度的上限；列宽 = 默认宽的两倍）——
 *   这两个"回到哪儿"本来就跟布局有关，写死在 hook 里反而要分轴向特判。
 *
 * 夹取（min/max/圆整）由调用方通过 `clamp` 传进来：边界跟布局（容器量出来的可用高/宽）有关，
 * 不归这个 hook 管；**拖动与键盘走同一个 `onChange`**，不会出现"拖是一种边界、按键盘是另一种"。
 */
export function useSplitter({
  axis,
  value,
  onChange,
  min,
  homeValue,
  step,
  onDraggingChange,
  invert = false,
  coalesce = false,
}: {
  axis: 'row' | 'col'
  /** 当前值（高度或宽度），键盘分支要用它算"下一档" */
  value: number
  /** 已经夹取过的 setter（调用方实现：`clamp` 后写 state） */
  onChange: (next: number) => void
  min: number
  /** `Home` 的落点（调用方按自己的布局算：行高给上限、列宽给默认宽的两倍） */
  homeValue: number
  /** 键盘一步 */
  step: number
  /** 拖动开始/结束（宿主用它画 `.splitbar--on`） */
  onDraggingChange: (dragging: boolean) => void
  /**
   * 分隔条在自己那一栏的**右边缘**时打开（默认是左边缘的语义）。
   * 页面编辑器的左栏就是这样：条在左栏右边，往左拖应该是**变小**，与默认正好相反。
   * 方向只写在这一处（拖动与键盘同一份），不再各写一套 handler。
   */
  invert?: boolean
  /**
   * 一帧最多一次 `onChange`（2026-11-03）。指针一秒能发 100+ 个 pointermove，
   * 而调用方的 setState 往往要重渲染一整块面板（数据洞察就是这样），
   * 逐个事件更新必然"追不上手"。默认关：既有调用点行为不变、单测仍同步可断言。
   */
  coalesce?: boolean
}) {
  const drag = useRef<{ origin: number; startValue: number } | null>(null)

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      // 拦掉默认动作：拖到夹取边界后继续拖，默认行为会把底下的文字选中（观感很差）
      e.preventDefault()
      drag.current = { origin: axis === 'row' ? e.clientY : e.clientX, startValue: value }
      onDraggingChange(true)
      lockDrag(axis)
      e.currentTarget.setPointerCapture?.(e.pointerId)
    },
    [axis, onDraggingChange, value],
  )

  const pending = useRef<number | null>(null)
  const frame = useRef<number | null>(null)
  const flush = useCallback(() => {
    frame.current = null
    if (pending.current === null) return
    const v = pending.current
    pending.current = null
    onChange(v)
  }, [onChange])

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const d = drag.current
      if (!d) return
      const delta = (axis === 'row' ? e.clientY : e.clientX) - d.origin
      // 向上/向左拖 = 变大（分隔条在自己那一格的"下边/右边"）
      const next = d.startValue - (invert ? -delta : delta)
      if (!coalesce || typeof requestAnimationFrame !== 'function') {
        onChange(next)
        return
      }
      pending.current = next
      frame.current ??= requestAnimationFrame(flush)
    },
    [axis, coalesce, flush, invert, onChange],
  )

  const onPointerUp = useCallback(() => {
    // 松手前把最后一帧落下去，否则终点会差一截。
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current)
      frame.current = null
    }
    if (pending.current !== null) {
      const v = pending.current
      pending.current = null
      onChange(v)
    }
    drag.current = null
    onDraggingChange(false)
    unlockDrag()
  }, [onChange, onDraggingChange])

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const grow = invert
        ? axis === 'row'
          ? 'ArrowDown'
          : 'ArrowRight'
        : axis === 'row'
          ? 'ArrowUp'
          : 'ArrowLeft'
      const shrink = invert
        ? axis === 'row'
          ? 'ArrowUp'
          : 'ArrowLeft'
        : axis === 'row'
          ? 'ArrowDown'
          : 'ArrowRight'
      const next =
        e.key === grow
          ? value + step
          : e.key === shrink
            ? value - step
            : e.key === 'Home'
              ? homeValue
              : e.key === 'End'
                ? min
                : null
      if (next === null) return
      e.preventDefault()
      onChange(next)
    },
    [axis, homeValue, invert, min, onChange, step, value],
  )

  return { onPointerDown, onPointerMove, onPointerUp, onKeyDown }
}
