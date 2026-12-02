/**
 * 「侧栏正在收起 / 展开」这个时间窗口（唯一出处，2026-11-06）。
 *
 * 为什么要这个窗口：侧栏的宽度走 WAAPI（180ms），而顶栏 context / actions 的内边距是
 * React 算出来的、按状态一帧就位。两者不同步时标题会先瞬移、再跟着侧栏滑 ——
 * 用户看到的"先跳一下才到位"。窗口开着时 CSS 才给这两个 inset 挂补间（同一条
 * `--dur-180` / 同一条缓动），窗口之外（resize、换路由）保持瞬间就位。
 *
 * 什么时候关：**动画真的结束**（`useSidebarCollapseAnim` 的 `onFinish`）——
 * 不再用另一只同名的 180ms 计时器，两边只差一帧就会被看成"末尾又跳一下"。
 * 兜底计时器只处理"动画压根没跑 / 被取消且没有下一次"这两种收不到 finish 的情况。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { SIDEBAR_ANIM_MS } from '../lib/anim'
import { skipViewTransition } from '../lib/viewTransition'

export function useSidebarAnimWindow(): {
  /** 窗口开着 → `.ws[data-sidebar-animating='true']`，inset 走补间。 */
  animating: boolean
  /** 点了收起 / 展开：立刻开窗口（必须与状态翻转同一批更新）。 */
  begin: () => void
  /** 动画结束（或确认没人会来收尾）：关窗口。 */
  finish: () => void
} {
  const [animating, setAnimating] = useState(false)
  const timer = useRef<number | null>(null)

  const clearTimer = useCallback(() => {
    if (timer.current != null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
  }, [])

  // 卸载时别留着一个待触发的计时器（它会 setState 到已卸载的组件上）。
  useEffect(() => clearTimer, [clearTimer])

  const finish = useCallback(() => {
    clearTimer()
    setAnimating(false)
  }, [clearTimer])

  const begin = useCallback(() => {
    /* 换页那趟 View Transition 如果还在冻屏（根快照是一张静态图、盖住整屏 160ms），
       先把这趟撤掉：宽度的 180ms 动画不能有一半在快照底下跑。 */
    skipViewTransition()
    setAnimating(true)
    clearTimer()
    timer.current = window.setTimeout(() => setAnimating(false), SIDEBAR_ANIM_MS + 160)
  }, [clearTimer])

  return { animating, begin, finish }
}
