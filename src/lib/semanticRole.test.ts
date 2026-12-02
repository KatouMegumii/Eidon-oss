import { describe, it, expect } from 'vitest'
import { effectiveRole, groupByRole } from './semanticRole'

/**
 * 角色推断（2026-11-19）。
 *
 * 与 Rust `domain::dataset_field::effective_role` **必须逐条一致**（那边
 * `auto_role_follows_dtype` / `explicit_role_beats_dtype` 是同一组断言）。
 * 两边跑偏的后果是"数据集里显示维度、图表里却排进度量组"。
 */
describe('effectiveRole', () => {
  it('auto 按 dtype 推断：数值 → 度量，其余 → 维度', () => {
    for (const dtype of ['integer', 'decimal', 'float']) {
      expect(effectiveRole({ dtype, semantic_role: 'auto' })).toBe('measure')
    }
    for (const dtype of ['string', 'boolean', 'date', 'timestamp', 'json', 'unknown', '']) {
      expect(effectiveRole({ dtype, semantic_role: 'auto' })).toBe('dimension')
    }
  })

  it('没设过（undefined）等同 auto', () => {
    expect(effectiveRole({ dtype: 'decimal' })).toBe('measure')
    expect(effectiveRole({ dtype: 'string' })).toBe('dimension')
  })

  it('用户明确设的优先于 dtype', () => {
    // 年份编号存成整数，但用户说它是维度
    expect(effectiveRole({ dtype: 'integer', semantic_role: 'dimension' })).toBe('dimension')
    // 订单号是文本，但用户说它是度量（用计数聚合）
    expect(effectiveRole({ dtype: 'string', semantic_role: 'measure' })).toBe('measure')
  })
})

describe('groupByRole', () => {
  const at = (name: string, dtype: string, semantic_role?: 'auto' | 'dimension' | 'measure') => ({
    name,
    dtype,
    semantic_role,
  })

  it('维度在前、度量在后，各自保持原顺序', () => {
    const out = groupByRole([
      at('区域', 'string'),
      at('GMV', 'decimal'),
      at('渠道', 'string'),
      at('订单数', 'integer'),
    ])
    expect(out.map((g) => g.label)).toEqual(['维度', '度量'])
    expect(out[0].fields.map((f) => f.name)).toEqual(['区域', '渠道'])
    expect(out[1].fields.map((f) => f.name)).toEqual(['GMV', '订单数'])
  })

  it('按角色分组而不是类型：文本的度量排在度量组', () => {
    const out = groupByRole([at('客户编号', 'string', 'measure'), at('区域', 'string')])
    expect(out.map((g) => g.role)).toEqual(['dimension', 'measure'])
    expect(out[1].fields.map((f) => f.name)).toEqual(['客户编号'])
  })

  it('空组不返回（只有度量时不出「维度」这个空标题）', () => {
    const only = groupByRole([at('GMV', 'decimal')])
    expect(only).toHaveLength(1)
    expect(only[0].role).toBe('measure')
    expect(groupByRole([])).toEqual([])
  })
})
