import { describe, it, expect } from 'vitest'
import { aggsFor, defaultAggOf } from './chartFieldOptions'

/**
 * 聚合的取值规则（2026-11-19）。
 *
 * 这两条与后端 `query_plan::aggregation_allowed` 是**同一套判据**：
 * `sum / avg` 要求数值，`count / count_distinct` 任何 dtype 都行，
 * `min / max` 数值、日期、字符串都行。跑偏的后果是"建出来就是红的图"。
 */
describe('defaultAggOf', () => {
  it('数值列默认合计，其余默认计数', () => {
    for (const dt of ['integer', 'decimal', 'float']) expect(defaultAggOf(dt)).toBe('sum')
    // 文本列给 `sum` 会被后端拒（NotAggregatable），所以默认必须是计数
    for (const dt of ['string', 'date', 'timestamp', 'boolean'])
      expect(defaultAggOf(dt)).toBe('count')
  })
})

describe('aggsFor', () => {
  it('数值列六档都有，合计在最前（最常用）', () => {
    expect(aggsFor('decimal').map((a) => a.value)).toEqual([
      'sum',
      'avg',
      'count',
      'count_distinct',
      'min',
      'max',
    ])
  })

  it('非数值列不给合计 / 均值，但保留计数 / 去重 / 最小 / 最大', () => {
    // 字符串的 min/max 按字典序，后端 `aggregation_allowed` 认
    expect(aggsFor('string').map((a) => a.value)).toEqual(['count', 'count_distinct', 'min', 'max'])
    expect(aggsFor('timestamp').map((a) => a.value)).not.toContain('sum')
  })

  it('选项都有中文标签（下拉里直接显示）', () => {
    for (const a of aggsFor('decimal')) expect(a.label.length).toBeGreaterThan(0)
  })
})
