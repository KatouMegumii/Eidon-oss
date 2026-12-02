/**
 * 回路护栏（P7 · 2026-11-12）：**别让一次请求自己跑飞**。
 *
 * 在这之前整条回路只有"用户手动取消"。真实踩到的样子（用户 2026-11-12 的轨迹截图）：
 * 第 4 轮 `list_pages` 报「当前不在任何项目里」，第 5 轮**又调同一个**、同样的错，
 * 第 6 轮模型只能说"我手上没有打开项目的工具"。提示词里那句"别原样重试"是**请求**，
 * 不是强制 —— 这里给的是强制。
 *
 * 三条规则，全部从**会话历史**里算（不自己维护状态，所以切会话 / 重开都不会串）：
 *
 * 1. `MAX_TOOL_CALLS`：一次请求（最后一条用户消息之后）最多调多少次工具。
 *    超了就拦下这一次，并**结束这一段**（`terminate`）—— 让它停下来把话说清楚，
 *    而不是在第 41 次调用上继续赌。
 * 2. `SAME_CALL_FAILS`：同一个工具 + **同样的参数**连续失败这么多次 → 拦。
 *    这条治的就是"原样重试"。
 * 3. `SAME_TOOL_FAILS`：同一个工具连续失败这么多次（哪怕参数不同）→ 拦。
 *    换着参数反复撞同一面墙，本质上还是没换路。
 *
 * 拦下之后返回的是一句**给模型看的中文原因**（和权限闸门同一种形状），
 * 它会作为一次错误工具结果回到模型手里：读得懂、能改道，而不是静默地"没执行"。
 */
import type { AgentMessage } from '@earendil-works/pi-agent-core'

/** 一次请求里最多几次工具调用。够跑完"查数据 → 读页面 → 改 → 复看"，又不至于失控。 */
export const MAX_TOOL_CALLS = 40
/** 同工具 + 同参数连续失败几次就拦。两次：第一次谁都会重试一下，第二次就是没读错误。 */
export const SAME_CALL_FAILS = 2
/** 同一工具连续失败几次就拦（参数不同也算）。 */
export const SAME_TOOL_FAILS = 3

export interface GuardVerdict {
  block: true
  reason: string
  /** 这一段就到此为止（pi 的 `terminate`：整批结果都这么要求才会提前结束）。 */
  terminate?: boolean
}

interface SettledCall {
  name: string
  args: unknown
  isError: boolean
}

/** 参数比对用**稳定**序列化：键序不同不该被当成"换了参数"。 */
export function stableKey(value: unknown): string {
  const walk = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(walk)
    if (typeof input !== 'object' || input === null) return input
    const record = input as Record<string, unknown>
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, walk(record[key])]),
    )
  }
  try {
    return JSON.stringify(walk(value)) ?? ''
  } catch {
    return ''
  }
}

/** 最后一条用户消息之后的那些消息 = "这一次请求"。 */
function runSlice(messages: readonly AgentMessage[]): readonly AgentMessage[] {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'user') return messages.slice(index)
  }
  return messages
}

/** 这一段里已经发起了几次工具调用（含当前这次）。 */
export function toolCallsInRun(messages: readonly AgentMessage[]): number {
  let count = 0
  for (const message of runSlice(messages)) {
    if (message.role !== 'assistant' || !Array.isArray(message.content)) continue
    for (const block of message.content) {
      if (block.type === 'toolCall') count += 1
    }
  }
  return count
}

/** 这一段里**已经有结果**的调用，按结果顺序。 */
export function settledCalls(messages: readonly AgentMessage[]): SettledCall[] {
  const slice = runSlice(messages)
  const byId = new Map<string, { name: string; args: unknown }>()
  const settled: SettledCall[] = []

  for (const message of slice) {
    if (message.role === 'assistant' && Array.isArray(message.content)) {
      for (const block of message.content) {
        if (block.type !== 'toolCall') continue
        byId.set(block.id, { name: block.name, args: block.arguments })
      }
      continue
    }
    if (message.role === 'toolResult') {
      const call = byId.get(message.toolCallId)
      if (call === undefined) continue
      settled.push({ ...call, isError: message.isError === true })
    }
  }
  return settled
}

/**
 * 该不该拦下这一次调用。`undefined` = 放行。
 *
 * 纯函数：给同样的历史与调用，永远同一个结论 —— 于是三条规则可以单独测，
 * 不需要起一个真的 agent。
 */
export function guardToolCall(
  messages: readonly AgentMessage[],
  call: { name: string; arguments: unknown },
): GuardVerdict | undefined {
  const steps = toolCallsInRun(messages)
  if (steps > MAX_TOOL_CALLS) {
    return {
      block: true,
      reason:
        `这一次请求已经调用了 ${steps - 1} 次工具，到上限了（${MAX_TOOL_CALLS}）。` +
        '停下来：把已经查到的说清楚，还差什么就直接讲，不要继续试。',
      terminate: true,
    }
  }

  const settled = settledCalls(messages)
  const key = stableKey(call.arguments)

  const sameCallFails = settled.filter(
    (entry) => entry.isError && entry.name === call.name && stableKey(entry.args) === key,
  ).length
  if (sameCallFails >= SAME_CALL_FAILS) {
    return {
      block: true,
      reason:
        `同一个调用（${call.name} + 同样的参数）已经失败 ${sameCallFails} 次了，` +
        '再原样试一次也不会变。读上面那条错误，换一条路；换不了就把缺口说清楚。',
    }
  }

  let streak = 0
  for (let index = settled.length - 1; index >= 0; index -= 1) {
    const entry = settled[index]
    if (entry === undefined || entry.name !== call.name || !entry.isError) break
    streak += 1
  }
  if (streak >= SAME_TOOL_FAILS) {
    return {
      block: true,
      reason:
        `${call.name} 已经连续失败 ${streak} 次（参数也在换，但路没换）。` +
        '别再用它了：说清楚它为什么用不了、需要用户做什么。',
    }
  }

  return undefined
}
