import { useCallback, useLayoutEffect, useState, type RefObject } from 'react'
import { isLayoutAnimating, useLayoutAnimating } from '../../lib/layoutAnim'
import {
  COMPOSER_ICON_ROW_MAX_WIDTH,
  NARROW_CHAT_MAX_WIDTH,
  resolveContentWidth,
} from '../../lib/ai/conversationWidth'
import { TURN_RAIL_MIN_WIDTH } from '../../lib/ai/turnRail'

/** 正文宽（`--agent-content-width`）的落点：`.agent__body` 下面所有吃这份宽的块。 */
const BODY_SELECTOR = '.agent__body'

/**
 * 量对话栏的**列宽**（原 `AgentWindow` 里那条 ResizeObserver effect），并在外壳动画
 * 那一程把正文宽度**连续跟上去**（用户 2026-11-16："动画完成后会抖一下，像往里面缩了一下"）。
 *
 * 两条路，缺一不可：
 * 1. **静止 / 拖动分隔条**：ResizeObserver 量到就 `setColumnWidth`，正文宽由 React 算；
 * 2. **外壳展开 / 收起那 180ms**：不量、不重渲染（每帧一次会重排整段 markdown，2026-11-10 定过），
 *    但正文宽也不能"到站才换"—— 那只会在动画结束那一帧把内容横着跳一大截。
 *    于是这一程**只改 `--agent-content-width` 这一个变量**（写在 `.agent__body` 上，
 *    避开 React 那份在 `.agent` 上的行内值）：浏览器每帧重排文字，React 一次都不跑。
 *    断点真的跨过去时才提交一次状态 —— 输入卡 / 统计条的形态在动画**中途**换，
 *    不会挤在最后一帧里一起变。
 */
export function useColumnWidth(
  ref: RefObject<HTMLElement | null>,
  /** 用户拖出来的正文宽偏好（null = 按比例算）；动画期间那条跟随之路用它算正文宽。 */
  preference: number | null,
): number {
  const [columnWidth, setColumnWidth] = useState(0)
  const layoutAnimating = useLayoutAnimating()
  const contentWidthFor = useCallback(
    (width: number) => resolveContentWidth(width, preference),
    [preference],
  )
  /**
   * 哪些形态现在该长什么样：只有跨档才提交状态（形态在动画**中途**换，不挤在最后一帧）。
   * 三个断点都要进 key —— 漏一个，那一档就会拖到动画结束才翻（用户 2026-11-16：
   * 输入卡那排在收窄的中途还摆着文字，挤成一团）。
   */
  const bucketFor = useCallback(
    (width: number) => {
      const content = contentWidthFor(width)
      return [
        content < COMPOSER_ICON_ROW_MAX_WIDTH ? 'icon' : 'text',
        content <= NARROW_CHAT_MAX_WIDTH ? 'narrow' : 'wide',
        width <= TURN_RAIL_MIN_WIDTH ? 'rail-off' : 'rail-on',
      ].join('|')
    },
    [contentWidthFor],
  )

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setColumnWidth(el.clientWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      if (isLayoutAnimating()) return
      measure()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref, layoutAnimating])

  useLayoutEffect(() => {
    const el = ref.current
    const body = el?.querySelector<HTMLElement>(BODY_SELECTOR) ?? null
    /**
     * 收掉命令式那一份。**先把 React 那份（`.agent` 的行内变量）写成最终值**，再撤
     * `.agent__body` 上的覆盖：否则撤掉到重渲染之间会有一帧用上"上一个断点"的宽
     * （比如 416 → 320 最后那一下），整段 markdown 先按宽一点的排一遍、再跳回来 ——
     * 用户 2026-11-16 看到的"会话本身闪一下"。
     */
    const stop = () => {
      const finalWidth = el?.clientWidth ?? 0
      if (el && finalWidth > 0) {
        el.style.setProperty('--agent-content-width', `${contentWidthFor(finalWidth)}px`)
        setColumnWidth(finalWidth)
      }
      body?.style.removeProperty('--agent-content-width')
    }
    if (!el || !body || !layoutAnimating || typeof requestAnimationFrame === 'undefined') {
      stop()
      return
    }
    let frame = 0
    let bucket = bucketFor(el.clientWidth)
    const tick = () => {
      const width = el.clientWidth
      const content = Math.round(contentWidthFor(width) * 100) / 100
      body.style.setProperty('--agent-content-width', `${content}px`)
      const next = bucketFor(width)
      if (next !== bucket) {
        bucket = next
        setColumnWidth(width)
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      stop()
    }
  }, [ref, layoutAnimating, contentWidthFor, bucketFor])

  return columnWidth
}
