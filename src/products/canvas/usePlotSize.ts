import { useLayoutEffect, useRef, useState } from 'react'

/** 绘图区实测尺寸：SVG 用它当 viewBox，文字才不会被横向 / 纵向拉长。 */
export function usePlotSize(fallbackW: number, fallbackH: number) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => {
      const next = { w: el.clientWidth, h: el.clientHeight }
      setSize((prev) => (prev.w === next.w && prev.h === next.h ? prev : next))
    }
    read()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(read)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return {
    ref,
    w: Math.max(120, Math.round(size.w || fallbackW)),
    h: Math.max(100, Math.round(size.h || fallbackH)),
  }
}
