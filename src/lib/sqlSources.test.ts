import { describe, expect, it } from 'vitest'
import {
  indexSourceNames,
  outerSelectIsStar,
  outerSelectItems,
  resolveSqlDeclaration,
  sqlDerivedColumns,
  tableNamesInSql,
} from './sqlSources'
import type { ModelSourceOption } from './modelApi'

const sources: ModelSourceOption[] = [
  { versionId: 'v1', datasetName: '订单明细', versionLabel: 'v1' },
  { versionId: 'v3', datasetName: '订单明细', versionLabel: 'v3' },
  { versionId: 'w1', datasetName: '门店', versionLabel: 'v1' },
  { versionId: 'x1', datasetName: 'Order Detail', versionLabel: 'v1' },
]

describe('tableNamesInSql', () => {
  it('扫 FROM / JOIN（含 left join、换行、别名）', () => {
    expect(tableNamesInSql('SELECT * FROM 订单明细')).toEqual(['订单明细'])
    expect(tableNamesInSql('select * from a left join b on a.id = b.id')).toEqual(['a', 'b'])
    expect(
      tableNamesInSql('SELECT *\nFROM\n  订单明细 t\nJOIN 门店 s ON t.store_id = s.store_id'),
    ).toEqual(['订单明细', '门店'])
  })

  it('认带引号的表名，去掉引号本身', () => {
    expect(tableNamesInSql('SELECT * FROM "订单明细"')).toEqual(['订单明细'])
    expect(tableNamesInSql('SELECT * FROM `订单明细`')).toEqual(['订单明细'])
    expect(tableNamesInSql('SELECT * FROM [订单明细]')).toEqual(['订单明细'])
  })

  it('子查询与表函数不算表名', () => {
    expect(tableNamesInSql('SELECT * FROM (SELECT 1) t')).toEqual([])
    expect(tableNamesInSql("SELECT * FROM read_parquet('x.parquet')")).toEqual([])
    expect(tableNamesInSql('SELECT * FROM generate_series(1, 10)')).toEqual([])
  })

  it('注释与字符串里的 from 不算表名', () => {
    expect(tableNamesInSql('-- FROM 订单明细\nSELECT 1')).toEqual([])
    expect(tableNamesInSql('/* FROM 订单明细 */ SELECT 1')).toEqual([])
    expect(tableNamesInSql("SELECT * FROM 门店 WHERE city = 'from 订单明细'")).toEqual(['门店'])
    expect(tableNamesInSql("SELECT 'it''s from x' AS s")).toEqual([])
  })

  it('同一个表出现多次只报一次，并保持出现顺序', () => {
    expect(tableNamesInSql('SELECT * FROM b JOIN a ON 1=1 JOIN b ON 2=2')).toEqual(['b', 'a'])
  })
})

describe('resolveSqlDeclaration', () => {
  it('裸名 → 该数据集**最新的 ready 版本**', () => {
    const d = resolveSqlDeclaration('SELECT * FROM 订单明细', sources)
    expect(d.refs).toEqual([{ versionId: 'v3', alias: '订单明细' }])
    expect(d.unknown).toEqual([])
  })

  it('`名字_vN` → 指定版本（写哪个版本就是哪个版本）', () => {
    const d = resolveSqlDeclaration('SELECT * FROM 订单明细_v1', sources)
    expect(d.refs).toEqual([{ versionId: 'v1', alias: '订单明细_v1' }])
  })

  it('视图名 = 用户敲的名字原样（大小写不改成别的）', () => {
    const d = resolveSqlDeclaration('SELECT * FROM order_detail', sources)
    expect(d.refs).toEqual([{ versionId: 'x1', alias: 'order_detail' }])
  })

  it('认不出名字就如实报出来，不算来源', () => {
    const d = resolveSqlDeclaration('SELECT * FROM 订单明细 JOIN 不存在的表 ON 1=1', sources)
    expect(d.refs).toEqual([{ versionId: 'v3', alias: '订单明细' }])
    expect(d.unknown).toEqual(['不存在的表'])
  })

  it('用户在界面上改过的别名也认（先改名字、再切到 SQL 里用）', () => {
    const d = resolveSqlDeclaration('SELECT * FROM 我的订单', sources, { v1: '我的订单' })
    expect(d.refs).toEqual([{ versionId: 'v1', alias: '我的订单' }])
  })

  it('顺序 = 在 SQL 里出现的顺序（同一版本只声明一次）', () => {
    const d = resolveSqlDeclaration('SELECT * FROM 门店 JOIN 订单明细_v1 ON 1=1', sources)
    expect(d.refs.map((r) => r.versionId)).toEqual(['w1', 'v1'])
  })

  it('没引用任何表时不给来源', () => {
    expect(resolveSqlDeclaration('SELECT 1', sources)).toEqual({
      refs: [],
      unknown: [],
      tableNames: [],
    })
  })
})

describe('indexSourceNames（补全 / 插入表名）', () => {
  it('多版本：最新的用裸名，其余带 _vN；顺序与来源一致', () => {
    expect(indexSourceNames(sources)).toEqual([
      { versionId: 'v1', name: '订单明细_v1', label: '订单明细 · v1', isBare: false },
      { versionId: 'v3', name: '订单明细', label: '订单明细 · v3', isBare: true },
      { versionId: 'w1', name: '门店', label: '门店 · v1', isBare: true },
      { versionId: 'x1', name: 'Order_Detail', label: 'Order Detail · v1', isBare: true },
    ])
  })
})

describe('outerSelectIsStar：选择列表是不是纯星号', () => {
  it('纯星号（含带限定名、多个、DISTINCT）算', () => {
    expect(outerSelectIsStar('select * from "销售明细"')).toBe(true)
    expect(outerSelectIsStar('SELECT ALL * FROM 订单明细')).toBe(true)
    expect(outerSelectIsStar('SELECT a.*, b.* FROM 订单明细 a JOIN 会员明细 b ON 1=1')).toBe(true)
    expect(outerSelectIsStar('SELECT "订 单".* FROM "订 单"')).toBe(true)
    // 只看"选择列表是不是星号"这一件事：残缺 SQL（没有表）列表仍然是 `*`。
    // 真兜底还要看"有没有声明来源 + 唯一命中"，见向导里的 resolvedOrigins。
    expect(outerSelectIsStar('SELECT * FROM')).toBe(true)
  })

  it('有列级引用/表达式/函数就一律不算（那些列是算出来的，不是"直接来自某张表"）', () => {
    expect(outerSelectIsStar('SELECT 站点 FROM 订单明细')).toBe(false)
    expect(outerSelectIsStar('SELECT a.*, b.gmv FROM 订单明细 a JOIN 会员明细 b ON 1=1')).toBe(
      false,
    )
    expect(outerSelectIsStar('SELECT count(*) FROM 订单明细')).toBe(false)
    expect(outerSelectIsStar('')).toBe(false)
  })

  it('注释与字符串里的 from/* 不算数', () => {
    expect(outerSelectIsStar('-- select * from x\nSELECT 站点 FROM 订单明细')).toBe(false)
    expect(outerSelectIsStar("SELECT 'from *' FROM 订单明细")).toBe(false)
  })
})

describe('sqlDerivedColumns：手写 SQL 里的派生列（「新建字段」列表右侧那一块）', () => {
  it('算了东西的列才算派生（四则 / 函数 / 聚合 / 字面量）', () => {
    expect(sqlDerivedColumns('SELECT a.x * 2 AS y FROM t')).toEqual([
      { name: 'y', expression: 'a.x * 2' },
    ])
    expect(sqlDerivedColumns('SELECT count(*) AS n, upper(a.name) AS up FROM t')).toEqual([
      { name: 'n', expression: 'count(*)' },
      { name: 'up', expression: 'upper(a.name)' },
    ])
    expect(sqlDerivedColumns("SELECT '待定' AS status FROM t")).toEqual([
      { name: 'status', expression: "'待定'" },
    ])
  })

  it('改名/透传不算派生（列还是那一列，只是换了名字）', () => {
    expect(sqlDerivedColumns('SELECT a.x AS y FROM t')).toEqual([])
    expect(sqlDerivedColumns('SELECT "订 单"."金额" AS 金额 FROM "订 单"')).toEqual([])
    expect(sqlDerivedColumns('SELECT x AS x FROM t')).toEqual([])
  })

  it('星号、没写 AS、没有 select 的都一个不算（不猜）', () => {
    expect(sqlDerivedColumns('SELECT * FROM t')).toEqual([])
    expect(sqlDerivedColumns('SELECT a.*, b.* FROM t a JOIN u b ON true')).toEqual([])
    expect(sqlDerivedColumns('SELECT a.x + 1 FROM t')).toEqual([])
    expect(sqlDerivedColumns('')).toEqual([])
    expect(sqlDerivedColumns('VALUES (1)')).toEqual([])
  })

  it('括号与字符串里的逗号不切项，子查询里的 select 不当最外层', () => {
    expect(outerSelectItems("SELECT coalesce(a.x, 0) AS v, 'x,y' AS lit FROM t")).toEqual([
      'coalesce(a.x, 0) AS v',
      "'x,y' AS lit",
    ])
    expect(outerSelectItems('WITH c AS (SELECT 1 AS z FROM t) SELECT z * 2 AS k FROM c')).toEqual([
      'z * 2 AS k',
    ])
  })

  it('DISTINCT / ALL 只是修饰；注释不参与（等长抹掉，不影响切项）', () => {
    expect(sqlDerivedColumns('SELECT DISTINCT a.x + 1 AS k FROM t')).toEqual([
      { name: 'k', expression: 'a.x + 1' },
    ])
    expect(sqlDerivedColumns('SELECT /* 备注, 带逗号 */ a.x + 1 AS k FROM t')).toEqual([
      { name: 'k', expression: 'a.x + 1' },
    ])
    expect(sqlDerivedColumns('-- SELECT * AS x\nSELECT a.x * 2 AS y FROM t')).toEqual([
      { name: 'y', expression: 'a.x * 2' },
    ])
  })
})
