/**
 * 时间线条上的悬浮气泡状态（DSH 的 `hoverTip`）。
 *
 * 规则：压在条上 **500ms** 才出（移动太快不该闪），出之后跟着指针走；
 * 离开条、换一条、开始拖动都立刻收起来。
 */
import { useEffect, useRef, useState } from 'react'

export interface SpanTip {
  x: number
  y: number
  text: string
}

/** 压在条上多久才出气泡。 */
const TIP_DELAY_MS = 500

export function useSpanTip() {
  const timer = useRef<number | null>(null)
  const [tip, setTip] = useState<SpanTip | null>(null)

  const hide = () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
    setTip(null)
  }

  const schedule = (x: number, y: number, text: string) => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setTip({ x, y, text }), TIP_DELAY_MS)
  }

  /** 已经在出气泡了：跟着指针挪，不重新计时。 */
  const follow = (x: number, y: number) => {
    setTip((current) => (current === null ? current : { ...current, x, y }))
  }

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    [],
  )

  return { tip, hide, schedule, follow }
}
