/**
 * 跨会话记忆的三枚工具（P1，2026-11-13）：`remember` / `forget_memory` / `list_memories`。
 *
 * 口径：
 * 1. **只在用户明确要你记住时写**（"记住…" / 点头同意）。记忆会进之后每一轮的上下文，
 *    模型自己攒记忆 = 悄悄改变自己的行为，用户看不见也管不了。
 * 2. 写入 / 删除都是 `ask`（确认卡上是那句原文的干跑），只读档下根本不在手里。
 * 3. 删除按**文字**匹配（后端不允许两条一模一样的记忆），所以上下文里不必列 id。
 */
import { Type, type Static } from 'typebox'
import { agentMemoryApi, type AgentMemory } from '../agentMemoryApi'
import { applyMemoryAdded, applyMemoryRemoved, cachedMemories } from './memory'
import type { EidonTool } from './tools'

export interface RememberResult {
  saved: AgentMemory
  /** 当前缓存里一共多少条（最近的上限 100）。 */
  total: number
}

export interface ForgotResult {
  forgotten: string
  total: number
}

export interface MemoryListResult {
  count: number
  memories: Array<{ text: string; updated_at: number }>
}

const textOf = (args: unknown): string => {
  const text = (args as { text?: unknown } | undefined)?.text
  return typeof text === 'string' ? text.trim() : ''
}

const rememberParams = Type.Object({
  text: Type.String({
    description: '要记住的一句话（偏好 / 口径 / 约定，≤500 字；不要存敏感信息）',
  }),
})

export const rememberTool: EidonTool<typeof rememberParams, RememberResult> = {
  name: 'remember',
  label: '记住',
  description:
    '把**长期有效**的事存成跨会话记忆：用户说"记住…"，或明确表达了以后都成立的偏好 / ' +
    '口径 / 约定（"金额单位统一用万元"、"报表按周汇总"）。' +
    '它会出现在以后每一轮的上下文里，所以当次任务的结论、临时决定、查询结果都不要存；' +
    '没有把握是不是长期约定时，先问一句再记。',
  parameters: rememberParams,
  // 写的是用户的数据（会长期影响之后每一轮），先让用户看见原文再点头。
  permission: 'ask',
  preview: (args) => ({ text: textOf(args) ? `记住：「${textOf(args)}」` : '记住一条内容' }),
  execute: async (_toolCallId, params) => {
    const saved = await agentMemoryApi.add((params as Static<typeof rememberParams>).text, 'manual')
    applyMemoryAdded(saved)
    const total = cachedMemories().length
    return {
      content: [{ type: 'text', text: `已记住：${saved.text}` }],
      details: { saved, total },
    }
  },
}

const forgetParams = Type.Object({
  text: Type.String({ description: '要忘掉的那条记忆的**原文**（与上下文里列的一致）' }),
})

export const forgetMemoryTool: EidonTool<typeof forgetParams, ForgotResult> = {
  name: 'forget_memory',
  label: '忘掉一条记忆',
  description:
    '删掉一条跨会话记忆（按原文匹配）。用户说"别记这个了 / 忘掉刚才那条"时用；' +
    '删之前先确认是哪一条 —— 上下文里列的记忆都是原文。',
  parameters: forgetParams,
  permission: 'ask',
  preview: (args) => ({ text: textOf(args) ? `忘掉：「${textOf(args)}」` : '忘掉一条记忆' }),
  execute: async (_toolCallId, params) => {
    const text = textOf(params)
    if (text === '') throw new Error('要忘掉哪一条？（text 不能为空）')
    // 以库里的为准（缓存可能落后于另一次会话写入）。
    const all = await agentMemoryApi.list(100)
    const hit = all.find((memory) => memory.text === text)
    if (!hit) throw new Error(`没有这条记忆：${text}`)
    const removed = await agentMemoryApi.remove(hit.id)
    if (!removed) throw new Error('这条记忆已经不在了')
    applyMemoryRemoved(hit.id)
    return {
      content: [{ type: 'text', text: `已忘掉：${text}` }],
      details: { forgotten: text, total: cachedMemories().length },
    }
  },
}

const listParams = Type.Object({})

export const listMemoriesTool: EidonTool<typeof listParams, MemoryListResult> = {
  name: 'list_memories',
  label: '看长期记忆',
  description:
    '列出所有跨会话记忆（最近更新的在前）。用户问"你记得什么 / 有哪些约定"时用它；' +
    '上下文里只列了最近的一小撮，超出时会说明还有几条。',
  parameters: listParams,
  permission: 'auto',
  execute: async () => {
    const all = await agentMemoryApi.list(100)
    const result: MemoryListResult = {
      count: all.length,
      memories: all.map((memory) => ({ text: memory.text, updated_at: memory.updated_at })),
    }
    return {
      content: [{ type: 'text', text: JSON.stringify(result) }],
      details: result,
    }
  },
}

export const memoryTools = [rememberTool, forgetMemoryTool, listMemoriesTool]
