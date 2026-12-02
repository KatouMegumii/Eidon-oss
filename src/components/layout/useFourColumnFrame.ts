import { useEffect, useRef } from 'react'
import { chatFrameIdentity, isChatCanvasRoute } from '../../lib/routeUtils'

/**
 * `.page-frame` 整帧淡入的**key 与开关**（用户 2026-11-16）。
 *
 * 三条口径合起来只用一处：
 * 1. 换页 / 进出四栏**不重播**整帧淡入（`chatFrameIdentity`）—— 那条路已经有栏宽动画、
 *    栏头切换与画布舞台淡入在演，再叠 `opacity 0 → 1` 就是"闪一下"；
 * 2. 四栏那一屏里**换会话**也不重播：页面要保持打开（`routeIdentity` 不认会话 id），
 *    整帧再淡一次就是"页面闪一下"；
 * 3. 所以只要**这一帧或上一帧**是四栏那一屏，这一趟就不淡。
 */
export function useFourColumnFrame(pathname: string): { key: string; fade: boolean } {
  const fourColumn = isChatCanvasRoute(pathname)
  const wasFourColumn = useRef(fourColumn)
  const fade = !fourColumn && !wasFourColumn.current
  useEffect(() => {
    wasFourColumn.current = fourColumn
  }, [fourColumn])
  return { key: chatFrameIdentity(pathname), fade }
}
