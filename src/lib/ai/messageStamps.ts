/**
 * 往消息上补的两种"读数"：轮末墙上时间、工具派发时刻。
 *
 * 都是纯函数、都随会话 JSON 落库、都只写第一次 —— 所以从 store 里搬出来，
 * 让 `useAgentStore` 那个巨函数不再长个儿。
 *
 * pi 的工具结果只带 `durationMs`，没有开始时刻 —— 没有这一格，时间线就只能给工具
 * 编一个区间。这里在**第一次看到某个 toolCall** 时记一笔，写到发起它的那条 assistant
 * 消息上（`eidonToolStarts`），随消息 JSON 落库，跟 `eidonTtftMs` 同一套做法。
 *
 * 抽成模块而不是塞在 store 里：`useAgentStore` 是这个仓最大的一个函数（有行数 cap），
 * 这段规则又是纯的、可单独测的，就该待在外面。
 */
import type { AgentMessage } from '@earendil-works/pi-agent-core'

/** 轮末墙上时间：写在这一轮最后一条 assistant 上（DSH 的「已完成，用时」）。 */
export function stampTurnDurationOn(
  messages: readonly AgentMessage[],
  startedAt: number | null,
  now: number = Date.now(),
): void {
  if (startedAt === null) return
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant')
  if (!lastAssistant) return
  const stamped = lastAssistant as AgentMessage & { eidonTurnDurationMs?: unknown }
  if (typeof stamped.eidonTurnDurationMs !== 'number') {
    stamped.eidonTurnDurationMs = Math.max(1000, now - startedAt)
  }
}

/** 消息对象上存时刻表的字段名（跟着会话 JSON 落库，别随便改）。 */
export const TOOL_STARTS_FIELD = 'eidonToolStarts'

/**
 * 造一个"派发时刻账本"。
 *
 * 账本自己留着**最早观测值**：pi 在流式过程中可能重建消息对象，只看对象上的旧值会
 * 把开始时刻越推越晚；`seen` 兜住这种情况。老消息上已有的值一律不覆盖。
 *
 * 流结束之后 pi 若又换了一个消息对象（定型时浅拷贝），带标记的那个会被丢掉 ——
 * 所以即使没有 `streaming`，只要**这一趟运行里见过**这个 toolCall，也把账本上的值补回去。
 * 从磁盘读出来的历史从来没被见过，`seen` 里没有 → 仍然一行都不写（打开老会话不会
 * 把时间线拉成几个月）。
 */
export function createToolStartLedger() {
  const seen = new Map<string, number>()

  return function stamp(
    messages: readonly AgentMessage[],
    streaming: AgentMessage | undefined,
    now: number = Date.now(),
  ): void {
    const all = streaming ? [...messages, streaming] : [...messages]
    for (const message of all) {
      if (message.role !== 'assistant') continue
      const target = message as AgentMessage & Record<string, unknown>
      let starts: Record<string, number> | undefined
      for (const block of message.content) {
        const call = block as { type?: string; id?: string }
        if (call.type !== 'toolCall' || typeof call.id !== 'string') continue
        const existing = target[TOOL_STARTS_FIELD] as Record<string, number> | undefined
        if (existing?.[call.id] !== undefined) continue
        // 正在跑的用"此刻"；已经定型的只认账本里那一笔（没见过就不补）。
        const first = seen.get(call.id) ?? (streaming ? now : undefined)
        if (first === undefined) continue
        seen.set(call.id, first)
        starts = starts ?? { ...(existing ?? {}) }
        starts[call.id] = first
      }
      if (starts) target[TOOL_STARTS_FIELD] = starts
    }
  }
}
