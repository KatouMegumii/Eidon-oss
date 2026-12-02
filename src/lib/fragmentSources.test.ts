import { describe, expect, it } from 'vitest'
import {
  NO_ORIGIN,
  splitFieldRef,
  SQL_HANDWRITTEN,
  fragmentCount,
  formatRefs,
  isFieldFragment,
  refsInExpression,
  summarizeField,
  summarizeFilter,
} from './fragmentSources'
import type { Fragment } from './joinBuilder'

const sources = [{ alias: '订单明细' }, { alias: '会员明细' }]

describe('refsInExpression：表达式引用到的来源字段', () => {
  it('表别名（a/b/c）还原成来源别名——派生列的表达式就是按表名写的', () => {
    expect(refsInExpression('a."gmv" * 0.8', sources)).toEqual(['订单明细.gmv'])
    expect(refsInExpression('b."城市"', sources)).toEqual(['会员明细.城市'])
    // 不带引号的裸限定名也认
    expect(refsInExpression('a.gmv + b.city', sources)).toEqual(['订单明细.gmv', '会员明细.city'])
  })

  it('来源别名怎么写就怎么认（两种写法指向同一份来源）', () => {
    expect(refsInExpression('"订单明细"."金额" + "会员明细"."金额"', sources)).toEqual([
      '订单明细.金额',
      '会员明细.金额',
    ])
    expect(refsInExpression('订单明细.金额', sources)).toEqual(['订单明细.金额'])
  })

  it('同一列出现多次只算一次，顺序按出现顺序', () => {
    expect(refsInExpression('a."gmv" + a."gmv" - b."城市"', sources)).toEqual([
      '订单明细.gmv',
      '会员明细.城市',
    ])
  })

  it('没有限定名 / 限定名不是来源的 / 常量：一律不猜', () => {
    expect(refsInExpression('gmv * 0.8', sources)).toEqual([])
    expect(refsInExpression('x."gmv"', sources)).toEqual([])
    expect(refsInExpression('1 + 2', sources)).toEqual([])
    expect(refsInExpression('', sources)).toEqual([])
  })

  it('注释与字符串里的点号不算引用', () => {
    expect(refsInExpression('a."gmv" -- b."城市"\\n', sources)).toEqual(['订单明细.gmv'])
    expect(refsInExpression('\'a."gmv"\'', sources)).toEqual([])
  })
})

describe('summarizeField / summarizeFilter：列表里那一行读得懂的部分', () => {
  it('改类型：名称列写列名，来源写哪张表（与右边「输出字段」同一种读法）', () => {
    const got = summarizeField({ kind: 'cast', field: '订单明细.gmv', target: 'INTEGER' }, sources)
    expect(got).toEqual({
      title: 'gmv',
      ref: '订单明细.gmv',
      detail: '→ 整数',
      refs: ['订单明细.gmv'],
      // 「就地改类型」由左边的种类徽章说；来源列回答的是"哪张表的字段"
      origin: '订单明细',
      incomplete: false,
    })
  })

  it('改类型没选字段 = 不完整（不会生效，界面要标）', () => {
    const got = summarizeField({ kind: 'cast', field: '', target: 'DATE' }, sources)
    expect(got.title).toBe('还没选字段')
    expect(got.incomplete).toBe(true)
  })

  it('公式：没起名字就写「未命名」，来源 = 表达式引用到的列', () => {
    expect(
      summarizeField({ kind: 'derive', name: '', expression: 'a."gmv" * 2' }, sources),
    ).toEqual({
      title: '未命名',
      ref: '',
      detail: '= a."gmv" * 2',
      refs: ['订单明细.gmv'],
      origin: '订单明细.gmv',
      incomplete: true,
    })
    expect(
      summarizeField({ kind: 'derive', name: '两倍gmv', expression: 'a."gmv" * 2' }, sources)
        .incomplete,
    ).toBe(false)
    expect(summarizeField({ kind: 'derive', name: '常量', expression: '1' }, sources).refs).toEqual(
      [],
    )
    // 表达式引用不到任何来源字段 → 「来源」写 `—`（不装成有来源）
    expect(summarizeField({ kind: 'derive', name: '常量', expression: '1' }, sources).origin).toBe(
      '—',
    )
    // 表达式空着时连"—"都不写，免得像是"已经查过了"
    expect(summarizeField({ kind: 'derive', name: 'x', expression: '' }, sources).origin).toBe('—')
  })

  it('筛选：名称列写列名、来源写哪张表（不是"不产生新列"）；`为空` 不用填值', () => {
    expect(
      summarizeFilter({ kind: 'filter', field: '订单明细.gmv', op: '>', value: '100' }),
    ).toEqual({
      field: 'gmv',
      origin: '订单明细',
      ref: '订单明细.gmv',
      opLabel: '大于',
      value: '100',
      needsValue: true,
      incomplete: false,
    })
    expect(
      summarizeFilter({ kind: 'filter', field: '订单明细.gmv', op: 'is null', value: '' })
        .incomplete,
    ).toBe(false)
    expect(
      summarizeFilter({ kind: 'filter', field: '订单明细.gmv', op: '=', value: '' }).incomplete,
    ).toBe(true)
    expect(summarizeFilter({ kind: 'filter', field: '', op: '=', value: '1' })).toMatchObject({
      field: '还没选字段',
      origin: '—',
      incomplete: true,
    })
    // 没写点的怪字段：列名照写、来源留 `—`（不猜是哪张表）
    expect(summarizeFilter({ kind: 'filter', field: 'gmv', op: '=', value: '1' }).origin).toBe('—')
  })

  it('splitFieldRef：拆不出点就原样当列名（不装）', () => {
    expect(splitFieldRef('订单明细.gmv')).toEqual({ column: 'gmv', table: '订单明细' })
    expect(splitFieldRef('gmv')).toEqual({ column: 'gmv', table: '' })
    expect(splitFieldRef('')).toEqual({ column: '', table: '' })
  })
})

describe('来源列与数量的小工具', () => {
  it('没有来源字段就写「—」，不装成有来源；手写 SQL 那一档有固定说法', () => {
    expect(formatRefs([])).toBe(NO_ORIGIN)
    expect(formatRefs(['订单明细.gmv', '会员明细.城市'])).toBe('订单明细.gmv、会员明细.城市')
    expect(SQL_HANDWRITTEN).toBe('SQL 手写')
  })

  it('按类别数片段（页头那两枚按钮角上的数字）', () => {
    const fragments: Fragment[] = [
      { kind: 'filter', field: 'a.gmv', op: '>', value: '1' },
      { kind: 'filter', field: 'b.城市', op: '=', value: '上海' },
      { kind: 'cast', field: 'a.gmv', target: 'INTEGER' },
      { kind: 'derive', name: 'x', expression: '1' },
      { kind: 'dedup', fields: ['a.gmv'] },
    ]
    expect(fragmentCount(fragments, 'filter')).toBe(2)
    expect(fragmentCount(fragments, 'field')).toBe(2)
    expect(fragmentCount([], 'field')).toBe(0)
  })

  it('去重（dedup）不算「新建字段」：它改变行数，不再有创建入口', () => {
    expect(isFieldFragment({ kind: 'dedup', fields: ['a.gmv'] })).toBe(false)
    expect(isFieldFragment({ kind: 'cast', field: 'a.gmv', target: 'INTEGER' })).toBe(true)
  })
})
