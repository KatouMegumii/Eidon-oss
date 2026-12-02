import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

/**
 * 侧栏收起 / 展开那一程，让**对话栏去吸收**宽度的变化，编辑区保持一个固定宽（用户 2026-11-16）。
 *
 * ## 为什么不能再给对话栏写一段宽度动画
 *
 * 原来这趟是两条独立的 WAAPI：侧栏 `280 → 0`、对话栏 `320 → 601`，靠"两者之和恒定"
 * 让右缘不动。用 Chrome 量是稳的（右缘 601 ± 0.02），但**在应用内的 WebKit 里**：
 * 两条动画各自按 1/64px 取整，相加落到 `600.98`，于是**整段动画里**右缘都被画在 600，
 * 收尾才贴回 601 —— 用户看到的就是"先往左一点点，然后再回到右"（2026-11-16 实测：
 * 逐帧截图里那枚按钮整趟都偏 1px，动画结束才回位）。
 *
 * ## 现在怎么算
 *
 * 侧栏那一趟**只动侧栏自己**。这一程把编辑区钉在它当时的宽度（`fixedPage`，px），
 * 对话栏改成 `flex: 1` —— 于是右缘由**布局**决定（`整宽 − 编辑区 − 那条 1px 缝`），
 * 是一个**恒定值**，不经过任何"两条动画相加"。侧栏让出多少，对话栏就吸收多少，
 * 右缘一个像素都不动（编辑器也不跟着重排，画布不用每帧重算缩放）。
 *
 * `fixedPage` 取的是**这一趟开始前**量到的编辑区宽（`ResizeObserver` 一直记着最近一次
 * 静止态的宽度）：静止时它就是编辑区的自然宽，所以起止两帧都没有跳变。
 * 侧栏的那 1px 缝由 `chatGrowFor` 补进对话栏，编辑区的自然宽因此在两种静止态下相同。
 */
export function useChatSidebarAbsorb(
  pageRef: RefObject<HTMLElement | null>,
  active: boolean,
): number | null {
  /** 最近一次**静止态**下量到的编辑区宽（px，可能带小数）。 */
  const last = useRef(0)
  const activeRef = useRef(active)
  activeRef.current = active
  const [fixed, setFixed] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = pageRef.current
    if (!el) return
    const read = (force = false) => {
      // 挂载那一刻先量一次（哪怕窗口已经开着：这时它还是静止态的自然宽）
      if (!force && activeRef.current) return
      const width = el.getBoundingClientRect().width
      if (width > 0) last.current = width
    }
    read(true)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => read())
    ro.observe(el)
    return () => ro.disconnect()
  }, [pageRef])

  useLayoutEffect(() => {
    // 收尾这一帧先别清零：`paneWidth` 已经是终态，两套样式算出来的是同一个宽度。
    setFixed(active && last.current > 0 ? last.current : null)
  }, [active])

  return fixed
}
