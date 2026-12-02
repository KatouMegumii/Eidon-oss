import { useCallback, useEffect, useState, type RefObject } from 'react'
import type { MinimapVisible } from './CanvasMinimap'

/**
 * 落位那一段里逐帧重量的窗口（ms）：盖住 `useViewportScale` 的 160ms transform 过渡 +
 * 撤销标记的 60ms 余量（`SETTLE_HOLD_MS`）。
 */
const MEASURE_SETTLE_MS = 240

/**
 * 视口的两条"读数"（2026-10-22 G8：从 `PageCanvas` 抽出来）。
 *
 * ① **可见区**（画布坐标）：缩略图要的"现在看到哪一块"。用画布元素与视口的屏幕矩形求交再除以缩放；
 *    整页都装得下（含 1px 容差）就返回 `null` —— 用户 2026-10-10："只要视区没有 100% 展示看板，就显示"。
 * ② **指针 → 画布坐标**：比例**从画布元素的 computed transform 现读**，不信 `scaleRef`。
 *    2026-10-10 抓到过"滑杆缩放之后立刻改大小，位移按旧比例算"的 bug —— 节点直接飞到画布边缘；
 *    computed transform 是**已经落到 DOM 上的事实**，永远不会过期。
 */
export interface CanvasViewportSignalsOptions {
  viewportRef: RefObject<HTMLDivElement | null>
  scale: number
  panX: number
  panY: number
  pageWidth: number
  pageHeight: number
  /** 进/出预览会让视口变大：可见区要重算。 */
  preview: boolean
  /** 只读镜像（`pointOnCanvas` 在读不到内联 transform 时兜底）。 */
  scaleRef: { current: number }
}

export function useCanvasViewportSignals({
  viewportRef,
  scale,
  panX,
  panY,
  pageWidth,
  pageHeight,
  preview,
  scaleRef,
}: CanvasViewportSignalsOptions) {
  const [visibleRect, setVisibleRect] = useState<MinimapVisible | null>(null)

  useEffect(() => {
    const vp = viewportRef.current
    if (!vp) return
    const measure = () => {
      const el = vp.querySelector('.canvas') as HTMLElement | null
      if (!el) return
      const vr = vp.getBoundingClientRect()
      const cr = el.getBoundingClientRect()
      const fits =
        cr.left >= vr.left - 0.5 &&
        cr.right <= vr.right + 0.5 &&
        cr.top >= vr.top - 0.5 &&
        cr.bottom <= vr.bottom + 0.5
      if (fits) {
        setVisibleRect(null)
        return
      }
      const s = Math.max(scaleRef.current, 0.05)
      const x = Math.max(0, (vr.left - cr.left) / s)
      const y = Math.max(0, (vr.top - cr.top) / s)
      const w = (Math.min(vr.right, cr.right) - Math.max(vr.left, cr.left)) / s
      const h = (Math.min(vr.bottom, cr.bottom) - Math.max(vr.top, cr.top)) / s
      setVisibleRect({ x, y, w: Math.max(0, w), h: Math.max(0, h) })
    }
    measure()
    window.addEventListener('resize', measure)
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(vp)
    /**
     * 落位那 160ms 里再量几拍（用户 2026-11-16："退出预览之后会有个小地图一直卡在下面"）。
     *
     * 根因：这 200ms 里画布的 `transform` 是**过渡中的中间值**，`getBoundingClientRect()`
     * 读到的是"还没装下"的半路尺寸 —— 那一次结论被当成最终结论记下来，之后没有任何东西
     * 再触发重量（RO 只在视口尺寸变了才响），于是缩略图一直挂在右下角。
     * 所以落位窗口内逐帧重量，收敛到真实的"装得下 / 装不下"。窗口有限，不常驻。
     */
    let frame = 0
    const started = performance.now()
    const tick = () => {
      measure()
      if (performance.now() - started < MEASURE_SETTLE_MS) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      window.removeEventListener('resize', measure)
      if (frame) cancelAnimationFrame(frame)
      ro?.disconnect()
    }
  }, [panX, panY, pageHeight, pageWidth, preview, scale, scaleRef, viewportRef])

  const pointOnCanvas = useCallback(
    (clientX: number, clientY: number) => {
      const el = viewportRef.current?.querySelector('.canvas') as HTMLElement | null
      const r = el?.getBoundingClientRect()
      if (!r) return { x: 0, y: 0 }
      const inline = el?.style.transform ?? ''
      const scaled = Number(inline.match(/scale\(([^)]+)\)/)?.[1] ?? Number.NaN)
      const s = Math.max(Number.isFinite(scaled) && scaled > 0 ? scaled : scaleRef.current, 0.05)
      return { x: (clientX - r.left) / s, y: (clientY - r.top) / s }
    },
    [scaleRef, viewportRef],
  )

  return { visibleRect, pointOnCanvas }
}
