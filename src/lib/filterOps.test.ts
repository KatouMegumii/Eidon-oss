import { describe, it, expect } from 'vitest'
import {
  WRANGLER_NUMERIC_OPS,
  WRANGLER_TEXT_OPS,
  WRANGLER_OP_LABELS,
  needsValueForOp,
  wranglerOpLabel,
  wranglerOpsFor,
} from './filterOps'

/**
 * 两处筛选下拉（导入预览的列头浮层 / 数据集详情页的筛选面板）共用这一份清单与**顺序**。
 * 原来各排一套：预览把「包含」放第一、详情页把「等于」放第一，同一个操作符位置不同。
 */
describe('filterOps —— 操作符清单与顺序（唯一一份）', () => {
  it('按列类型取清单，取的就是导出的那两个常量', () => {
    expect(wranglerOpsFor(true)).toBe(WRANGLER_NUMERIC_OPS)
    expect(wranglerOpsFor(false)).toBe(WRANGLER_TEXT_OPS)
  })

  it('顺序：等于/不等于在前，缺失类垫底（两处下拉逐项一致）', () => {
    expect(WRANGLER_NUMERIC_OPS.slice(0, 2)).toEqual(['equals', 'notequals'])
    expect(WRANGLER_TEXT_OPS.slice(0, 2)).toEqual(['equals', 'notequals'])
    for (const list of [WRANGLER_NUMERIC_OPS, WRANGLER_TEXT_OPS]) {
      expect(list.slice(-2)).toEqual(['missing', 'nonmissing'])
    }
  })

  it('数值列不给文本匹配，文本列不给数值比较（给了后端只会报错）', () => {
    for (const op of ['startswith', 'endswith', 'notcontains']) {
      expect(WRANGLER_NUMERIC_OPS).not.toContain(op)
    }
    for (const op of ['greater', 'greaterorequal', 'less', 'lessorequal']) {
      expect(WRANGLER_TEXT_OPS).not.toContain(op)
    }
    // 两套都保留「包含」：数值列按字符串包含在 Data Wrangler 里是允许的
    expect(WRANGLER_NUMERIC_OPS).toContain('contains')
    expect(WRANGLER_TEXT_OPS).toContain('contains')
  })

  it('每个操作符都有中文名（下拉里不会露出 equals 这种原文）', () => {
    const all = new Set([...WRANGLER_NUMERIC_OPS, ...WRANGLER_TEXT_OPS])
    for (const op of all) {
      expect(WRANGLER_OP_LABELS[op], `${op} 缺中文名`).toBeTruthy()
      expect(wranglerOpLabel(op)).not.toBe(op)
    }
  })

  it('没登记过的操作符原样返回（不要显示成 undefined）', () => {
    expect(wranglerOpLabel('some_future_op')).toBe('some_future_op')
  })

  it('缺失/为空类不需要值，其余都要（决定输入框收不收起来）', () => {
    expect(needsValueForOp('missing')).toBe(false)
    expect(needsValueForOp('nonmissing')).toBe(false)
    expect(needsValueForOp('empty')).toBe(false)
    expect(needsValueForOp('nonempty')).toBe(false)
    expect(needsValueForOp('equals')).toBe(true)
    expect(needsValueForOp('contains')).toBe(true)
    expect(needsValueForOp(null)).toBe(false)
  })
})
