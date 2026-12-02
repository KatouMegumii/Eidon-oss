import { describe, expect, it } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import {
  dedupeRefs,
  formatRefs,
  lastUserRefs,
  MAX_REFS,
  messageRefs,
  refLabel,
  REFS_FIELD,
  type AgentRef,
} from './refs'

const dataset = (over: Partial<Extract<AgentRef, { kind: 'dataset' }>> = {}): AgentRef => ({
  kind: 'dataset',
  id: 'd1',
  name: '订单数据',
  versionId: 'v3',
  ...over,
})

const page = (over: Partial<Extract<AgentRef, { kind: 'page' }>> = {}): AgentRef => ({
  kind: 'page',
  id: 'pg1',
  name: '月度看板',
  projectId: 'p1',
  ...over,
})

const user = (refs?: unknown, text = '把这个整理一下'): AgentMessage =>
  ({
    role: 'user',
    content: text,
    timestamp: 1,
    ...(refs === undefined ? {} : { [REFS_FIELD]: refs }),
  }) as AgentMessage

const assistant = (text: string): AgentMessage =>
  ({ role: 'assistant', content: [{ type: 'text', text }], timestamp: 2 }) as never

describe('messageRefs —— 从消息上读引用，坏数据当没有', () => {
  it('读得回数据集与页面', () => {
    expect(messageRefs(user([dataset(), page()]))).toEqual([dataset(), page()])
  })

  it('老消息没有这个字段 = 没有引用', () => {
    expect(messageRefs(user())).toEqual([])
  })

  it('认不出的形状丢掉，不猜', () => {
    const bad = [{ kind: 'file', id: 'f1', name: 'x' }, { id: 'no-kind', name: 'x' }, null, 42]
    expect(messageRefs(user(bad))).toEqual([])
    expect(messageRefs(user([dataset(), 'nope', { kind: 'page', id: 3, name: 'x' }]))).toEqual([
      dataset(),
    ])
  })

  it('一次最多带 MAX_REFS 条', () => {
    const many = Array.from({ length: MAX_REFS + 3 }, (_, i) => dataset({ id: `d${i}` }))
    expect(messageRefs(user(many))).toHaveLength(MAX_REFS)
  })
})

describe('lastUserRefs —— 只认这一轮', () => {
  it('读到最新一条用户消息的引用', () => {
    expect(lastUserRefs([user([dataset()]), assistant('好'), user([page()])])).toEqual([page()])
  })

  it('这一轮没 @ 就是没有 —— 上一轮的引用不会赖着不走', () => {
    expect(lastUserRefs([user([dataset()]), assistant('好'), user()])).toEqual([])
  })

  it('还没有用户消息时返回空', () => {
    expect(lastUserRefs([])).toEqual([])
    expect(lastUserRefs([assistant('引言')])).toEqual([])
  })
})

describe('formatRefs —— 给模型的 id 清单', () => {
  it('数据集带 dataset_id，并说明用户看的是哪一版', () => {
    const block = formatRefs([dataset()]) ?? ''
    expect(block).toContain('@ 引用')
    expect(block).toContain('数据集「订单数据」')
    expect(block).toContain('dataset_id=d1')
    expect(block).toContain('v3')
  })

  it('页面带 page_id 与所属项目', () => {
    const block = formatRefs([page()]) ?? ''
    expect(block).toContain('页面「月度看板」')
    expect(block).toContain('page_id=pg1')
    expect(block).toContain('项目 p1')
  })

  it('没有引用就不花 token（返回 null）', () => {
    expect(formatRefs([])).toBeNull()
  })

  it('重复引用只写一条', () => {
    const block = formatRefs([dataset(), dataset()]) ?? ''
    expect(block.match(/dataset_id=d1/g)).toHaveLength(1)
    expect(dedupeRefs([dataset(), dataset({ name: '别名' })])).toEqual([dataset()])
  })

  it('标签统一是 `@名字`', () => {
    expect(refLabel(dataset())).toBe('@订单数据')
  })
})
