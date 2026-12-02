import { MessageSquare } from 'lucide-react'
import { useHideTopbar, usePageContextNode } from '../../components/layout/usePageContext'
import { usePageActions } from '../../components/layout/usePageActions'
import { TrajectoryToggleButton } from './TrajectoryToggleButton'
import { TurnMenuButton } from './TurnMenuButton'
import { SessionNameChip } from './SessionNameChip'

/**
 * 对话页对顶栏的三处注入（隐藏 / context / 轨迹开关）。
 *
 * 单独一层是因为「对话 + 页面」三栏（`/chat/:sid/canvas/:pid/:pageId`）里对话**不拥有顶栏**：
 * 那一屏的顶栏归页面编辑器（页面名 + 预览 / 保存 / 删除 —— 那些动作只有它有）。
 * 两个都往里写就是抢同一个槽位：后挂载的那份会把另一份抹掉，而任何一方 re-render
 * 又会把槽位改写回去。所以三栏里**一处都不注入**（不渲染这个组件），而不是注入空值。
 */
export function ConversationTopbar({
  panel,
  title,
  sessionId,
  onTogglePanel,
}: {
  panel: 'none' | 'trajectory'
  title: string
  sessionId: string | undefined
  onTogglePanel: () => void
}) {
  /**
   * 新建对话（`/chat` 无 id）是一张发起面：顶上那句「新建对话」既没有上下文、
   * 也没有动作，整条顶栏都是空的 —— 不要画（用户 2026-10-19）。
   * 外壳会留一条透明拖拽带（见 `WorkspaceShell` 的 ghost）。
   */
  useHideTopbar(!sessionId)

  /**
   * 轨迹打开时，顶栏的 context 就是「轨迹」（用户 2026-10-29）。
   * 对话时是**可点改名的会话名**（用户 2026-11-09："会话也跟页面标题一样，可以在 context 重命名"）：
   * 与页面 / 数据集同一枚 `ContextNameChip`、同一条二次确认。
   */
  usePageContextNode(
    panel === 'trajectory' ? (
      <span>轨迹</span>
    ) : sessionId ? (
      /* 会话名前面那枚 `message-square`：与四栏里对话栏头**同一枚、同一档**
         （用户 2026-11-10："这个宽版的，为啥没有窄版的那个 icon，也加上，要一样的"）。
         顶栏 context 本来就是 `display:flex; gap: --sp-2`，与栏头的间距同一档，所以图标 + 名字的落点一致。 */
      <>
        <MessageSquare size={15} className="ws-topbar__context-icon" aria-hidden="true" />
        <SessionNameChip sessionId={sessionId} title={title} />
      </>
    ) : (
      <span>新建对话</span>
    ),
  )

  /**
   * 轨迹入口在**顶栏 action 区**，不在页面里（用户 2026-10-19）：
   * 按钮本身与四栏里对话栏头共用 `TrajectoryToggleButton`。
   */
  usePageActions(
    <>
      {/* 窄栏（正文窄于断点 → 右侧轨道收起）时它才出现，宽栏自己不渲染（用户 2026-11-11）。 */}
      <TurnMenuButton />
      <TrajectoryToggleButton active={panel === 'trajectory'} onToggle={onTogglePanel} />
    </>,
  )
  return null
}
