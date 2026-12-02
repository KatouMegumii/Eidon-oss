import { MessageSquareReply, Route } from 'lucide-react'

/**
 * 「轨迹」开关（用户 2026-10-19）：未激活是 `Route`，点开后保持**点亮**（`--on` = 浅底 + 强调色），
 * 图标换成 `MessageSquareReply`，再点一下回到对话。
 *
 * 两处共用这一份，不许各写一遍：
 *   · 整屏对话页 —— `ConversationTopbar` 把它注入外壳顶栏的 action 槽位；
 *   · 四栏那一屏 —— 对话栏头（只有**展开成整屏宽**之后才给，320 的窄竖栏放不下、也用不上，
 *     见 `app/ChatCanvasSplit`）。
 */
export function TrajectoryToggleButton({
  active,
  onToggle,
}: {
  /** 当前主视区看的是轨迹（不是对话）。 */
  active: boolean
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      className={`topbar-icon-btn${active ? ' topbar-icon-btn--on' : ''}`}
      data-tooltip={active ? '返回对话' : '轨迹'}
      aria-label={active ? '返回对话' : '轨迹'}
      aria-pressed={active}
      onClick={onToggle}
    >
      {active ? <MessageSquareReply size={16} /> : <Route size={16} />}
    </button>
  )
}
