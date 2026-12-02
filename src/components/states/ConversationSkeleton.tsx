import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Skeleton } from './Skeleton'
import { readWidthPreference, resolveContentWidth } from '../../lib/ai/conversationWidth'

/**
 * 对话历史的骨架屏（2026-10-30；2026-11-04 挪进共享层）。
 *
 * 之前这里是一行「载入历史…」贴在内容区最顶上：既跟启动 splash 的三点重复（用户看到
 * "俩载入动画"），又把一行字丢在离视线很远的位置。现在换成**内容形状的骨架**：
 * 三轮「一句提问 + 两行回答」，中心落在视口上 1/3（用户："调成上 1/3 位置展示"）。
 *
 * 文字仍然保留（`conv-skeleton__label`）：它是 a11y 的状态播报，也是"到底在等什么"的
 * 唯一说明 —— 骨架本身是 `aria-hidden`。
 *
 * 为什么在 `components/states` 而不在对话产品里（2026-11-04 用户："会话的加载动画框架有俩"）：
 * 打开一段会话要等两段 —— 先下载对话页的代码（外壳的路由骨架），再读历史（`AgentWindow`）。
 * 两段原来各画一套、形状和位置都不同，看起来就是闪了两次。外壳不许引用产品，
 * 对话页的样式又跟着代码一起懒加载，所以这块骨架和它的样式（`states.css`）放在共享层，两段画同一份。
 */
export function ConversationSkeleton({ label = '载入历史…' }: { label?: string }) {
  return (
    <div className="conv-skeleton" role="status" aria-live="polite">
      <span className="conv-skeleton__label">{label}</span>
      <div className="conv-skeleton__rows" aria-hidden="true">
        {[0, 1, 2].map((turn) => (
          <div className="conv-skeleton__turn" key={turn}>
            <Skeleton className="skel-conv-prompt" />
            <Skeleton className="skel-conv-line" style={{ width: `${94 - turn * 9}%` }} />
            <Skeleton className="skel-conv-line" style={{ width: `${62 + turn * 7}%` }} />
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * 路由骨架的对话形状：对话页的代码还没下载完时，在和 `AgentWindow` 读历史时**同一个位置**画骨架。
 *
 * 三层对应 `AgentWindow` 的 `.agent` → `.agent__body` → `.agent__column`（侧距、滚动条槽、居中列）；
 * 正文宽按同一个函数算（`resolveContentWidth`：列宽 × 0.64 夹在 680–920，或用户拖过的偏好），
 * 否则两段的骨架行宽不一样，切过去照样会跳。
 */
export function ConversationSkeletonFrame() {
  const frameRef = useRef<HTMLDivElement>(null)
  const [frameWidth, setFrameWidth] = useState(0)
  // 画之前量：第一帧就按真实列宽出，不先按默认宽画一帧
  useLayoutEffect(() => {
    if (frameRef.current) setFrameWidth(frameRef.current.clientWidth)
  }, [])
  const width = resolveContentWidth(frameWidth, readWidthPreference())
  return (
    <div
      ref={frameRef}
      className="conv-skeleton-frame"
      style={{ '--conv-skeleton-width': `${width}px` } as CSSProperties}
    >
      <div className="conv-skeleton-frame__body">
        <div className="conv-skeleton-frame__column">
          <ConversationSkeleton />
        </div>
      </div>
    </div>
  )
}
