import { useAgentStore } from '../../store/agentStore'
import { contextWindowForModel } from '../../lib/ai/contextWindow'
import { NARROW_CHAT_MAX_WIDTH } from '../../lib/ai/conversationWidth'
import { SessionStatsBar } from './SessionStatsBar'

/**
 * 输入卡下面那条会话统计（`SessionStatsBar` 的接线层）。
 *
 * 单独一层是为了"窄对话只留三项"这条规矩只写一次：断点走对话自己的窄形态
 * （`NARROW_CHAT_MAX_WIDTH`）—— 四栏侧栏收起后对话拓宽到 ~600，就回到完整统计；
 * 窄竖栏（320）仍只留 token + 缓存 + context。
 * 用户 2026-11-06："对话框下面的信息只展示（token 用量，缓存命中率）+ context 那俩"。
 */
export function ConversationStats({ columnWidth }: { columnWidth: number }) {
  const items = useAgentStore((s) => s.items)
  const sessionLoading = useAgentStore((s) => s.sessionLoading)
  const model = useAgentStore((s) => s.model)
  const composition = useAgentStore((s) => s.contextComposition)

  return (
    <SessionStatsBar
      items={items}
      contextWindow={contextWindowForModel(model)}
      composition={composition}
      compact={columnWidth > 0 && columnWidth <= NARROW_CHAT_MAX_WIDTH}
      loading={sessionLoading}
    />
  )
}
