/**
 * 上下文压缩（P7 · 内容层第二刀）。
 *
 * 问题：transcript 是会话的唯一事实来源，模型每一轮都拿到**完整**历史。
 * 一轮工具循环可能带回几十 KB 的 JSON，几十轮之后必然超过模型的窗口 ——
 * 之前这里什么都没有，`contextWindow.ts` 只负责显示，`historyWindow.ts` 只服务渲染，
 * 真正发出去的请求是全额历史。走到那一步，provider 直接报错，这一轮就废了。
 *
 * 做法（请求级，**不动 transcript**）：
 * - 估算超过预算时，保留最近 `KEEP_RECENT_TURNS` 轮原文，更早的折成一段摘要；
 * - 摘要是**确定性的**：老轮次的用户提问 + 助手结论各截一句，不额外发一次模型请求，
 *   所以没有"为了省钱先花一笔"的递归，也没有可失败的第二次调用；
 * - 摘要挂进系统消息的 `sections`（`history_digest`），由 pi-ai 渲染进最终提示词。
 *   不走 `content` 是因为 `withViewContext` 每请求重写 content，两套字符串手术会打架。
 *
 * 原文（界面、SQLite、分叉）一条都不删：压缩只影响"这一次请求模型看到什么"。
 * 这是有意的取舍 —— 用户不该因为模型窗口满了就丢掉自己的历史。
 */
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { SystemMessage } from '@earendil-works/pi-ai'
import { estimateValueTokens } from './contextComposition'

/** 最近几轮原文保留（一轮 = 一条 user 消息到下一次 user 之前）。 */
export const KEEP_RECENT_TURNS = 6

/** 再省也不能少于两轮：只剩当前轮等于失忆。 */
const MIN_KEEP_TURNS = 2

/** 摘要里每条消息截多少字。 */
const USER_CLIP = 120
const ASSISTANT_CLIP = 200

/** 摘要总长上限 —— 摘要自己也不能无限长。 */
const DIGEST_MAX_CHARS = 2_000

/** 摘要挂在哪一节（pi-ai 的 system `sections`，按名字替换）。 */
export const DIGEST_SECTION = 'history_digest'

export interface CompactedHistory {
  /** 给这一次请求的消息（transcript 本身没变）。 */
  messages: AgentMessage[]
  /** 被折进摘要的消息条数（0 = 没动）。 */
  dropped: number
  /** 被折进摘要的轮数（以 user 消息为轮起点）。 */
  droppedTurns: number
  /** 摘要正文；空串 = 没压。 */
  digest: string
}

/** 一条消息大约值多少 token（系统提示、工具定义另算）。 */
export function estimateMessagesTokens(messages: readonly AgentMessage[]): number {
  let total = 0
  for (const message of messages) {
    // 每条消息的角色与结构本身也要占一点，给个固定开销。
    total += 4
    total += estimateValueTokens((message as { content?: unknown }).content)
    // 系统消息的 sections（历史摘要就挂在这里）同样进提示词，不能漏算。
    total += estimateValueTokens((message as { sections?: unknown }).sections)
  }
  return total
}

/**
 * 历史能用多少 token。
 *
 * 窗口里要留出：输出（`max_tokens`）+ 工具定义 / 系统提示 / 协议开销（按窗口的 15% 估）。
 * 再夹一道 85% 的上限，免得给一个很小的窗口时预算反而比窗口还大。
 */
export function historyBudget(contextWindow: number, maxTokens: number): number {
  if (!Number.isFinite(contextWindow) || contextWindow <= 0) return 0
  const reserve = maxTokens + Math.ceil(contextWindow * 0.15)
  const usable = Math.min(contextWindow - reserve, Math.floor(contextWindow * 0.85))
  // 地板 2k 但绝不超过窗口本身（窗口比 2k 还小时，`max` 会把预算算得比窗口还大）。
  return Math.max(Math.min(2_000, contextWindow), usable)
}

/**
 * 超出预算时把更早的轮次折成摘要。
 *
 * 返回的 `messages` 在没压时**就是传进来的那一个数组**（调用方不用为此重建）。
 */
export function compactHistory(
  messages: readonly AgentMessage[],
  budgetTokens: number,
): CompactedHistory {
  const untouched: CompactedHistory = {
    messages: messages as AgentMessage[],
    dropped: 0,
    droppedTurns: 0,
    digest: '',
  }
  if (messages.length === 0 || budgetTokens <= 0) return untouched
  if (estimateMessagesTokens(messages) <= budgetTokens) return untouched

  // 开头的系统消息永远保留（基础提示 + 工具声明）。
  let leading = 0
  while (leading < messages.length && messages[leading].role === 'system') leading += 1
  const body = messages.slice(leading)

  const turnStarts: number[] = []
  for (let i = 0; i < body.length; i += 1) {
    if (body[i].role === 'user') turnStarts.push(i)
  }
  // 没有历史，或者只有当前这一轮：压了就没有上下文了。
  if (turnStarts.length < 2) return untouched

  const attempt = (keep: number): CompactedHistory => {
    const start = turnStarts[Math.max(0, turnStarts.length - keep)]
    const droppedBody = body.slice(0, start)
    const digest = buildDigest(droppedBody)
    return {
      messages: withDigest([...messages.slice(0, leading), ...body.slice(start)], digest),
      dropped: start,
      droppedTurns: droppedBody.filter((message) => message.role === 'user').length,
      digest,
    }
  }

  // 从"留最多"往少里试：能收回预算就停，别多压一轮。
  for (let keep = KEEP_RECENT_TURNS; keep >= MIN_KEEP_TURNS; keep -= 1) {
    const result = attempt(keep)
    if (result.dropped === 0) continue
    if (estimateMessagesTokens(result.messages) <= budgetTokens) return result
  }
  // 连最少保留也超预算：只留最后一轮，至少别把当前这一轮压掉。
  return attempt(1)
}

/** 把摘要挂到系统消息的 sections 上（按名字替换，重复调用不会叠加）。 */
function withDigest(messages: AgentMessage[], digest: string): AgentMessage[] {
  if (!digest) return messages
  const index = messages.findIndex((message) => message.role === 'system')
  if (index < 0) {
    const injected: SystemMessage = {
      role: 'system',
      content: '',
      sections: { [DIGEST_SECTION]: digest },
      timestamp: Date.now(),
    }
    return [injected, ...messages]
  }
  const next = [...messages]
  const system = next[index] as SystemMessage
  next[index] = {
    ...system,
    sections: { ...(system.sections ?? {}), [DIGEST_SECTION]: digest },
  }
  return next
}

/** 被折掉的那段对话 → 一段确定性的摘要。 */
function buildDigest(dropped: readonly AgentMessage[]): string {
  const lines: string[] = []
  for (const message of dropped) {
    if (message.role === 'user') {
      const text = clip(messageText(message), USER_CLIP)
      if (text) lines.push(`- 用户：${text}`)
    } else if (message.role === 'assistant') {
      const text = clip(messageText(message), ASSISTANT_CLIP)
      if (text) lines.push(`- 助手：${text}`)
    }
  }

  const head = ['## 更早的对话（已压缩）']
  if (lines.length === 0) {
    head.push('（这一段只有工具调用结果，已省略。）')
    return head.join('\n')
  }

  // 摘要也必须有界：留最近若干条（越早越不重要），砍掉的头用一句话交代。
  const kept: string[] = []
  let size = 0
  let omitted = 0
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]
    if (size + line.length > DIGEST_MAX_CHARS) {
      omitted = i + 1
      break
    }
    kept.unshift(line)
    size += line.length
  }
  if (omitted > 0) head.push(`（更早的 ${omitted} 条已省略）`)

  return [...head, ...kept, '（原文仍保留在会话里；需要细节时可请用户回看。）'].join('\n')
}

/** 一条消息里的可读文字：文本块照抄，图片只留占位，工具调用 / 思考不进来。 */
function messageText(message: AgentMessage): string {
  const content = (message as { content?: unknown }).content
  if (typeof content === 'string') return collapse(content)
  if (!Array.isArray(content)) return ''

  const parts: string[] = []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    const record = block as { type?: unknown; text?: unknown }
    if (record.type === 'text' && typeof record.text === 'string') parts.push(record.text)
    else if (record.type === 'image') parts.push('[图片]')
  }
  return collapse(parts.join(' '))
}

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim()

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)
