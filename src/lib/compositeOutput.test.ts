import { describe, it, expect } from 'vitest'
import { customFieldsOf, outputFieldRows } from './compositeOutput'
import type { Fragment, VisualSource } from './joinBuilder'

const sources: VisualSource[] = [
  { alias: '主表', columns: ['区域', '金额'] },
  { alias: 'b表', columns: ['区域'] },
]

describe('compositeOutput.customFieldsOf', () => {
  it('只认 derive 片段，且名字/表达式都不能空', () => {
    const fragments: Fragment[] = [
      { id: '1', kind: 'derive', name: '毛利', expression: '主表.金额 - 1' },
      { id: '2', kind: 'derive', name: '  ', expression: '主表.金额' },
      { id: '3', kind: 'derive', name: '空表达式', expression: ' ' },
      { id: '4', kind: 'filter', name: '筛选A', expression: '' },
    ] as unknown as Fragment[]
    const out = customFieldsOf(fragments, sources)
    expect([...out.keys()]).toEqual(['毛利'])
    expect(out.get('毛利')?.expression).toBe('= 主表.金额 - 1')
    expect(out.get('毛利')?.refs).toContain('主表.金额')
  })
})

describe('compositeOutput.outputFieldRows', () => {
  const base = {
    previewColumns: [
      { name: '区域', dtype: 'string' },
      { name: '毛利', dtype: 'decimal' },
      { name: '说不清', dtype: 'string' },
    ],
    builtColumns: [
      { name: '区域', alias: '主表', column: '区域' },
      { name: '毛利', alias: '主表', column: '金额' },
    ],
    outputFields: [{ source: '区域', name: '区域' }],
    resolvedOrigins: { 说不清: { alias: '—', column: '区域' } },
    samples: { 区域: '华东' },
    customFields: customFieldsOf(
      [{ id: 'd', kind: 'derive', name: '毛利', expression: '主表.金额' }] as unknown as Fragment[],
      sources,
    ),
  }

  it('可视化这一支：来源按定义算（产物列 → 别名），派生列写「自定义字段」', () => {
    const rows = outputFieldRows({ mode: 'visual', alias: null, ...base })
    expect(rows.map((r) => [r.name, r.origin])).toEqual([
      ['区域', '主表'],
      ['毛利', '主表'], // 产物列有就写它的来源别名（优先于「自定义字段」）
      ['说不清', '—'], // 定义里没有、后端解析到别名的，按解析结果写
    ])
    expect(rows[0].originTitle).toBe('主表.区域')
  })

  it('可视化这一支：没解析到来源、也不是产物列 → 写「自定义字段」+ 表达式', () => {
    const rows = outputFieldRows({
      mode: 'visual',
      alias: null,
      ...base,
      builtColumns: [],
      resolvedOrigins: {},
    })
    const mao = rows.find((r) => r.name === '毛利')
    expect(mao?.origin).toBe('自定义字段')
    expect(mao?.originTitle).toBe('自定义字段：= 主表.金额')
  })

  it('选了一张表：普通列按来源过滤，自定义字段跟着它引用的那张表出现', () => {
    const onlyB = outputFieldRows({
      mode: 'visual',
      alias: 'b表',
      ...base,
      builtColumns: [],
      resolvedOrigins: {},
    })
    // 三个列：区域（无来源→自定义字段，但没引用 b表）不出现；毛利引用了主表 → 不出现；
    // 说不清 的解析别名是 `—` → 不出现。全部被过滤掉 → 空表（这正是"无字段"那一格）
    expect(onlyB).toEqual([])

    // 只看主表：`区域` 既不是产物列、也没有来源、更不是自定义字段 → 按来源过滤时不该出现；
    // 只有引用了主表的 `毛利` 留下（这条语义正是"右列只剩这张表的字段"）。
    const onlyMain = outputFieldRows({
      mode: 'visual',
      alias: '主表',
      ...base,
      builtColumns: [],
      resolvedOrigins: {},
    })
    expect(onlyMain.map((r) => r.name)).toEqual(['毛利'])
  })

  it('SQL 这一支：来源取后端解析结果，解析不到写「—」并说明', () => {
    const rows = outputFieldRows({ mode: 'sql', alias: null, ...base })
    expect(rows).toEqual([
      {
        source: '区域',
        name: '区域',
        dtype: 'string',
        sample: '华东',
        origin: '—',
        originTitle: '这一列不是直接来自某个来源',
      },
    ])
  })

  it('SQL 这一支：按来源别名过滤', () => {
    const rows = outputFieldRows({
      mode: 'sql',
      alias: '主表',
      ...base,
      resolvedOrigins: { 区域: { alias: '主表', column: '区域' } },
    })
    expect(rows.map((r) => r.origin)).toEqual(['主表'])
    expect(rows[0].originTitle).toBe('主表.区域')
  })
})
