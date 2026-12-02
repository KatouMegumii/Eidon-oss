/**
 * 首 token 等待（TTFT）的**观测**：从流事件里量，写到消息对象上。
 *
 * 为什么要在 store 里量：pi 的 `AssistantMessage.durationMs` 是"请求开始 → 响应结束"
 * 的整段墙钟时间（含首 token 等待），单看它算不出 DSH 那个"输出速度"
 * （解码 token ÷ 解码时间）。所以这里在**第一个增量**到达时记一笔，
 * 差值就是 TTFT，随后写回消息对象（`eidonTtftMs`）—— 跟 `durationMs` 一样
 * 随会话 JSON 落库，重开这一段对话还算得出来。
 *
 * 三条口径：
 *   · 只记**第一次**（一轮里后续增量不覆盖）；
 *   · 时间是单调的：`now` 早于请求开始就按 0 收，不出现负数；
 *   · 消息上已经有值就不动（重载回来的旧数据不被这次运行覆盖）。
 *
 * 纯函数放在这里，store 只负责"什么时候调"。
 */
import type { AgentMessage } from '@earendil-works/pi-agent-core'

/** 消息对象上的字段名（持久化在会话 JSON 里，别随便改）。 */
export const TTFT_FIELD = 'eidonTtftMs'

/**
 * 记下某个请求的首 token 到达时刻。
 *
 * @param times 以**请求开始时间**（`message.timestamp`）为键的表
 * @param startedAt 请求开始（毫秒）
 * @param now 首 token 到达（毫秒，默认当前时间）
 */
export function recordFirstToken(
  times: Map<number, number>,
  startedAt: number,
  now: number = Date.now(),
): void {
  if (!Number.isFinite(startedAt)) return
  if (times.has(startedAt)) return
  times.set(startedAt, now)
}

/**
 * 把量到的首 token 时刻换算成 TTFT，写到各条助手消息上。
 *
 * 只写 assistant 消息、只写还没有值的那些 —— 这是"补一笔读数"，不是改对话内容。
 */
export function applyFirstTokenTimings(
  messages: readonly AgentMessage[],
  times: ReadonlyMap<number, number>,
): void {
  if (times.size === 0) return
  for (const message of messages) {
    if (message.role !== 'assistant') continue
    if (!Number.isFinite(message.timestamp)) continue
    const first = times.get(message.timestamp)
    if (first === undefined) continue
    const target = message as AgentMessage & { eidonTtftMs?: number }
    if (typeof target.eidonTtftMs === 'number') continue
    target.eidonTtftMs = Math.max(0, first - message.timestamp)
  }
}
