import { describe, expect, it } from 'vitest'
import { applyMention, filterMentions, mentionQueryAt, type MentionCandidate } from './mentions'

const ds = (name: string, id = name): MentionCandidate => ({
  kind: 'dataset',
  id,
  name,
  versionId: 'v1',
})
const pg = (name: string, id = name): MentionCandidate => ({ kind: 'page', id, name })

describe('mentionQueryAt —— 光标处是不是在写一个 @', () => {
  it('行首 / 空格 / 中文之后都能触发', () => {
    expect(mentionQueryAt('@订', 2)).toEqual({ start: 0, end: 2, query: '订' })
    expect(mentionQueryAt('看下 @订', 5)).toEqual({ start: 3, end: 5, query: '订' })
    expect(mentionQueryAt('帮我@订', 4)).toEqual({ start: 2, end: 4, query: '订' })
  })

  it('刚敲下 @（还没查询词）也算', () => {
    expect(mentionQueryAt('@', 1)).toEqual({ start: 0, end: 1, query: '' })
  })

  it('邮箱 / 英文词中间不触发', () => {
    expect(mentionQueryAt('a@b', 3)).toBeNull()
    expect(mentionQueryAt('foo@bar.com', 11)).toBeNull()
  })

  it('末尾的空白表示这一提及已经写完（不再弹菜单）', () => {
    expect(mentionQueryAt('@订单数据 ', 6)).toBeNull()
    expect(mentionQueryAt('@订单数据 对齐', 8)).toEqual({
      start: 0,
      end: 8,
      query: '订单数据 对齐',
    })
  })

  it('光标在 @ 前面 / 没写 @ 时都没有', () => {
    expect(mentionQueryAt('@订单', 0)).toBeNull()
    expect(mentionQueryAt('订单数据', 4)).toBeNull()
  })

  it('以最后那个 @ 为准', () => {
    expect(mentionQueryAt('@甲 @乙', 5)).toEqual({ start: 3, end: 5, query: '乙' })
  })

  it('查询词里可以有空格（中文名字带空格）', () => {
    expect(mentionQueryAt('@2024 订单', 8)).toEqual({ start: 0, end: 8, query: '2024 订单' })
  })

  it('光标越界时夹回文本范围内', () => {
    expect(mentionQueryAt('@订', 99)).toEqual({ start: 0, end: 2, query: '订' })
  })
})

describe('filterMentions —— 前缀优先，其次包含', () => {
  const items = [ds('订单数据'), ds('广告订单'), pg('订单看板'), ds('用户表')]

  it('名字前缀排在最前', () => {
    // 同分（都是前缀）按名字排：看(kàn) < 数(shù)。
    expect(filterMentions(items, '订单').map((i) => i.name)).toEqual([
      '订单看板',
      '订单数据',
      '广告订单',
    ])
  })

  it('空查询列前几条（先让用户有的挑）', () => {
    expect(filterMentions(items, '')).toHaveLength(items.length)
  })

  it('按 id 前缀也能找到', () => {
    const byId = [ds('营业收入', 'ds_revenue'), ds('成本', 'ds_cost')]
    expect(filterMentions(byId, 'ds_rev').map((i) => i.name)).toEqual(['营业收入'])
  })

  it('有上限，且过滤不到就是空', () => {
    const many = Array.from({ length: 20 }, (_, i) => ds(`数据集${i}`))
    expect(filterMentions(many, '数据集')).toHaveLength(8)
    expect(filterMentions(items, '不存在')).toEqual([])
  })

  it('同分时顺序稳定（同名按 id）', () => {
    const same = [ds('同名', 'b'), ds('同名', 'a')]
    expect(filterMentions(same, '同').map((i) => i.id)).toEqual(['a', 'b'])
  })
})

describe('applyMention —— 替换成 @名字 + 空格', () => {
  it('替换查询词并把光标放到名字后面', () => {
    const text = '把 @订 对齐'
    const range = mentionQueryAt(text, 4)!
    const out = applyMention(text, range, ds('订单数据'))
    expect(out.text).toBe('把 @订单数据  对齐')
    expect(out.caret).toBe('把 @订单数据 '.length)
  })

  it('末尾没有查询词时就是插入', () => {
    const out = applyMention('看一下 @', { start: 4, end: 5, query: '' }, pg('月度看板'))
    expect(out.text).toBe('看一下 @月度看板 ')
  })
})
