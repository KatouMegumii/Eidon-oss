import { describe, it, expect } from 'vitest'
import {
  MAX_COL_WIDTH,
  MIN_COL_WIDTH,
  computeExpandWidth,
  estimateColumnWidth,
  textLen,
  textLenSmall,
} from './columnWidth'
import type { FieldProfile, SchemaField } from '../../lib/fileIngestApi'

/**
 * 列宽估算（2026-10-22 从 `DataVersionPreview` 抽出的纯函数）。
 *
 * 这些值决定"打开一张表时每列多宽"，用户抱怨过的两种形态都在这儿：
 * 名字被省略号截断（太窄）、右边空一大片（太宽）。原来它们**没有任何测试**。
 */
const field = (name: string, extra: Partial<SchemaField> = {}): SchemaField =>
  ({ name, dtype: 'Utf8', ...extra }) as SchemaField

const profileField = (over: Partial<FieldProfile> = {}): FieldProfile =>
  ({
    name: 'a',
    dtype: 'Utf8',
    null_count: 0,
    null_ratio: 0,
    distinct_count: 1,
    top_values: [],
    ...over,
  }) as FieldProfile

describe('textLen / textLenSmall', () => {
  it('中文按宽度字体算，ASCII 按半角算', () => {
    expect(textLen('abc')).toBe(24) // 3 × 8
    expect(textLen('月份')).toBe(26) // 2 × 13
    expect(textLenSmall('abc')).toBe(18) // 3 × 6
    expect(textLenSmall('月份')).toBe(20) // 2 × 10
  })
})

describe('estimateColumnWidth', () => {
  it('不窄于最小宽度', () => {
    expect(estimateColumnWidth('a')).toBeGreaterThanOrEqual(MIN_COL_WIDTH)
  })

  it('长字段名会撑宽（预留筛选/排序两枚状态按钮，避免省略号截断）', () => {
    const short = estimateColumnWidth('a')
    const long = estimateColumnWidth('percent_col_with_a_very_long_name')
    expect(long).toBeGreaterThan(short)
  })

  it('有 Profile 时把 min/max 那一行也算进去（直方图两端要完整显示）', () => {
    const plain = estimateColumnWidth('a')
    const withRange = estimateColumnWidth(
      'a',
      profileField({ min: '1000', max: '9999', null_count: 123456 }),
    )
    expect(withRange).toBeGreaterThan(plain)
  })

  it('永远不超过上限', () => {
    expect(estimateColumnWidth('x'.repeat(500))).toBeLessThanOrEqual(MAX_COL_WIDTH)
  })
})

describe('computeExpandWidth（双击 = max-content）', () => {
  it('比初始宽，且把枚举 Top 值与数据内容算进去', () => {
    const name = 'a'
    const base = estimateColumnWidth(name)
    const rows = [{ a: '一个很长很长很长很长的值' }]
    const expanded = computeExpandWidth(name, rows, field(name))
    expect(expanded).toBeGreaterThan(base)

    const withTop = computeExpandWidth(
      name,
      rows,
      field(name),
      profileField({ top_values: [{ value: '另一个也很长很长很长的值', count: 3 }] as never }),
    )
    expect(withTop).toBeGreaterThanOrEqual(expanded)
  })

  it('空值按「—」算，不炸', () => {
    expect(() => computeExpandWidth('a', [{ a: null }], field('a'))).not.toThrow()
  })
})
