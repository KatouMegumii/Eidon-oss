/**
 * 跨会话记忆（P1，2026-11-13）。
 *
 * 记忆是用户对助手说的话（偏好 / 口径 / 约定），跨会话、全局 —— 不是某个项目的资产。
 * 存在 SQLite（迁移 050），前端只搬运。
 */
import { invoke } from './invoke'

/** 这条记忆是谁写的：用户明确让记的 / 助手在轮末自己提炼的。 */
export type AgentMemorySource = 'manual' | 'auto'

export interface AgentMemory {
  id: string
  text: string
  /** 老数据可能没有这一格 → 当 `manual`。 */
  source?: AgentMemorySource
  /** unix 秒。 */
  created_at: number
  updated_at: number
}

export const agentMemoryApi = {
  /** 最近更新的在前；不传 = 20（后端夹在 1..=100）。 */
  list: (limit?: number) => invoke<AgentMemory[]>('agent_memory_list', { limit: limit ?? null }),
  /**
   * 记住一件事；同一句话重复记 = 刷新时间，不新增一条。
   * `source` 只影响展示与"这条是谁写的"，不影响内容。
   */
  add: (text: string, source: AgentMemorySource = 'manual') =>
    invoke<AgentMemory>('agent_memory_add', { text, source }),
  /**
   * 改一条（设置 → 记忆里就地编辑）。`null` = 这条不在了 —— 前端据此刷新列表，
   * 不假装保存成功（用户 2026-11-16："编辑"要和主流一样能改，不能只能删）。
   */
  update: (id: string, text: string) =>
    invoke<AgentMemory | null>('agent_memory_update', { id, text }),
  /** 忘掉一条；`false` = 本来就不在。 */
  remove: (id: string) => invoke<boolean>('agent_memory_remove', { id }),
}
