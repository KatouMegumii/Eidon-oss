import { useEffect, useRef, useState } from 'react'

/**
 * 「指针正停在哪一条消息上」—— 历史消息收尾动作（轮末动作行 / 用户消息的时间那排）的显形口径
 * （用户 2026-11-06）。
 *
 * **为什么不交给 CSS**：原来"常态隐藏"那条规则套在 `@media (hover: hover)` 里，而应用内
 * WebView（WKWebView）里那个 media feature 不成立 —— 隐藏整条不生效、`(hover: none)` 那条又把它
 * 设成常驻，于是**所有**历史消息的动作行都亮着（用户 2026-11-06 报了两次，第一次按
 * `:focus-within` / `:focus-visible` 去修，方向错了也治不好）。
 * 这里改成**显式的指针位置**：可见性只由 React 状态决定，既不问 media feature，
 * 也不依赖引擎对 `:hover` / 焦点 的记账。
 *
 * 代价只有"跨越一条消息边界时一次 setState"：同一个 id 直接返回，移动鼠标不是逐帧重渲染。
 * 指针出了窗口（去按别的 app）、窗口失焦、滚走了都清掉 —— 那几种情况下不会再有 `pointermove`。
 */
export function useRevealedMessage(): string | null {
  const [id, setId] = useState<string | null>(null)
  const last = useRef<string | null>(null)

  useEffect(() => {
    const apply = (next: string | null) => {
      if (next === last.current) return
      last.current = next
      setId(next)
    }
    /** 事件目标落在哪条消息上（`data-msg-id` 两种消息都挂）。 */
    const idAt = (target: EventTarget | null): string | null => {
      const el = target instanceof Element ? target.closest('[data-msg-id]') : null
      return el?.getAttribute('data-msg-id') ?? null
    }
    /** 指针最后停在哪（滚动之后要按这个点重量一次）。 */
    const point = { x: 0, y: 0 }
    const onMove = (event: PointerEvent) => {
      point.x = event.clientX
      point.y = event.clientY
      apply(idAt(event.target))
    }
    /** 触屏没有 hover：点一下也算"指针在这一条上"。 */
    const onDown = (event: PointerEvent) => apply(idAt(event.target))
    /**
     * 滚轮滚动不会派 `pointermove`：指针没动、它下面的内容动了，按最后那个点重量。
     *
     * **一帧最多算一次**（2026-11-19 巡查）：`elementFromPoint` 要命中测试、可能带一次排版，
     * 而滚动事件一秒能来几十上百个 —— 长会话滚动时这就是白烧主线程的那一截。
     */
    let scrollFrame = 0
    const onScroll = () => {
      if (typeof document.elementFromPoint !== 'function') return
      if (scrollFrame !== 0) return
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = 0
        apply(idAt(document.elementFromPoint(point.x, point.y)))
      })
    }
    const clear = () => apply(null)

    document.addEventListener('pointermove', onMove, { passive: true })
    document.addEventListener('pointerdown', onDown, { passive: true })
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    // 指针离开窗口 = 不会再有 pointermove；窗口失焦同理。
    document.addEventListener('pointerleave', clear)
    window.addEventListener('blur', clear)
    return () => {
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('scroll', onScroll, { capture: true })
      if (scrollFrame !== 0) cancelAnimationFrame(scrollFrame)
      document.removeEventListener('pointerleave', clear)
      window.removeEventListener('blur', clear)
    }
  }, [])

  return id
}
