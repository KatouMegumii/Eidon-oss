import { useCallback, useState } from 'react'
import {
  ARTIFACTS_MIN_VIEWPORT,
  PANEL_WIDTH_DEFAULT,
  PANEL_WIDTH_MAX,
  PANEL_WIDTH_MIN,
} from '../../lib/shellLayout'
import { useSidebarAnimWindow } from '../../hooks/useSidebarAnimWindow'
import { useCanvasPreview } from '../../lib/canvasPreview'

/**
 * 右侧产物栏的开合与宽度（用户 2026-11-06："右边给我加一栏"）。
 *
 * **产物 = 当前项目的页面**：不在项目里（数据集 / 设置 / 没归项目的会话）这一栏整个不存在 ——
 * 连顶栏那枚开关也不画（用户 2026-11-09："其他时候，不应该显示这个栏"）。所以这里除了
 * "用户收没收起"（`open`）还有一档"这一页有没有产物栏"（`available`）。
 *
 * 宽度**不持久化**，与左侧栏同一口径（外壳里那条注释：每次挂载回默认）——
 * 两栏都是"当下拖到多宽就多宽"，换台机器 / 重启不带着走。
 */
export function useArtifactsPanel(
  /** 当前页属于哪个项目；`null` = 不在项目里。 */
  projectId: string | null = null,
  viewportWidth = Number.POSITIVE_INFINITY,
) {
  const [open, setOpen] = useState(true)
  const [width, setWidth] = useState(PANEL_WIDTH_DEFAULT)
  /**
   * 与左栏**共用一个动画窗口**：窗口开着时顶栏 context / actions 的 inset 才走补间
   * （`.ws[data-sidebar-animating]`）。右栏只在超宽窗口下才会改变那个 inset ——
   * 但既然左栏有这条规矩，右栏就不该是"特别的那一个"。
   *
   * 这里不用 hook 的 `finish`（那需要把 onFinish 一路传进面板）：窗口的兜底计时器
   * （时长 + 160ms）足够收尾，而补间在 180ms 时早就结束了，多开一会儿没有可见影响。
   */
  const { animating, begin } = useSidebarAnimWindow()

  const setWidth_ = useCallback(
    (next: number) => setWidth(Math.min(PANEL_WIDTH_MAX, Math.max(PANEL_WIDTH_MIN, next))),
    [],
  )
  const toggle = useCallback(() => {
    begin()
    setOpen((v) => !v)
  }, [begin])
  const close = useCallback(() => {
    begin()
    setOpen(false)
  }, [begin])

  /**
   * 页面编辑器在预览：预览**占满右侧整个视区**（用户 2026-11-09），这一栏先让位 ——
   * 与"窗口太窄"同一档：只是不显示，`open` / 宽度都留着，退出预览立即回来。
   */
  const previewing = useCanvasPreview()

  /** 这一页有没有产物栏（不在项目里就没有）。 */
  const available = projectId !== null
  /**
   * 真的画出来没有：有项目 + 用户没收起 + 窗口够宽。
   * 窄窗口收的是"显示"，不是用户的偏好 —— `open` 一直留着。
   */
  const shown = available && open && !previewing && viewportWidth >= ARTIFACTS_MIN_VIEWPORT

  return {
    open,
    available,
    /**
     * 现在是不是被**预览**压着不显示（`shown` 里那一档的原因之一）。
     * 外壳拿它把"显示产物栏"那几枚开关一起收掉 —— 预览期间点了也没用（还是被压着）。
     */
    previewing,
    shown,
    /** 主区要让出来的宽度；不显示时是 0（主区直接占满、不留空）。 */
    px: shown ? width : 0,
    width,
    setWidth: setWidth_,
    toggle,
    close,
    animating,
  }
}
