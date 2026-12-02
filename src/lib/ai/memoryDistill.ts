/**
 * 轮末自动蒸馏（P1，2026-11-16）：从这段对话里提炼**值得长期记住**的约定。
 *
 * 为什么要有：`remember` 是"用户说了才记"，而用户很少专门说"记住…"。主流 agent
 * （ChatGPT 的 saved memories、Cursor 的 Memories）都是在对话里**自己长出**记忆的 ——
 * 用户表现出的偏好、口径、反复强调的规则，事后被整理成几条，出现在记忆列表里。
 *
 * 分界线（很重要，写死在提示词里）：
 * - 只留**长期有效**的：偏好、口径、约定、环境事实（"金额单位统一用万元"）；
 * - 不留**这次任务的内容**：结论、查询结果、临时决定、某次改动的细节；
 * - 不留敏感信息（token / 密码 / 个人身份信息）。
 *
 * 这一层是纯函数：拼提示词、解析输出、去重。模型调用由调用方注入（`ask`），
 * 所以能脱开网络与 provider 单测。
 */
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { AgentMemory } from '../agentMemoryApi'

/** 攒够几轮用户发言再跑一次（不是每轮都跑：多一次调用就多一次延迟与成本）。 */
export const DISTILL_EVERY_USER_TURNS = 6

/** 喂给蒸馏的那段对话最多多少字符（只取最近的，太老的与"这次任务"无关）。 */
export const MAX_DISTILL_INPUT_CHARS = 6000

/** 一次最多提炼几条。 */
export const MAX_DISTILLED = 3

/** 一条记忆的字数上限（与 Rust 侧 `MAX_MEMORY_LEN` 对齐）。 */
export const MAX_DISTILLED_CHARS = 500

export const DISTILL_SYSTEM_PROMPT = [
  '你在整理一段数据分析助手与用户的对话，把其中**值得长期记住**的事提炼成短句。',
  '',
  '判断标准：只有**下次对话仍然成立**的才记 —— 偏好、口径、约定、工作方式、环境事实。',
  '例如：「金额单位统一用万元」「报表按周汇总，周一发布」「这个团队说的 GMV 不含退款」。',
  '',
  '不要记：',
  '- 这次任务的结论与数据（某次查询的结果、某个看板里的数字）；',
  '- 临时的、一次性的决定（"这次先只看 3 月"）；',
  '- 助手自己做了什么（"我新建了一页看板"）；',
  '- 任何敏感信息（token、密码、身份证号、手机号）。',
  '',
  `最多 ${MAX_DISTILLED} 条，每条一句中文、不超过 ${MAX_DISTILLED_CHARS} 字；`,
  '已有记忆里说过的事不要重复；没有值得记的就返回空数组。',
  '只输出 JSON 数组，例如 ["金额单位统一用万元"]，不要解释、不要代码块。',
].join('\n')

/** 把一条消息压成一行（蒸馏只需要"说了什么"，不需要工具参数全文）。 */
function lineOf(message: AgentMessage): string {
  const content = (message as { content?: unknown }).content
  const parts: string[] = []
  if (typeof content === 'string') parts.push(content)
  else if (Array.isArray(content)) {
    for (const block of content) {
      const typed = block as { type?: string; text?: string }
      if (typed?.type === 'text' && typeof typed.text === 'string') parts.push(typed.text)
    }
  }
  const text = parts.join(' ').replace(/\s+/g, ' ').trim()
  if (text === '') return ''
  const who = message.role === 'user' ? '用户' : '助手'
  return `${who}：${text.length > 400 ? `${text.slice(0, 400)}…` : text}`
}

/**
 * 拼这一轮蒸馏的提示词。
 *
 * 只取**最近的**若干条对话（从尾部往回凑到字符上限），并列出已有记忆让模型去重。
 * 没有用户发言就返回 `null`（那是空跑，不值得一次调用）。
 */
export function buildDistillPrompt(
  messages: readonly AgentMessage[],
  existing: readonly AgentMemory[] = [],
): string | null {
  const lines: string[] = []
  let used = 0
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (message.role !== 'user' && message.role !== 'assistant') continue
    const line = lineOf(message)
    if (line === '') continue
    if (used + line.length > MAX_DISTILL_INPUT_CHARS) break
    lines.unshift(line)
    used += line.length
  }
  if (lines.length === 0) return null
  if (!messages.some((message) => message.role === 'user')) return null

  const known =
    existing.length > 0
      ? `\n\n已有记忆（不要重复，也不要换个说法重写）：\n${existing
          .slice(0, 40)
          .map((memory) => `- ${memory.text}`)
          .join('\n')}`
      : ''

  return `对话节选：\n${lines.join('\n')}${known}\n\n请输出 JSON 数组。`
}

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim()

/**
 * 解析模型输出。
 *
 * 容错到底：代码块 ```json 包着、前后带解释、输出成对象 `{"memories": [...]}`、
 * 甚至每行一条不加引号 —— 都尽量认出来；认不出就返回空数组（**宁可少记，不要乱记**）。
 */
export function parseDistilled(raw: string): string[] {
  const text = raw.trim()
  if (text === '') return []

  const candidates: string[] = []
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)
  const body = (fenced?.[1] ?? text).trim()

  const arrayText = body.startsWith('[')
    ? body
    : (body.match(/\[[\s\S]*\]/)?.[0] ?? (body.startsWith('{') ? body : ''))
  if (arrayText) {
    try {
      const parsed: unknown = JSON.parse(arrayText)
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray((parsed as { memories?: unknown }).memories)
          ? (parsed as { memories: unknown[] }).memories
          : []
      for (const item of list) {
        if (typeof item === 'string') candidates.push(item)
        else if (item && typeof item === 'object') {
          const text = (item as { text?: unknown }).text
          if (typeof text === 'string') candidates.push(text)
        }
      }
    } catch {
      // 落到下面的按行兜底
    }
  }
  // 按行兜底**只认列表**（`- ` / `* ` / `1. ` / `・`）：否则模型回一句"没有值得记的"，
  // 也会被当成一条记忆写进去 —— 那是最糟的失败模式（把说明当事实）。
  if (candidates.length === 0) {
    const lines = body.split('\n')
    const listed = lines.filter((line) => /^\s*(?:[-*・]|\d+[.)、])\s+/.test(line))
    for (const line of listed) {
      const trimmed = line
        .replace(/^\s*(?:[-*・]|\d+[.)、])\s+/, '')
        .replace(/^["'「]|["'」]$/g, '')
        .trim()
      if (trimmed !== '') candidates.push(trimmed)
    }
  }
  return candidates.map(normalize).filter((item) => item !== '')
}

/**
 * 过滤：去掉超长、与已有记忆重复（忽略空白）、彼此重复的；最多留 `MAX_DISTILLED` 条。
 *
 * 重复判定用**归一化后的全等**，不做语义相似 —— 语义去重交给模型（提示词里给了已有记忆），
 * 这里只兜底"模型把同一条写了两遍"和"逐字重复已有记忆"。
 */
export function filterDistilled(
  raw: readonly string[],
  existing: readonly AgentMemory[] = [],
): string[] {
  const seen = new Set(existing.map((memory) => normalize(memory.text)))
  const out: string[] = []
  for (const item of raw) {
    const text = normalize(item).replace(/^["「]|["」]$/g, '')
    if (text === '' || [...text].length > MAX_DISTILLED_CHARS) continue
    if (seen.has(text)) continue
    seen.add(text)
    out.push(text)
    if (out.length >= MAX_DISTILLED) break
  }
  return out
}

export interface DistillResult {
  /** 通过过滤、值得写入的记忆（还没落库）。 */
  memories: string[]
  /** 模型原始输出（排障用；不进界面）。 */
  raw: string
}

/**
 * 跑一次蒸馏：拼词 → 问模型 → 解析 → 过滤。`ask` 由调用方注入（真实实现走 Rust 代理）。
 *
 * 任何一步失败都返回空结果、不抛：这是**后台**的整理，不该影响用户这一轮。
 */
export async function distillMemories(opts: {
  messages: readonly AgentMessage[]
  existing?: readonly AgentMemory[]
  ask: (prompt: string) => Promise<string>
}): Promise<DistillResult> {
  const prompt = buildDistillPrompt(opts.messages, opts.existing ?? [])
  if (!prompt) return { memories: [], raw: '' }
  try {
    const raw = await opts.ask(prompt)
    return { memories: filterDistilled(parseDistilled(raw), opts.existing ?? []), raw }
  } catch {
    return { memories: [], raw: '' }
  }
}

/* ─────────────────────────────────────────────────────────────
   节流：攒够 DISTILL_EVERY_USER_TURNS 轮用户发言才跑一次
   ───────────────────────────────────────────────────────────── */

let lastUserTurns = 0

/** 这段对话里用户说了几句。 */
export function userTurnCount(messages: readonly AgentMessage[]): number {
  return messages.filter((message) => message.role === 'user').length
}

/** 这一轮跑完之后要不要蒸馏（够轮数、且不是空对话）。 */
export function shouldDistill(messages: readonly AgentMessage[]): boolean {
  const count = userTurnCount(messages)
  return count > 0 && count - lastUserTurns >= DISTILL_EVERY_USER_TURNS
}

/** 记下"已经整理到第几句"，避免同一段再跑一遍。 */
export function markDistilled(messages: readonly AgentMessage[]): void {
  lastUserTurns = userTurnCount(messages)
}

/** 换会话 / 清空：节流计数归零（新对话重新开始攒）。 */
export function resetDistillProgress(): void {
  lastUserTurns = 0
}
