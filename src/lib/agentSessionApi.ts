/**
 * AI 会话持久化（P7）。
 *
 * 存的是 `pi` 的 `AgentMessage` 原样 JSON（见 Rust 侧迁移 042 的注释）：transcript
 * 是模型的唯一事实来源，界面视图由它推导，所以"恢复这份 JSON"同时恢复了对话与界面。
 * 这里因此**不定义消息的形状**，只搬运。
 */
import { invoke } from './invoke'
import { setGoalValue } from './ai/goal'

export interface AgentSession {
  id: string
  /** 归属项目；`null` = 从首页发起的全局对话（只出现在全局列表里）。 */
  project_id: string | null
  title: string
  /** unix 秒。 */
  created_at: number
  updated_at: number
  message_count: number
  /** 上一次运行的结果：running / done / failed / cancelled。 */
  status: AgentRunStatus
  /** 上一次运行**结束**的时刻（unix 秒）；老会话是 null。 */
  last_run_at: number | null
  last_duration_ms: number | null
  last_tokens: number | null
  /** 这段对话用的模型 id；老会话是 null（不知道当时用的是哪个）。 */
  model: string | null
  /** 推理等级；理由同上。 */
  thinking_level: string | null
  /** 最近一次请求的上下文分项；老会话 / 没发过请求是 null。 */
  context_composition?: ContextCompositionDto | null
  /** 这段对话的目标（「+ → 目标」设的一句长期目标）；缺省 / `null` = 没设。 */
  goal?: string | null
  /** 置顶：列表里排在最前，行上常驻一枚 pin（用户 2026-11-06）。 */
  pinned: boolean
  /** 归档：默认从列表里隐藏（设置里可开"显示已归档会话"）。 */
  archived: boolean
}

export type AgentRunStatus = 'running' | 'done' | 'failed' | 'cancelled'

/** 上下文分项（最近一次请求的估算构成；落库形状是 snake_case）。 */
export interface ContextCompositionDto {
  system_tokens: number
  tools_tokens: number
  message_tokens: number
}

/** 一次运行的结果摘要（首页「最近任务」那一列要用）。 */
export interface AgentRunSummary {
  status: AgentRunStatus
  duration_ms?: number | null
  tokens?: number | null
}

export interface AgentSessionDetail {
  session: AgentSession
  messages: unknown[]
}

export interface SaveAgentSessionRequest {
  session_id: string
  /** 只在**创建**时生效；后端不会因为后来在别的项目里打开就改动归属。 */
  project_id?: string | null
  /** 这段对话的模型设置。跟 project_id 不同：**每轮保存都跟着更新**。 */
  model?: string | null
  thinking_level?: string | null
  title: string
  messages: unknown[]
  /** 上下文分项。缺省 / null = **不动**（补存消息时别把它冲掉）。 */
  context_composition?: ContextCompositionDto | null
  /** 缺省 = **不动**摘要那几格（只补存消息时别把状态冲掉）。 */
  run?: AgentRunSummary
}

/** 只改模型设置：不碰消息、不碰摘要（缺省某一格 = 这次不改它）。 */
export interface UpdateAgentSessionSettingsRequest {
  session_id: string
  model?: string | null
  thinking_level?: string | null
}

export const agentRunApi = {
  /** 写一条运行记录（一轮跑完调一次）。 */
  record: (request: AgentRunInput): Promise<number> =>
    invoke<number>('agent_run_record', { request }),

  /** 读运行记录；不给 `session_id` 就是跨会话的最近若干条。 */
  list: (sessionId?: string, limit?: number): Promise<AgentRun[]> =>
    invoke<AgentRun[]>('agent_runs_list', {
      session_id: sessionId ?? null,
      limit: limit ?? null,
    }),
}

/**
 * 新会话 id。
 *
 * 它同时是库里的主键，Rust 侧按保守字符集校验 —— 只许 `[a-z0-9-]`，
 * 别夹带时间戳里的 `:` 或随机串里的大写。
 */
export const newSessionId = () =>
  `agent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

export const agentSessionApi = {
  /** 最近使用在前。 */
  /**
   * 会话列表。不给参数 = **全局最近**（首页用）；给 `projectId` = **那个项目的对话**
   * （侧栏用）。同一个命令、两个视角，不另开一条查询。
   */
  list: (projectId?: string): Promise<AgentSession[]> =>
    invoke<AgentSession[]>('agent_sessions_list', { project_id: projectId ?? null }),
  /** `null` = 这个 id 库里没有（前端据此决定"新建"还是"续上"）。 */
  load: async (sessionId: string) => {
    const detail = await invoke<AgentSessionDetail | null>('agent_session_load', {
      session_id: sessionId,
    })
    // 目标随会话走：切过去就整份还原（重开应用也一样）。
    setGoalValue(detail?.session.goal ?? null)
    return detail
  },
  save: (request: SaveAgentSessionRequest) =>
    invoke<AgentSession>('agent_session_save', { request }),
  /** 设 / 清这段对话的目标（`null` = 清掉）。`false` = 会话不在了。 */
  setGoal: async (sessionId: string, goal: string | null) => {
    const ok = await invoke<boolean>('agent_session_set_goal', { session_id: sessionId, goal })
    if (ok) setGoalValue(goal)
    return ok
  },
  /**
   * 只改这段会话的模型设置。返回是否命中 —— `false` 表示会话还没落库
   * （第一条消息还在路上），不是错误：这一轮结束时 `save` 会一起带上。
   */
  updateSettings: (request: UpdateAgentSessionSettingsRequest) =>
    invoke<boolean>('agent_session_update_settings', { request }),
  rename: (sessionId: string, title: string) =>
    invoke<boolean>('agent_session_rename', { session_id: sessionId, title }),
  remove: (sessionId: string) => invoke<boolean>('agent_session_delete', { session_id: sessionId }),
  /** 置顶 / 取消置顶（传最终状态，不是切换）。 */
  setPinned: (sessionId: string, pinned: boolean) =>
    invoke<boolean>('agent_session_set_pinned', { session_id: sessionId, pinned }),
  /** 归档 / 取消归档（只改标记，不删消息）。 */
  setArchived: (sessionId: string, archived: boolean) =>
    invoke<boolean>('agent_session_set_archived', { session_id: sessionId, archived }),
  /**
   * 从一段对话分叉出一段新的。`upto` = 只复制前 N 条消息（对话页那一轮的分支）；
   * 不给 = 整段复制。新 id 由调用方生成。
   */
  fork: (sessionId: string, newId: string, upto?: number) =>
    invoke<AgentSession | null>('agent_session_fork', {
      session_id: sessionId,
      new_session_id: newId,
      upto_message_index: upto ?? null,
    }),
  /**
   * 在文件管理器里显示会话数据。
   *
   * 会话存在**共享的 SQLite 文件**里（不是一段一个文件），所以这里揭示的是那个库文件。
   */
  reveal: (sessionId: string) => invoke<boolean>('agent_session_reveal', { session_id: sessionId }),
}

/** Token 活动的一个点：一条助手消息落定时的 unix 秒 + token 数。 */
export interface TokenPoint {
  at: number
  tokens: number
  /** 未缓存输入。Anthropic 的 input 本来不含缓存；OpenAI 的 prompt_tokens 已减掉 cached。 */
  input?: number
  output?: number
  cache_read?: number
  cache_write?: number
  /** 哪个模型（助手消息自带；老数据可能没有）。设置 → 用量按它拆。 */
  model?: string | null
  /** 费用（USD，pi 按自带价目表算；自建端点常为空）。 */
  cost?: number | null
  /** 会话 id：最长聊天跨度按它分组。 */
  session_id?: string | null
  /** 助手消息没有 usage / token 为 0：只进「统计覆盖」，不进合计。 */
  missing_usage?: boolean
}

/**
 * Token 活动（设置 → 统计与凭证）。
 *
 * 不读运行账本：`run` 行只覆盖 v2 日志之后的运行，更早的用量在助手消息的 `usage` 里。
 * 后端按 `msg` 的 `base` 重放后只取最终消息，不会把流式中间态重复计数。
 */
export const agentTokenActivityApi = {
  list: () => invoke<TokenPoint[]>('agent_token_activity'),
}

/** 一条运行记录（一轮跑完一行）。 */
export interface AgentRun {
  id: number
  session_id: string
  status: AgentRunStatus
  started_at: number
  ended_at: number
  duration_ms: number | null
  tokens: number | null
  model: string | null
  /** 这一轮用的端点（OS-04c 起；老运行没有）。 */
  endpoint_id?: string | null
  error: string | null
}

export interface AgentRunInput {
  session_id: string
  status: AgentRunStatus
  started_at: number
  duration_ms?: number | null
  tokens?: number | null
  model?: string | null
  /** 用的是哪个端点（OS-04c 起才记）。 */
  endpoint_id?: string | null
  error?: string | null
}
