import { useEffect, useRef, useState } from 'react'
import { isPageEditorRoute, keepsSidebarInEditor, shouldHideSidebar } from '../../lib/routeUtils'

/**
 * 侧栏在**页面编辑器**里自动收起（用户 2026-10-10）。
 *
 * 只管整屏画布那一条路由。「对话 + 页面」三栏**不在其中**（用户 2026-11-06）：
 * 那一屏是「侧栏 | 对话 | 编辑器 | 产物」四栏并排，侧栏照常留在最左。
 *
 * `expanded` 只在"正在编辑器里"这一段时间有效：用户在里面手动展开过就不再替他收，
 * 但**不写进 localStorage** —— 离开编辑器（或下次启动）回到用户自己的偏好，而不是
 * "上次在画布上，所以现在也是收起的"。规则本身在 `shouldHideSidebar`，有单测。
 */
export function useEditorSidebarCollapse(
  /** 当前地址（要它的 `pathname`，还要 `state` 里"这一次别收侧栏"的意图）。 */
  location: { pathname: string; state: unknown },
  userCollapsed: boolean,
) {
  /**
   * 这一次是不是「浏览产物」点的（用户 2026-11-19："一直留着"）：那种入口**不收**，
   * 其余入口照旧从"收起"开始。
   */
  const keepSidebar = keepsSidebarInEditor(location.state)
  const editorMode = isPageEditorRoute(location.pathname)
  const [expanded, setExpanded] = useState(false)
  /** 只认**进入编辑器那一刻**的意图：编辑器里换页面不改它（换页面那个 state 是另一条导航）。 */
  const keepRef = useRef(keepSidebar)
  keepRef.current = keepSidebar
  useEffect(() => {
    // 每次重新进入编辑器都从"收起"开始（编辑器内部换页面不算重新进入：布尔值没变）；
    // 「浏览产物」那一次例外 —— 用户要的是"画板 + 产物栏 + 侧栏"。
    if (editorMode) setExpanded(keepRef.current)
  }, [editorMode])

  return {
    /** 这一帧是不是"编辑器类"路由（决定切侧栏时动不动用户的持久化偏好）。 */
    editorMode,
    /** 用户在当前这段编辑器里手动展开过。 */
    expanded,
    /** 展开档的 setter：`toggleSidebar` 还要顺手把宽度复位。 */
    setExpanded,
    /** 这一帧侧栏到底收不收。 */
    collapsed: shouldHideSidebar(userCollapsed, editorMode, expanded),
  }
}
