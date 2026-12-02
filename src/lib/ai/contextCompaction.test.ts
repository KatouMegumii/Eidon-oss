/**
 * 上下文压缩（请求级）的契约。
 *
 * 钉住的是"压缩不会顺手伤到别的东西"：
 * ① 预算内一条不动（同一个数组引用，调用方不用重建）；
 * ② 只从轮次边界切，保留下来的第一条永远是 user —— 不会留下孤立的 toolResult；
 * ③ 摘要不搬工具结果、不搬 base64，只留提问与结论，且有长度上限；
 * ④ 摘要挂 `sections`，重复压缩不叠加；
 * ⑤ 当前这一轮永远不压（只剩一轮时什么都不做）。
 */
import { describe, it, expect } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import {
  compactHistory,
  estimateMessagesTokens,
  historyBudget,
  DIGEST_SECTION,
} from './contextCompaction'
import { createAgent } from './agent'

const system = (text: string): AgentMessage => ({ role: 'system', content: text }) as AgentMessage
const user = (text: string): AgentMessage =>
  ({ role: 'user', content: text, timestamp: 1 }) as AgentMessage
const assistant = (text: string): AgentMessage =>
  ({ role: 'assistant', content: [{ type: 'text', text }], timestamp: 2 }) as AgentMessage
const toolResult = (text: string): AgentMessage =>
  ({
    role: 'toolResult',
    toolCallId: 'c1',
    toolName: 'get_dataset_profile',
    content: [{ type: 'text', text }],
    isError: false,
    timestamp: 3,
  }) as AgentMessage

/** 一轮 = 提问 + 一次工具结果 + 一句结论。工具结果是真实会话里最占地方的那块。 */
function turn(index: number, toolChars = 2_000): AgentMessage[] {
  return [
    user(`第 ${index} 轮：看一下这个数据集`),
    toolResult('x'.repeat(toolChars)),
    assistant(`第 ${index} 轮的结论：字段结构正常。`),
  ]
}

const digestOf = (messages: AgentMessage[]): string | undefined =>
  (messages[0] as { sections?: Record<string, string | null> }).sections?.[DIGEST_SECTION] ??
  undefined

describe('compactHistory', () => {
  it('预算内原样返回（同一个数组引用）', () => {
    const messages = [system('sys'), ...turn(0, 10), ...turn(1, 10)]
    const result = compactHistory(messages, 100_000)
    expect(result.dropped).toBe(0)
    expect(result.digest).toBe('')
    expect(result.messages).toBe(messages)
  })

  it('超预算：从轮次边界压，留下的一定从 user 开始', () => {
    const messages = [system('sys'), ...Array.from({ length: 10 }, (_, i) => turn(i)).flat()]
    const budget = 3_000
    const result = compactHistory(messages, budget)

    expect(result.dropped).toBeGreaterThan(0)
    expect(result.droppedTurns).toBeGreaterThan(0)
    expect(result.messages.length).toBeLessThan(messages.length)
    expect(estimateMessagesTokens(result.messages)).toBeLessThanOrEqual(budget)

    const body = result.messages.slice(1)
    expect(body[0].role).toBe('user')
    // 压缩后不许出现"没有对应调用的工具结果"打头。
    expect(body.slice(0, 1).some((message) => message.role === 'toolResult')).toBe(false)
  })

  it('摘要只留提问与结论：不搬工具结果、不搬 base64，并交代被省略的部分', () => {
    const messages = [system('sys'), ...Array.from({ length: 10 }, (_, i) => turn(i)).flat()]
    const result = compactHistory(messages, 3_000)
    const digest = result.digest

    expect(digest).toContain('## 更早的对话（已压缩）')
    expect(digest).toContain('第 0 轮：看一下这个数据集')
    expect(digest).not.toContain('xxxx')
    expect(digest.length).toBeLessThan(2_400)
  })

  it('图片只留占位，不把 base64 塞进摘要', () => {
    const withImage = {
      role: 'user',
      content: [
        { type: 'text', text: '看看这张图' },
        { type: 'image', data: 'BASE64-BLOB', mimeType: 'image/png' },
      ],
      timestamp: 1,
    } as unknown as AgentMessage
    const messages = [
      system('sys'),
      withImage,
      ...Array.from({ length: 8 }, (_, i) => turn(i)).flat(),
    ]
    const digest = compactHistory(messages, 2_000).digest
    expect(digest).toContain('[图片]')
    expect(digest).not.toContain('BASE64')
  })

  it('摘要挂 sections、按名字替换，重复压缩不会叠加两段', () => {
    const messages = [system('sys'), ...Array.from({ length: 10 }, (_, i) => turn(i)).flat()]
    const first = compactHistory(messages, 3_000)
    const again = compactHistory(messages, 3_000)

    expect(digestOf(first.messages)).toBe(first.digest)
    expect(digestOf(again.messages)).toBe(first.digest)
    expect(first.digest.match(/## 更早的对话/g)).toHaveLength(1)
  })

  it('只有当前这一轮时什么都不压（压了等于失忆）', () => {
    const messages = [system('sys'), user('就一个问题'), assistant('就一个回答')]
    const result = compactHistory(messages, 10)
    expect(result.dropped).toBe(0)
    expect(result.messages).toBe(messages)
  })

  it('估算把系统消息的 sections 也算进去（摘要不是免费的）', () => {
    const plain = system('sys')
    const withSection = {
      ...plain,
      sections: { [DIGEST_SECTION]: 'y'.repeat(400) },
    } as AgentMessage
    expect(estimateMessagesTokens([withSection])).toBeGreaterThan(
      estimateMessagesTokens([plain]) + 50,
    )
  })
})

describe('historyBudget', () => {
  it('预算小于窗口，并给输出留出空间', () => {
    expect(historyBudget(200_000, 8_192)).toBeLessThan(200_000)
    expect(historyBudget(200_000, 8_192)).toBeGreaterThan(100_000)
    expect(historyBudget(1_000_000, 8_192)).toBeLessThan(1_000_000)
  })

  it('小窗口不会把预算算得比窗口还大', () => {
    expect(historyBudget(20_000, 8_192)).toBeLessThan(20_000)
    expect(historyBudget(1_000, 8_192)).toBeLessThanOrEqual(1_000)
  })

  it('坏窗口给 0（调用方据此不做压缩）', () => {
    expect(historyBudget(0, 8_192)).toBe(0)
    expect(historyBudget(Number.NaN, 8_192)).toBe(0)
  })
})

describe('接线：transformContext 用当前模型的窗口压缩', () => {
  it('一段超预算的历史进请求前被压过，且系统提示还在', async () => {
    const agent = createAgent({ modelId: 'm[20K]', tools: [] })
    const messages = [system('sys'), ...Array.from({ length: 10 }, (_, i) => turn(i, 5_000)).flat()]

    const out = await agent.transformContext?.(messages)

    expect(out).toBeDefined()
    expect(out!.length).toBeLessThan(messages.length)
    const systemMessage = out![0] as { content: string; sections?: Record<string, string> }
    expect(systemMessage.content).toContain('sys')
    expect(systemMessage.sections?.[DIGEST_SECTION]).toContain('更早的对话')
  })
})
