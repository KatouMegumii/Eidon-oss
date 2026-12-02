import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import {
  buildDistillPrompt,
  DISTILL_EVERY_USER_TURNS,
  distillMemories,
  filterDistilled,
  MAX_DISTILLED,
  MAX_DISTILLED_CHARS,
  markDistilled,
  parseDistilled,
  resetDistillProgress,
  shouldDistill,
} from './memoryDistill'
import type { AgentMemory } from '../agentMemoryApi'

const user = (text: string): AgentMessage =>
  ({ role: 'user', content: text, timestamp: 1 }) as AgentMessage

const assistant = (text: string): AgentMessage =>
  ({ role: 'assistant', content: [{ type: 'text', text }], timestamp: 2 }) as never

const memory = (text: string): AgentMemory => ({
  id: `id-${text}`,
  text,
  source: 'manual',
  created_at: 1,
  updated_at: 2,
})

beforeEach(() => resetDistillProgress())

describe('buildDistillPrompt —— 只喂最近的一段，并列出已有记忆', () => {
  it('带上用户与助手说过的话', () => {
    const prompt = buildDistillPrompt([user('金额都用万元'), assistant('好的')]) ?? ''
    expect(prompt).toContain('用户：金额都用万元')
    expect(prompt).toContain('助手：好的')
  })

  it('列出已有记忆（让模型去重）', () => {
    const prompt = buildDistillPrompt([user('随便聊聊')], [memory('报表按周汇总')]) ?? ''
    expect(prompt).toContain('已有记忆')
    expect(prompt).toContain('报表按周汇总')
  })

  it('没有用户发言 = 不用跑（返回 null）', () => {
    expect(buildDistillPrompt([assistant('开场白')])).toBeNull()
    expect(buildDistillPrompt([])).toBeNull()
  })

  it('只取最近的一段（有字符上限，从尾部往回凑）', () => {
    const many = Array.from({ length: 60 }, (_, i) => user(`第${i}句：${'细节'.repeat(80)}`))
    const prompt = buildDistillPrompt(many) ?? ''
    expect(prompt.length).toBeLessThan(7000)
    expect(prompt).toContain('第59句')
    expect(prompt).not.toContain('第0句：')
  })
})

describe('parseDistilled —— 容错到底，认不出就空', () => {
  it('纯 JSON 数组', () => {
    expect(parseDistilled('["金额单位用万元","报表按周汇总"]')).toEqual([
      '金额单位用万元',
      '报表按周汇总',
    ])
  })

  it('包在 ```json 代码块里', () => {
    expect(parseDistilled('```json\n["甲","乙"]\n```')).toEqual(['甲', '乙'])
  })

  it('对象形状 {"memories": [...]}', () => {
    expect(parseDistilled('{"memories":["甲"]}')).toEqual(['甲'])
  })

  it('前后带解释文字', () => {
    expect(parseDistilled('我觉得可以记这些：["甲","乙"] 以上。')).toEqual(['甲', '乙'])
  })

  it('每行一条的偷懒输出', () => {
    expect(parseDistilled('- 金额单位用万元\n- 报表按周汇总')).toEqual([
      '金额单位用万元',
      '报表按周汇总',
    ])
  })

  it('空 / 胡话 → 空数组（宁可少记）', () => {
    expect(parseDistilled('')).toEqual([])
    expect(parseDistilled('没有值得记的')).toEqual([])
  })
})

describe('filterDistilled —— 去重、限量、限长', () => {
  it('丢掉与已有记忆逐字相同的', () => {
    expect(filterDistilled(['报表按周汇总'], [memory('报表按周汇总')])).toEqual([])
  })

  it('忽略空白差异', () => {
    expect(filterDistilled(['报表  按周汇总'], [memory('报表 按周汇总')])).toEqual([])
  })

  it('自己重复的只留一条，最多 MAX_DISTILLED 条', () => {
    const out = filterDistilled(['甲', '甲', '乙', '丙', '丁'])
    expect(out).toEqual(['甲', '乙', '丙'])
    expect(out).toHaveLength(MAX_DISTILLED)
  })

  it('超长的丢掉（一条记忆不该是一段话）', () => {
    expect(filterDistilled(['长'.repeat(MAX_DISTILLED_CHARS + 1)])).toEqual([])
  })
})

describe('distillMemories —— 问模型、解析、过滤；失败静默', () => {
  it('正常一轮', async () => {
    const ask = vi.fn().mockResolvedValue('["金额单位用万元"]')
    const result = await distillMemories({ messages: [user('金额都用万元吧')], ask })
    expect(result.memories).toEqual(['金额单位用万元'])
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('模型报错 = 空结果，不抛（后台任务不该影响这一轮）', async () => {
    const ask = vi.fn().mockRejectedValue(new Error('429'))
    await expect(distillMemories({ messages: [user('甲')], ask })).resolves.toEqual({
      memories: [],
      raw: '',
    })
  })

  it('没有用户发言就不问（省一次调用）', async () => {
    const ask = vi.fn()
    await distillMemories({ messages: [assistant('嗯')], ask })
    expect(ask).not.toHaveBeenCalled()
  })
})

describe('节流：攒够轮数才跑', () => {
  const turns = (n: number) =>
    Array.from({ length: n }, (_, i) => [user(`第${i}问`), assistant('答')]).flat()

  it('不够轮数不跑', () => {
    expect(shouldDistill(turns(DISTILL_EVERY_USER_TURNS - 1))).toBe(false)
  })

  it('够轮数就跑；跑过之后同一段不再跑', () => {
    const messages = turns(DISTILL_EVERY_USER_TURNS)
    expect(shouldDistill(messages)).toBe(true)
    markDistilled(messages)
    expect(shouldDistill(messages)).toBe(false)
    // 又攒够一轮，才再跑
    expect(shouldDistill(turns(DISTILL_EVERY_USER_TURNS * 2))).toBe(true)
  })

  it('空对话不跑', () => {
    expect(shouldDistill([])).toBe(false)
  })
})
