/**
 * 工作台导航契约（2026-10-23 Release 1.3；2026-11-04 数据搬进 query 缓存）。
 *
 * 外壳的侧栏与产品（画布 / 对话）共享同一份"项目里有哪些页面 / 对话"。
 * 这份数据不属于任何一个子产品：读取由 `hooks/useWorkspaceNav` 实现，改完写回缓存的动作由
 * `lib/workspaceNav` 实现（对话的 store、AI 工具也要用，它们不是 React）。本契约只描述形状。
 */
import type { AgentSession } from '../lib/agentSessionApi'
import type { CanvasPage } from '../lib/pageApi'

/** 一个项目的页面列表。 */
export interface ProjectPagesView {
  /** 还没拉到 = `undefined`（"这一页是不是已经没了"要等列表拉到才判断）。 */
  pages: CanvasPage[] | undefined
  /** 读取失败的原因；正在重拉时为 null。 */
  error: string | null
  reload: () => void
}

/** 改页面 / 会话之后写回缓存（侧栏、概览、画布读同一份，改完立刻可见）。 */
export interface WorkspaceNavActions {
  /** 新建页面；该项目的列表已拉到就追加。 */
  createPage: (projectId: string, name?: string) => Promise<CanvasPage>
  /** 改名；就地替换那一行（不重拉整个列表）。 */
  renamePage: (id: string, name: string) => Promise<CanvasPage>
  /** 删页面；从所有项目的列表里摘掉（前端不需要事先知道它在哪个项目）。 */
  removePage: (id: string) => Promise<void>
  /** 会话保存后：放到所属项目列表的最前（刚聊完的立刻可见）。全局会话不进任何项目。 */
  upsertSession: (session: AgentSession) => void
  /** 会话删除后：从所有项目的列表里摘掉。 */
  removeSession: (sessionId: string) => void
  /** 从已加载的项目列表里找一段会话（切会话时补标题 / 归属）。 */
  findSession: (sessionId: string) => AgentSession | undefined
  /** 重拉一个项目的对话（改名后列表里找不到它时兜底）。 */
  reloadProjectSessions: (projectId: string) => Promise<void>
}
