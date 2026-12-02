import { describe, it, expect } from 'vitest'
import { defaultAlias, resolveAliases, uniqueAlias } from './modelAliases'

const src = (versionId: string, datasetName: string) => ({
  versionId,
  datasetName,
  versionLabel: 'v1',
})

describe('默认别名', () => {
  it('取数据集名原样（中文可直接当表名）', () => {
    expect(defaultAlias('订单明细')).toBe('订单明细')
  })

  it('清掉后端会拒绝的字符，空白折成下划线', () => {
    expect(defaultAlias('订单 明细')).toBe('订单_明细')
    expect(defaultAlias('a.b(c);d')).toBe('abcd')
    expect(defaultAlias('   ')).toBe('来源')
  })

  it('同名加后缀（大小写不敏感）', () => {
    expect(uniqueAlias('订单明细', [])).toBe('订单明细')
    expect(uniqueAlias('订单明细', ['订单明细'])).toBe('订单明细_2')
    expect(uniqueAlias('Orders', ['orders'])).toBe('Orders_2')
  })
})

describe('resolveAliases', () => {
  it('shown 与 effective 分开：正在清空时输入框留空，SQL 用默认名', () => {
    const ordered = [src('v1', '订单明细'), src('w1', '会员明细')]
    const { shown, effective } = resolveAliases(ordered, { v1: '' })
    expect(shown).toEqual(['', '会员明细'])
    // 空值不会变成 SQL 里的空表名
    expect(effective).toEqual(['订单明细', '会员明细'])
  })

  it('用户改过的名字按版本 id 记，调换顺序不会丢', () => {
    const ordered = [src('w1', '会员明细'), src('v1', '订单明细')]
    const { effective } = resolveAliases(ordered, { v1: 'orders' })
    expect(effective).toEqual(['会员明细', 'orders'])
  })
})
