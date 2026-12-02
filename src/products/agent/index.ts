/**
 * AI 助手（对话页 + 常驻入口）。
 *
 * 公共面拆成两条**子路径**，避免首屏误拉：
 *   · `products/agent/entry` → `AgentEntry`（router 静态 import，只做 ⌘I / 初始化）；
 *   · `products/agent/index` → `ConversationPage`（路由 lazy，连同 4053 行 CSS 一起分块）。
 *
 * 领域逻辑在 `lib/ai/*`（agent loop / transcript / 工具注册），状态在 `store/agentStore`：
 * 它们不止被这个功能用（页面工具、画布 patch、AI 上下文都读），所以不进切片。
 */
export { default as ConversationPage } from './ConversationPage'
/* 「轨迹」开关：整屏对话页的顶栏与四栏里对话栏头共用一份（用户 2026-11-06）。 */
export { TrajectoryToggleButton } from './TrajectoryToggleButton'
/* 窄栏的「轮次」菜单（用户 2026-11-11）：轨道收起时顶栏 action 区 / 四栏对话栏头的那一枚。 */
export { TurnMenuButton } from './TurnMenuButton'
/* 会话名那一枚（可点改名）：整屏对话页的顶栏 context 与四栏里对话栏头共用一份
   （用户 2026-11-09："会话也跟页面标题一样，可以在 context 重命名"）。 */
export { SessionNameChip } from './SessionNameChip'
