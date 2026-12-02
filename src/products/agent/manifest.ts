/**
 * AI 对话产品清单（Release 2.2）。
 *
 * `appEntries` 是产品向 app 声明的入口清单：`AgentEntry`（⌘I / 初始化 / newSession）
 * 仍然由 app 从 `entry.ts` 静态 import —— 这里只声明，不在这里 re-export，
 * 避免 `AgentWindow → manifest → entry` 的运行时环。
 */
export const agentProduct = {
  id: 'agent',
  title: 'AI 对话',
  dataProduct: 'agent',
  path: 'chat',
  sessionPath: 'chat/:sessionId',
  appEntries: ['AgentEntry'],
} as const
