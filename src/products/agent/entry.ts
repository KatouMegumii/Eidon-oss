/**
 * AI 助手的**应用级入口**（⌘I / 初始化 / newSession 命令注册）。
 *
 * 单独一个公共子路径，不经过 `products/agent/index.ts`：
 * `index.ts` 同时导出 `ConversationPage`，router 若为了 `AgentEntry` 静态 import 它，
 * 会把整个对话页和 4053 行 `ai-chat.css` 一起拖进首屏。这里只导出入口，不碰页面。
 */
export { AgentEntry } from './AgentEntry'
