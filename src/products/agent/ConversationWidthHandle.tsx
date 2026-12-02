/**
 * 对话正文两侧的宽度把手（照 DSH 的 ConversationWidthControls，用户 2026-10-20）。
 *
 * 两个把手各管一侧，但**改宽是对称的**：拖右边的手向右 dx，正文两边一起外扩
 * 2dx（左边的手同理，方向相反）。这样正文始终居中，不会因为拖一边而偏掉。
 *
 * 细节照 DSH：
 *   · pointerdown 立刻 preventDefault + setPointerCapture（起手就拦住选区）；
 *   · 移动时把指针的 Y 写进 `--agent-handle-y`，让 hover 的竖线跟着指针走；
 *   · rAF 节流再回调 onDrag（拖得再快也只按帧更新一次宽度）；
 *   · 松手才 onCommit（写 localStorage），拖的过程中只改即时宽度；
 *   · 把手上的滚轮转发给正文滚动区（滚轮落在侧边距里也能滚对话）。
 */
import { useCallback, useEffect, useRef } from 'react'
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from 'react'
import { lockDrag, unlockDrag } from '../../lib/splitterDrag'

export type WidthSide = 'left' | 'right'

interface ConversationWidthHandleProps {
  side: WidthSide
  /** 起手时的正文宽（px）。 */
  onStart: () => number
  /** 拖动中（rAF 节流）的新宽度。 */
  onDrag: (width: number) => void
  /** 松手后落库的宽度。 */
  onCommit: (width: number) => void
  /** 拖动结束（无论有没有真的改动）。 */
  onEnd: () => void
  /** 滚轮：交给正文滚动区。 */
  onWheel: (event: ReactWheelEvent<HTMLDivElement>) => void
}

export function ConversationWidthHandle({
  side,
  onStart,
  onDrag,
  onCommit,
  onEnd,
  onWheel,
}: ConversationWidthHandleProps) {
  const dragging = useRef(false)
  const base = useRef(0)
  const origin = useRef(0)
  const latest = useRef(0)
  const frame = useRef<number | null>(null)

  // 回调每次渲染都可能变（宽度在拖），用 ref 取最新的，别把监听器钉在旧闭包上。
  const callbacks = useRef({ onStart, onDrag, onCommit, onEnd })
  callbacks.current = { onStart, onDrag, onCommit, onEnd }

  const cancelFrame = useCallback(() => {
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current)
      frame.current = null
    }
  }, [])

  /** 对称改宽：另一侧跟着这一侧一起外扩/内收。 */
  const outwardWidth = useCallback(() => {
    const dx = latest.current - origin.current
    const outward = side === 'right' ? dx : -dx
    return base.current + outward * 2
  }, [side])

  const stop = useCallback(() => {
    cancelFrame()
    dragging.current = false
    unlockDrag()
    callbacks.current.onEnd()
  }, [cancelFrame])

  // 拖到一半组件被卸载（切会话 / 关页面）：别把全局的拖动锁留在 body 上。
  useEffect(() => {
    return () => {
      if (dragging.current) {
        cancelFrame()
        dragging.current = false
        unlockDrag()
      }
    }
  }, [cancelFrame])

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    const el = event.currentTarget
    el.setPointerCapture?.(event.pointerId)
    origin.current = event.clientX
    latest.current = event.clientX
    base.current = callbacks.current.onStart()
    dragging.current = true
    el.setAttribute('data-dragging', 'true')
    lockDrag('col')
  }, [])

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!dragging.current) return
      const el = event.currentTarget
      if (el.hasPointerCapture && !el.hasPointerCapture(event.pointerId)) return
      const box = el.getBoundingClientRect()
      el.style.setProperty('--agent-handle-y', `${event.clientY - box.top}px`)
      latest.current = event.clientX
      // 没有 rAF（jsdom）就同步更新，测试里也能拖出结果。
      if (typeof requestAnimationFrame !== 'function') {
        callbacks.current.onDrag(outwardWidth())
        return
      }
      frame.current ??= requestAnimationFrame(() => {
        frame.current = null
        callbacks.current.onDrag(outwardWidth())
      })
    },
    [outwardWidth],
  )

  const onPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!dragging.current) return
      const el = event.currentTarget
      if (el.hasPointerCapture && !el.hasPointerCapture(event.pointerId)) return
      cancelFrame()
      latest.current = event.clientX
      el.removeAttribute('data-dragging')
      el.releasePointerCapture?.(event.pointerId)
      if (latest.current !== origin.current) callbacks.current.onCommit(outwardWidth())
      stop()
    },
    [cancelFrame, outwardWidth, stop],
  )

  const onPointerCancel = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!dragging.current) return
      dragging.current = false
      event.currentTarget.removeAttribute('data-dragging')
      cancelFrame()
      unlockDrag()
      callbacks.current.onEnd()
    },
    [cancelFrame],
  )

  return (
    <div
      className="agent-width-handle"
      data-side={side}
      data-width-handle={side}
      role="separator"
      aria-orientation="vertical"
      aria-label={side === 'left' ? '调整对话宽度（左）' : '调整对话宽度（右）'}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onPointerCancel}
      onWheel={onWheel}
    />
  )
}
