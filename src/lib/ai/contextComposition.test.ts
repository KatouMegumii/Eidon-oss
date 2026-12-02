import { describe, it, expect } from 'vitest'
import {
  estimateRequestComposition,
  estimateTokens,
  estimateValueTokens,
  fromContextCompositionDto,
  toContextCompositionDto,
} from './contextComposition'

describe('上下文构成估算（照 DSH 的 heuristic contextBreakdown）', () => {
  it('CJK 按 1 字符 1 token，其余按 4 字符 1 token', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('你好世界')).toBe(4)
    expect(estimateTokens('hello world')).toBe(3) // 11 / 4 → 3
    expect(estimateTokens('你好 world')).toBe(4) // 2 + ceil(6/4)
  })

  it('图片不按 base64 算：一张图一个固定估值', () => {
    const image = { type: 'image', source: { type: 'base64', data: 'A'.repeat(500_000) } }
    expect(estimateValueTokens(image)).toBe(1_600)
    expect(estimateValueTokens([image, image])).toBe(3_200)
  })

  it('从请求体折出 system / tools / messages 三块', () => {
    const composition = estimateRequestComposition({
      system: '你是助手',
      tools: [{ name: 'read', description: 'read a file' }],
      messages: [{ role: 'user', content: '看一下这个数据集' }],
    })
    expect(composition).not.toBeNull()
    expect(composition!.systemTokens).toBe(4)
    expect(composition!.toolsTokens).toBeGreaterThan(0)
    expect(composition!.messageTokens).toBeGreaterThan(0)
  })

  it('落库形状往返：camel ↔ snake；坏数据当没有', () => {
    const composition = { systemTokens: 1_400, toolsTokens: 7_100, messageTokens: 258_000 }
    const dto = toContextCompositionDto(composition)
    expect(dto).toEqual({
      system_tokens: 1_400,
      tools_tokens: 7_100,
      message_tokens: 258_000,
    })
    expect(fromContextCompositionDto(dto)).toEqual(composition)
    expect(toContextCompositionDto(null)).toBeNull()
    expect(fromContextCompositionDto(null)).toBeNull()
    expect(fromContextCompositionDto({ system_tokens: 1 } as never)).toBeNull()
  })

  it('坏 payload / 全空 → null', () => {
    expect(estimateRequestComposition(null)).toBeNull()
    expect(estimateRequestComposition('x')).toBeNull()
    expect(estimateRequestComposition({ system: '', tools: [], messages: [] })).toBeNull()
  })
})
