import { describe, it, expect } from 'vitest'
import {
  buildSql,
  defaultJoin,
  splitRef,
  tableAlias,
  valueLiteral,
  stringLiteral,
  JOIN_TYPES,
  FILTER_OPS,
  CAST_TARGETS,
  type Fragment,
  joinPlan,
  type JoinMap,
  type VisualSource,
} from './joinBuilder'

const orders: VisualSource = { alias: '订单明细', columns: ['站点', 'gmv', '会员ID'] }
const members: VisualSource = { alias: '会员明细', columns: ['会员ID', '城市', '站点'] }

describe('可视化关联 · 生成 SQL', () => {
  it('两个来源：主表在前、JOIN 在后，条件是「别名.列」映射成表别名', () => {
    const joins: JoinMap = {
      会员明细: {
        type: 'LEFT',
        conditions: [{ left: '订单明细.会员ID', op: '=', right: '会员明细.会员ID' }],
      },
    }
    const got = buildSql([orders, members], joins)

    expect(got.sql).toBe(
      [
        'SELECT',
        '  a."站点",',
        '  a."gmv",',
        '  a."会员ID",',
        '  b."城市"',
        'FROM "订单明细" a',
        'LEFT JOIN "会员明细" b',
        '  ON a."会员ID" = b."会员ID"',
        '',
      ].join('\n'),
    )
    // 会员明细的「站点」「会员ID」都与主表同名、又没起名字 → 都不加入，但要**如实报出来**
    // （生成里只剩 b."城市"，上面那条 SQL 断言已经钉住了这点）
    expect(got.conflicts).toEqual([
      { alias: '会员明细', column: '会员ID', name: '会员ID', conflictWith: '会员ID' },
      { alias: '会员明细', column: '站点', name: '站点', conflictWith: '站点' },
    ])
    expect(got.missingConditions).toEqual([])
  })

  it('重名判断不分大小写（DuckDB 的标识符比较也不分）', () => {
    const a: VisualSource = { alias: 'a表', columns: ['Site'] }
    const b: VisualSource = { alias: 'b表', columns: ['site', 'other'] }
    const got = buildSql([a, b], {
      b表: { type: 'INNER', conditions: [{ left: 'a表.Site', op: '=', right: 'b表.site' }] },
    })
    expect(got.sql).toContain('b."other"')
    // 只断言产物列：`site` 作为连接键当然还会出现在 ON 里
    const select = got.sql.slice(0, got.sql.indexOf('FROM'))
    expect(select).not.toContain('b."site"')
    expect(got.conflicts).toHaveLength(1)
  })

  it('三份来源就是星形：每条线的 ON 都引用主表 a（左表是固定的）', () => {
    const a: VisualSource = { alias: '复合数据集测试', columns: ['订单ID', '区域'] }
    const b: VisualSource = { alias: '销售明细', columns: ['会员ID', '区域'] }
    const c: VisualSource = { alias: '门店流水', columns: ['城市', '区域', '会员ID'] }
    const joins: JoinMap = {
      销售明细: {
        type: 'LEFT',
        conditions: [{ left: '复合数据集测试.区域', op: '=', right: '销售明细.区域' }],
      },
      门店流水: {
        type: 'LEFT',
        conditions: [{ left: '复合数据集测试.区域', op: '=', right: '门店流水.区域' }],
      },
    }
    const got = buildSql([a, b, c], joins)

    expect(got.sql).toBe(
      [
        'SELECT',
        '  a."订单ID",',
        '  a."区域",',
        '  b."会员ID",',
        // C 的「会员ID」与 B 的**同名**、又没起名字 → 它不进产物（不猜名字，界面把那一行标红）
        '  c."城市"',
        'FROM "复合数据集测试" a',
        'LEFT JOIN "销售明细" b',
        '  ON a."区域" = b."区域"',
        'LEFT JOIN "门店流水" c',
        '  ON a."区域" = c."区域"',
        '',
      ].join('\n'),
    )

    // 形状：主表 + 其余每一份来源各一条线（都在第 1 层——星形没有第二层）
    const plan = joinPlan([a, b, c], joins)
    expect(plan.root?.alias).toBe('复合数据集测试')
    expect(plan.order.map((p) => p.source.alias)).toEqual(['销售明细', '门店流水'])
    expect(plan.order.map((p) => p.depth)).toEqual([1, 1])
  })

  it('三份来源都挂主表：第二条线也写成 a（不是"上一张表"），连接方式各算各的', () => {
    const cities: VisualSource = { alias: '城市码', columns: ['城市', '省份'] }
    const joins: JoinMap = {
      会员明细: {
        type: 'LEFT',
        conditions: [{ left: '订单明细.会员ID', op: '=', right: '会员明细.会员ID' }],
      },
      城市码: {
        type: 'INNER',
        conditions: [{ left: '订单明细.站点', op: '=', right: '城市码.城市' }],
      },
    }
    const got = buildSql([orders, members, cities], joins)
    expect(got.sql).toContain('FROM "订单明细" a')
    expect(got.sql).toContain('LEFT JOIN "会员明细" b')
    expect(got.sql).toContain('INNER JOIN "城市码" c')
    expect(got.sql).toContain('a."会员ID" = b."会员ID"')
    // 第三条线的左端还是主表 a（链式写法 `b."城市" = c."城市"` 在这里已经表达不出来）
    expect(got.sql).toContain('a."站点" = c."城市"')
  })

  it('一条关联可以有多个条件，AND 连接', () => {
    const joins: JoinMap = {
      会员明细: {
        type: 'FULL',
        conditions: [
          { left: '订单明细.站点', op: '=', right: '会员明细.站点' },
          { left: '订单明细.会员ID', op: '=', right: '会员明细.会员ID' },
        ],
      },
    }
    const got = buildSql([orders, members], joins)
    expect(got.sql).toContain('FULL OUTER JOIN "会员明细" b')
    expect(got.sql).toContain('  ON a."站点" = b."站点"\n  AND a."会员ID" = b."会员ID"')
    // 主表先列出「站点」，所以后面那个同名条件仍能引用它（条件不受"跳过列"影响）
    expect(got.sql).toContain('a."站点" = b."站点"')
  })

  it('还没设条件的线**不进 FROM**：那份来源的列也不进产物（用户："他都没有链接，为什么会先报字段的错"）', () => {
    const got = buildSql([orders, members], {
      会员明细: { type: 'LEFT', conditions: [] },
    })
    expect(got.missingConditions).toEqual(['会员明细'])
    expect(got.sql).not.toContain('JOIN')
    expect(got.sql).not.toContain('会员明细')
    // 主表那几列照常（产物 = 已经接上的那几张表）；同名冲突也不再冒出来
    expect(got.sql).toContain('FROM "订单明细" a')
    expect(got.conflicts).toEqual([])
  })

  it('条件行还在、但列没选（半填）：也算没设好，同样不进 FROM', () => {
    const got = buildSql([orders, members], {
      会员明细: {
        type: 'LEFT',
        conditions: [{ left: '订单明细.会员ID', op: '=', right: '会员明细.' }],
      },
    })
    expect(got.missingConditions).toEqual(['会员明细'])
    expect(got.sql).not.toContain('JOIN')
  })

  it('字段还没读出来：该来源整体引用（并保持 SQL 可跑）', () => {
    const unknown: VisualSource = { alias: '新数据', columns: [] }
    const got = buildSql([orders, unknown], {
      新数据: {
        type: 'LEFT',
        conditions: [{ left: '订单明细.会员ID', op: '=', right: '新数据.会员ID' }],
      },
    })
    expect(got.sql).toContain('  b.*')
    expect(got.sql).toContain('FROM "订单明细" a')
  })

  it('别名里有引号也不会漏进 SQL（标识符一律加双引号）', () => {
    const weird: VisualSource = { alias: 'a"b', columns: ['c"d'] }
    const got = buildSql([weird], {})
    expect(got.sql).toContain('"a""b"')
    expect(got.sql).toContain('"c""d"')
  })

  it('没有来源时给空 SQL（界面据此不放行）', () => {
    expect(buildSql([], {}).sql).toBe('')
  })
})

describe('可视化关联 · 形状是星形（每份来源一条线到主表）', () => {
  const cities: VisualSource = { alias: '城市码', columns: ['城市', '省份'] }
  const cond = (l: string, r: string) => [{ left: l, op: '=', right: r }]

  it('主表 = 第一份来源；其余每一份来源各一条线，都在第 1 层', () => {
    const plan = joinPlan([orders, cities, members], {
      城市码: { type: 'INNER', conditions: cond('订单明细.站点', '城市码.城市') },
      会员明细: { type: 'LEFT', conditions: cond('订单明细.会员ID', '会员明细.会员ID') },
    })
    expect(plan.root?.alias).toBe('订单明细')
    // 顺序 = 来源顺序（SQL 里的 JOIN 顺序就是它），不是"父在前"那种拓扑排序
    expect(plan.order.map((p) => [p.source.alias, p.depth])).toEqual([
      ['城市码', 1],
      ['会员明细', 1],
    ])
  })

  it('没配过的来源也是一条线（条件空着），不是"没接进关联"', () => {
    const plan = joinPlan([orders, members, cities], {})
    expect(plan.order.map((p) => p.source.alias)).toEqual(['会员明细', '城市码'])
    expect(plan.order.every((p) => p.join.conditions.length === 0)).toBe(true)
    expect(plan.order.every((p) => p.join.type === 'LEFT')).toBe(true)
  })

  it('没有来源：没有主表，也没有线', () => {
    expect(joinPlan([], {})).toEqual({ root: null, order: [] })
  })
})

describe('可视化关联 · 默认条件与工具', () => {
  it('默认条件取两张表的同名列，且优先挑"像主键"的那个', () => {
    // 订单明细 与 会员明细 都有「站点」和「会员ID」：拿会员 ID 当关联键才对。
    expect(defaultJoin(orders, members).conditions).toEqual([
      { left: '订单明细.会员ID', op: '=', right: '会员明细.会员ID' },
    ])
    expect(defaultJoin(orders, members).type).toBe('LEFT')

    // 只有"不像主键"的同名列时，就用它（总比空着强）
    const a: VisualSource = { alias: 'a表', columns: ['站点', '金额'] }
    const b: VisualSource = { alias: 'b表', columns: ['站点', '等级'] }
    expect(defaultJoin(a, b).conditions).toEqual([{ left: 'a表.站点', op: '=', right: 'b表.站点' }])
  })

  it('没有同名列就不猜：条件留空，界面会提示去填', () => {
    const other: VisualSource = { alias: '其它', columns: ['金额'] }
    expect(defaultJoin(orders, other).conditions).toEqual([])
  })

  it('表别名用 a、b、c…（与起手式一致）', () => {
    expect(tableAlias(0)).toBe('a')
    expect(tableAlias(1)).toBe('b')
    expect(tableAlias(25)).toBe('z')
    expect(tableAlias(26)).toBe('t27')
  })

  it('四种连接类型都有给人看的说明（界面上不只是 SQL 关键字）', () => {
    for (const type of ['INNER', 'LEFT', 'RIGHT', 'FULL'] as const) {
      expect(JOIN_TYPES[type].label).not.toBe('')
      expect(JOIN_TYPES[type].note).not.toBe('')
    }
    expect(JOIN_TYPES.FULL.sql).toBe('FULL OUTER JOIN')
  })

  it('拆分 `别名.列`：列名里带点也能拆对（按最后一个点）', () => {
    expect(splitRef('订单明细.站点')).toEqual({ alias: '订单明细', column: '站点' })
    expect(splitRef('订单.金额.元')).toEqual({ alias: '订单.金额', column: '元' })
    expect(splitRef('站点')).toBeNull()
    expect(splitRef('.站点')).toBeNull()
  })
})

describe('预设片段 · 生成 SQL', () => {
  const joins: JoinMap = {
    会员明细: {
      type: 'LEFT',
      conditions: [{ left: '订单明细.会员ID', op: '=', right: '会员明细.会员ID' }],
    },
  }

  it('筛选：数字不带引号、文本带引号并转义、空值判断不用填值', () => {
    const fragments: Fragment[] = [
      { kind: 'filter', field: '订单明细.gmv', op: '>', value: '100' },
      { kind: 'filter', field: '订单明细.站点', op: '=', value: "O'Brien" },
      { kind: 'filter', field: '会员明细.城市', op: 'is not null', value: '' },
    ]
    const got = buildSql([orders, members], joins, fragments)
    expect(got.sql).toContain('WHERE a."gmv" > 100')
    expect(got.sql).toContain("\n  AND a.\"站点\" = 'O''Brien'")
    expect(got.sql).toContain('\n  AND b."城市" IS NOT NULL')
  })

  it('包含 → LIKE %值%；空值 → 空字符串字面量（不是 NULL）', () => {
    const got = buildSql([orders], {}, [
      { kind: 'filter', field: '订单明细.站点', op: 'contains', value: 'APP' },
      { kind: 'filter', field: '订单明细.gmv', op: '=', value: '' },
    ])
    expect(got.sql).toContain(`a."站点" LIKE '%APP%'`)
    expect(got.sql).toContain(`a."gmv" = ''`)
  })

  it('类型转换：换掉那一列的写法，名字不变（不是多出一列）', () => {
    const got = buildSql([orders], {}, [{ kind: 'cast', field: '订单明细.gmv', target: 'INTEGER' }])
    // 名字要显式写出来：DuckDB 给表达式列自动起的名是 `CAST(a.gmv AS INTEGER)` 原文
    expect(got.sql).toContain('  CAST(a."gmv" AS INTEGER) AS "gmv"')
    expect(got.sql).not.toContain('  a."gmv",')
    // 其余列不受影响
    expect(got.sql).toContain('  a."站点",')
  })

  it('类型转换的列没进产物（同名又没起名字）→ 报在同名那条上，SQL 里也没有这个转换', () => {
    const got = buildSql([orders, members], joins, [
      { kind: 'cast', field: '会员明细.站点', target: 'VARCHAR' },
    ])
    // 这一列压根没进 SELECT：同名那条已经把它说清楚了（不再单独再报一次"转换没生效"——
    // 用户自己去掉了这一列时，转换跟着没了正是他要的，不该再吵一句）
    expect(got.sql).not.toContain('CAST')
    expect(got.conflicts).toContainEqual({
      alias: '会员明细',
      column: '站点',
      name: '站点',
      conflictWith: '站点',
    })
  })

  it('选字段：没勾的列不进 SELECT；改过名的写 AS（同名的那一列起个名字就能进）', () => {
    const got = buildSql([orders, members], joins, [], {
      订单明细: { 站点: { visible: true, name: '站点名' }, 会员ID: { visible: false } },
      会员明细: { 站点: { visible: true, name: '会员站点' }, 会员ID: { visible: false } },
    })
    // 改过名的列：`AS` 写在**这段 SQL 自己**里（不是外面再套一层投影）
    expect(got.sql).toContain('a."站点" AS "站点名"')
    expect(got.sql).toContain('b."站点" AS "会员站点"')
    // 没勾的列不进 SELECT（JOIN 的 ON 里还是会引用它——关联条件与"进不进产物"是两件事）
    const selectList = got.sql.slice(0, got.sql.indexOf('FROM'))
    expect(selectList).not.toContain('会员ID')
    expect(got.sql).toContain('ON a."会员ID" = b."会员ID"')
    expect(got.conflicts).toEqual([])
  })

  it('去重：就是给这段 SELECT 加个 DISTINCT（不做"按某些列去重"的花样）', () => {
    const plain = buildSql([orders], {})
    const deduped = buildSql([orders], {}, [], {}, { distinct: true })
    expect(plain.sql.startsWith('SELECT\n')).toBe(true)
    expect(deduped.sql.startsWith('SELECT DISTINCT\n')).toBe(true)
    // 只有那一行字不一样：列清单、FROM 都不动
    expect(deduped.sql.replace('SELECT DISTINCT', 'SELECT')).toBe(plain.sql)
  })

  it('一列都没勾：`noColumns` 报出来（界面拦住，不拿一段空 SELECT 去跑）', () => {
    const got = buildSql([orders], {}, [], { 订单明细: { 站点: { visible: false } } })
    // 这份假数据里 `orders` 只有「站点」一列 → 勾掉之后一列都不剩（别的列没配，仍是默认全选）
    expect(got.noColumns).toBe(false)
    expect(got.sql).toContain('a."gmv"')
    const none = buildSql([{ alias: '只有一列', columns: ['站点'] }], {}, [], {
      只有一列: { 站点: { visible: false } },
    })
    expect(none.noColumns).toBe(true)
  })

  it('派生列：表达式原样进 SELECT，名字加双引号；缺名字/表达式就说出来', () => {
    const got = buildSql([orders], {}, [
      { kind: 'derive', name: '金额打八折', expression: 'a."gmv" * 0.8' },
      { kind: 'derive', name: '半个', expression: '   ' },
    ])
    expect(got.sql).toContain('(a."gmv" * 0.8) AS "金额打八折"')
    // 名字/表达式分开报（"一处口径"之后文案更具体了：哪一条缺什么）
    expect(got.inertFragments).toEqual(['派生列「半个」还没写表达式'])
  })

  it('去重：QUALIFY + row_number（不改动其余行的顺序，也不用 ORDER BY）', () => {
    const got = buildSql([orders, members], joins, [{ kind: 'dedup', fields: ['订单明细.站点'] }])
    expect(got.sql).toContain('QUALIFY row_number() OVER (PARTITION BY a."站点") = 1')
    // 去重在 WHERE 之后：两个子句都在
    expect(got.sql.indexOf('WHERE')).toBeLessThan(got.sql.indexOf('QUALIFY'))
  })

  it('片段可以同时用：SELECT / FROM / JOIN / WHERE / QUALIFY 各就各位', () => {
    const got = buildSql([orders, members], joins, [
      { kind: 'cast', field: '订单明细.gmv', target: 'DECIMAL(18,4)' },
      { kind: 'derive', name: '站点城市', expression: `a."站点" || '-' || b."城市"` },
      { kind: 'filter', field: '订单明细.站点', op: '!=', value: 'TEST' },
      { kind: 'dedup', fields: ['订单明细.站点'] },
    ])
    const sql = got.sql
    expect(sql.indexOf('SELECT')).toBeLessThan(sql.indexOf('FROM'))
    expect(sql.indexOf('FROM')).toBeLessThan(sql.indexOf('LEFT JOIN'))
    expect(sql.indexOf('LEFT JOIN')).toBeLessThan(sql.indexOf('WHERE'))
    expect(sql.indexOf('WHERE')).toBeLessThan(sql.indexOf('QUALIFY'))
    expect(sql).toContain('CAST(a."gmv" AS DECIMAL(18,4)) AS "gmv"')
    expect(sql).toContain(`(a."站点" || '-' || b."城市") AS "站点城市"`)
  })

  it('值字面量与字符串转义', () => {
    expect(valueLiteral('100')).toBe('100')
    expect(valueLiteral('-1.5')).toBe('-1.5')
    expect(valueLiteral('100元')).toBe("'100元'")
    expect(valueLiteral('')).toBe("''")
    expect(stringLiteral("it's")).toBe("'it''s'")
  })

  it('四种预设片段的说明齐全（界面上不只是 SQL 关键字）', () => {
    expect(FILTER_OPS.filter((o) => !o.needsValue).map((o) => o.value)).toEqual([
      'is null',
      'is not null',
    ])
    expect(CAST_TARGETS.map((t) => t.value)).toContain('DECIMAL(18,4)')
    for (const t of CAST_TARGETS) expect(t.label).not.toBe('')
  })
})

describe('分桶档 · 生成 SQL', () => {
  const orders: VisualSource = { alias: '订单', columns: ['订单ID', '城市'] }
  const details: VisualSource = { alias: '订单明细', columns: ['订单ID', '金额', '客户ID'] }
  const joins: JoinMap = {
    订单明细: {
      type: 'LEFT',
      conditions: [{ left: '订单.订单ID', op: '=', right: '订单明细.订单ID' }],
    },
  }
  const bucket = (over: Partial<Extract<Fragment, { kind: 'bucket' }>>) =>
    buildSql([orders, details], joins, [
      {
        kind: 'bucket',
        mode: 'conds',
        table: '订单明细',
        field: '金额',
        conds: [],
        nullLabel: '',
        elseLabel: '其它',
        name: '金额档',
        ...over,
      },
    ])

  it('按条件：一条一档，空值先判、其它兜底', () => {
    const got = bucket({
      conds: [
        { op: '>=', value: '1000', label: '大额' },
        { op: '>=', value: '100', label: '中额' },
      ],
      nullLabel: '未填写',
    })
    expect(got.sql).toContain(
      `CASE WHEN b."金额" IS NULL THEN '未填写' WHEN b."金额" >= 1000 THEN '大额' WHEN b."金额" >= 100 THEN '中额' ELSE '其它' END AS "金额档"`,
    )
  })

  it('按条件：不给空值那一档就不写 `IS NULL` 分支（空值跟着兜底走）', () => {
    const got = bucket({ conds: [{ op: '=', value: '国内', label: '国内' }] })
    expect(got.sql).not.toContain('IS NULL')
    expect(got.sql).toContain(`WHEN b."金额" = '国内' THEN '国内' ELSE '其它' END`)
  })

  it('等宽区间：`[a, b)` 半开、最后一段闭到最大，标签自动写清区间', () => {
    const got = bucket({ mode: 'range', min: 0, max: 300, bins: 3 })
    const expr = got.exprByColumn['金额档']
    expect(expr).toContain(`b."金额" < 100 THEN '[0, 100)'`)
    expect(expr).toContain(`b."金额" < 200 THEN '[100, 200)'`)
    expect(expr).toContain(`b."金额" <= 300 THEN '[200, 300]'`)
    expect(expr).toContain(`ELSE '其它' END`)
  })

  it('没配好的都拦在前端：缺名字 / 缺字段 / 没说兜到哪 / 缺区间 / 有一档没名字', () => {
    expect(bucket({ name: '' }).inertFragments).toEqual(['分桶列还没起名字'])
    expect(bucket({ field: '' }).inertFragments).toEqual(['分桶列「金额档」还没选字段'])
    expect(bucket({ table: '没有这张表' }).inertFragments).toEqual(['分桶列「金额档」来源表不在了'])
    expect(bucket({ elseLabel: '' }).inertFragments).toEqual([
      '分桶列「金额档」还没说"都不满足兜到哪"',
    ])
    expect(bucket({ conds: [] }).inertFragments).toEqual(['分桶列「金额档」还没加任何一档'])
    expect(bucket({ conds: [{ op: '>=', value: '10', label: '' }] }).inertFragments).toEqual([
      '分桶列「金额档」有一档还没起名字',
    ])
    expect(bucket({ conds: [{ op: '>=', value: '', label: '大额' }] }).inertFragments).toEqual([
      '分桶列「金额档」有一档还没填值',
    ])
    expect(bucket({ mode: 'range', min: 100, max: 100, bins: 2 }).inertFragments).toEqual([
      '分桶列「金额档」最大的必须比最小的大',
    ])
    expect(bucket({ mode: 'range' }).inertFragments).toEqual([
      '分桶列「金额档」还缺区间（最小 / 最大 / 切几段）',
    ])
  })
})

describe('维度档 · 生成 SQL', () => {
  const orders: VisualSource = { alias: '订单', columns: ['订单ID', '城市'] }
  const details: VisualSource = { alias: '订单明细', columns: ['订单ID', '金额', '客户ID'] }
  const joins: JoinMap = {
    订单明细: {
      type: 'LEFT',
      conditions: [{ left: '订单.订单ID', op: '=', right: '订单明细.订单ID' }],
    },
  }
  const dim = (over: Partial<Extract<Fragment, { kind: 'dim' }>>) =>
    buildSql([orders, details], joins, [
      { kind: 'dim', op: 'trim', table: '订单明细', fields: ['客户ID'], name: '处理过的', ...over },
    ])

  it('六个函数各写各的：截取 / 拼接 / 合并空值 / 去空格 / 大写 / 小写', () => {
    expect(dim({ op: 'substr', start: 2, length: 3 }).exprByColumn['处理过的']).toBe(
      'SUBSTRING(b."客户ID", 2, 3)',
    )
    // 不给长度 = 截到结尾
    expect(dim({ op: 'substr', start: 2 }).exprByColumn['处理过的']).toBe(
      'SUBSTRING(b."客户ID", 2)',
    )
    // 从第几个字最小是 1（0 / 负数都夹回 1，别让 SQL 报错）
    expect(dim({ op: 'substr', start: 0 }).exprByColumn['处理过的']).toBe(
      'SUBSTRING(b."客户ID", 1)',
    )
    expect(dim({ op: 'trim' }).exprByColumn['处理过的']).toBe('TRIM(b."客户ID")')
    expect(dim({ op: 'upper' }).exprByColumn['处理过的']).toBe('UPPER(b."客户ID")')
    expect(dim({ op: 'lower' }).exprByColumn['处理过的']).toBe('LOWER(b."客户ID")')
  })

  it('拼接：多列 + 连接符，用 CONCAT（某一格为空不会把整列变成 NULL）', () => {
    expect(
      dim({ op: 'concat', fields: ['客户ID', '金额'], sep: '-' }).exprByColumn['处理过的'],
    ).toBe('CONCAT(b."客户ID", \'-\', b."金额")')
    expect(dim({ op: 'concat', fields: ['客户ID', '金额'] }).exprByColumn['处理过的']).toBe(
      'CONCAT(b."客户ID", b."金额")',
    )
  })

  it('合并空值：多列 + 可选兜底文本', () => {
    expect(
      dim({ op: 'coalesce', fields: ['客户ID', '金额'], fallback: '未知' }).exprByColumn[
        '处理过的'
      ],
    ).toBe(`COALESCE(b."客户ID", b."金额", '未知')`)
    expect(dim({ op: 'coalesce', fields: ['客户ID'] }).exprByColumn['处理过的']).toBe(
      'COALESCE(b."客户ID")',
    )
  })

  it('缺名字 / 缺字段 / 来源表没了 / 字段不在这张表上 → 不进产物，如实报出来', () => {
    const noName = dim({ name: '' })
    expect(noName.inertFragments).toEqual(['维度列还没起名字'])
    expect(noName.sql).not.toContain('TRIM')

    const noField = dim({ fields: [] })
    expect(noField.inertFragments).toEqual(['维度列「处理过的」还没选字段'])

    const gone = dim({ table: '没有这张表' })
    expect(gone.inertFragments).toEqual(['维度列「处理过的」来源表不在了'])

    // 字段是别的表的 / 写错了：同样拦住（不是"生成了但跑不通"）
    expect(dim({ fields: ['城市'] }).inertFragments).toEqual([
      '维度列「处理过的」这一列不在来源表上',
    ])
  })
})

describe('计算档（聚合）· 生成 SQL', () => {
  const orders: VisualSource = { alias: '订单', columns: ['订单ID', '城市'] }
  const details: VisualSource = { alias: '订单明细', columns: ['订单ID', '金额', '客户ID'] }
  const joins: JoinMap = {
    订单明细: {
      type: 'LEFT',
      conditions: [{ left: '订单.订单ID', op: '=', right: '订单明细.订单ID' }],
    },
  }

  it('默认套窗口：分区 = 关联键（左表那一侧），行数不变', () => {
    const got = buildSql([orders, details], joins, [
      { kind: 'agg', table: '订单明细', field: '金额', fn: 'sum', name: '求和(金额)' },
    ])
    expect(got.sql).toContain('SUM(b."金额") OVER (PARTITION BY a."订单ID") AS "求和(金额)"')
    expect(got.sql).not.toContain('GROUP BY')
  })

  it('去重只对"有意义"的算法生效：计数/平均值/求和生效，最大值/最小值不受影响', () => {
    const count = buildSql([orders, details], joins, [
      {
        kind: 'agg',
        table: '订单明细',
        field: '客户ID',
        fn: 'count',
        distinct: true,
        name: '去重计数(客户ID)',
      },
    ])
    expect(count.sql).toContain('COUNT(DISTINCT b."客户ID")')

    const avg = buildSql([orders, details], joins, [
      {
        kind: 'agg',
        table: '订单明细',
        field: '金额',
        fn: 'avg',
        distinct: true,
        name: '平均值(金额)',
      },
    ])
    expect(avg.sql).toContain('AVG(DISTINCT b."金额")')

    // MAX(DISTINCT x) ≡ MAX(x)：开关对它不生效，SQL 里就是不带去重的写法
    const max = buildSql([orders, details], joins, [
      {
        kind: 'agg',
        table: '订单明细',
        field: '金额',
        fn: 'max',
        distinct: true,
        name: '最大值(金额)',
      },
    ])
    expect(max.sql).toContain('MAX(b."金额")')
    expect(max.sql).not.toContain('MAX(DISTINCT')
  })

  it('行数 = COUNT(*)（不需要字段）', () => {
    const got = buildSql([orders, details], joins, [
      { kind: 'agg', table: '订单明细', field: '', fn: 'rows', name: '行数' },
    ])
    expect(got.sql).toContain('COUNT(*) OVER (PARTITION BY a."订单ID") AS "行数"')
  })

  it('不套窗口 = 真的分组聚合：聚合列不带 OVER，并给整条查询补 GROUP BY（键 = 非聚合列）', () => {
    const got = buildSql([orders, details], joins, [
      {
        kind: 'agg',
        table: '订单明细',
        field: '金额',
        fn: 'sum',
        window: false,
        name: '求和(金额)',
      },
    ])
    expect(got.sql).toContain('SUM(b."金额") AS "求和(金额)"')
    expect(got.sql).not.toContain('OVER (')
    // 分组键 = 进了 SELECT 的非聚合列（主表的 订单ID、城市）
    expect(got.sql).toContain('GROUP BY a."订单ID", a."城市"')
  })

  it('分区可以自己指定（多列也行）', () => {
    const got = buildSql([orders, details], joins, [
      {
        kind: 'agg',
        table: '订单明细',
        field: '金额',
        fn: 'sum',
        name: '求和(金额)',
        // 写的是**来源别名**（订单），SQL 里翻译成表别名 a
        partition: [{ alias: '订单', column: '城市' }],
      },
    ])
    expect(got.sql).toContain('SUM(b."金额") OVER (PARTITION BY a."城市")')
  })

  it('单表（没有关联）→ OVER ()：整表一个值，语义仍然清楚', () => {
    const got = buildSql([details], {}, [
      { kind: 'agg', table: '订单明细', field: '金额', fn: 'sum', name: '求和(金额)' },
    ])
    expect(got.sql).toContain('SUM(a."金额") OVER () AS "求和(金额)"')
  })

  it('两个计算字段一个套窗口一个不套：**照配置生成、只报"跑不通"**（不做兜底）', () => {
    const got = buildSql([orders, details], joins, [
      { kind: 'agg', table: '订单明细', field: '金额', fn: 'sum', window: false, name: '本单合计' },
      { kind: 'agg', table: '订单明细', field: '客户ID', fn: 'count', name: '客户数' },
    ])
    // 各自的写法都照配置留着：一条是不套窗口（配合 GROUP BY），一条是套窗口。
    // 这样生成的那段 SQL 在 DuckDB 里跑不通（实测报
    // `column "金额" must appear in the GROUP BY clause or must be part of an aggregate function`）
    // ——那是用户的选择，我们**如实生成 + 如实说**，不替他改。
    expect(got.exprByColumn['本单合计']).toBe('SUM(b."金额")')
    expect(got.exprByColumn['客户数']).toBe('COUNT(b."客户ID") OVER (PARTITION BY a."订单ID")')
    expect(got.sql).toContain('GROUP BY')
    expect(got.inertFragments).toEqual([
      '有计算字段选了"不套窗口"、有字段套着窗口：一条查询只能选一种，这样生成的 SQL 跑不通',
    ])
  })

  it('全部都不套窗口：照旧走 GROUP BY（没有"混着来"）', () => {
    const got = buildSql([orders, details], joins, [
      { kind: 'agg', table: '订单明细', field: '金额', fn: 'sum', window: false, name: '合计' },
    ])
    expect(got.sql).toContain('GROUP BY a."订单ID", a."城市"')
    expect(got.inertFragments).toEqual([])
  })

  it('没选计算方式的聚合列：什么也不生成，如实报出来（不给默认）', () => {
    const got = buildSql([orders, details], joins, [
      { kind: 'agg', table: '订单明细', field: '金额', name: '合计' },
    ])
    expect(got.inertFragments).toEqual(['计算列「合计」还没选计算方式'])
    expect(got.sql).not.toContain('SUM')
    expect(got.sql).not.toContain('OVER')
  })

  it('缺名字 / 缺字段 / 来源表不在了 → 不计入产物，如实报在 inertFragments', () => {
    const got = buildSql([orders, details], joins, [
      { kind: 'agg', table: '订单明细', field: '金额', fn: 'sum', name: '' },
      { kind: 'agg', table: '订单明细', field: '', fn: 'sum', name: '求和' },
      { kind: 'agg', table: '不存在的表', field: '金额', fn: 'sum', name: '别的' },
    ])
    expect(got.columns.filter((c) => c.alias === '')).toHaveLength(0)
    expect(got.inertFragments).toEqual([
      '计算列还没起名字',
      '计算列「求和」还没选字段',
      '计算列「别的」来源表不在了',
    ])
  })

  it('计算列也是产物列：名字撞了照现有规则处理（标冲突、不进产物）', () => {
    const got = buildSql([orders, details], joins, [
      { kind: 'agg', table: '订单明细', field: '金额', fn: 'sum', name: '城市' },
    ])
    expect(got.conflicts.map((c) => c.name)).toContain('城市')
    expect(got.sql).not.toContain('AS "城市"')
  })
  it('`exprByColumn`：每一列的生成表达式（界面就拿它显示"这一列的 SQL"）', () => {
    const got = buildSql([orders, details], joins, [
      // 去重 + 不套窗口：这句就是带 DISTINCT 的聚合（套窗口时不去重，见下一条）
      {
        kind: 'agg',
        table: '订单明细',
        field: '金额',
        fn: 'sum',
        distinct: true,
        window: false,
        name: '求和(金额)',
      },
      { kind: 'derive', name: '两倍', expression: 'b."金额" * 2' },
      { kind: 'cast', field: '订单.城市', target: 'INTEGER' },
    ])
    // 计算列：不套窗口那句（不带 `AS "名字"`）
    expect(got.exprByColumn['求和(金额)']).toBe('SUM(DISTINCT b."金额")')
    // 派生列：就是那段表达式（括号是生成 SQL 里真有的那对）
    expect(got.exprByColumn['两倍']).toBe('(b."金额" * 2)')
    // 改类型：它是**顶掉那一列原本的写法**的，所以键是列名、值是 CAST(...)
    expect(got.exprByColumn['城市']).toBe('CAST(a."城市" AS INTEGER)')
    // 没生效的列（重名被挡掉 / 还没填完）根本没有这个键——界面据此退回人话摘要
    expect(got.exprByColumn['不存在的列']).toBeUndefined()
  })

  it('去重 + 窗口可以一起用（实测本仓这版 DuckDB v1.5.5 支持窗口聚合里带 DISTINCT）', () => {
    const got = buildSql([orders, details], joins, [
      {
        kind: 'agg',
        table: '订单明细',
        field: '客户ID',
        fn: 'count',
        distinct: true,
        name: '去重计数',
      },
    ])
    // 语义读得通：「这一行所属分组里，有几个不同的客户」附在每一行上
    expect(got.exprByColumn['去重计数']).toBe(
      'COUNT(DISTINCT b."客户ID") OVER (PARTITION BY a."订单ID")',
    )
    expect(got.inertFragments).toEqual([])
  })

  it('不套窗口那条路：`GROUP BY` 里**不能带 `AS`**（带别名的列要按别名分组）', () => {
    const got = buildSql([orders, details], joins, [
      {
        kind: 'agg',
        table: '订单明细',
        field: '金额',
        fn: 'sum',
        window: false,
        name: '求和(金额)',
      },
      {
        kind: 'dim',
        op: 'substr',
        table: '订单明细',
        fields: ['客户ID'],
        start: 1,
        length: 1,
        name: '首字',
      },
    ])
    const groupBy = got.sql.split('\n').find((l) => l.startsWith('GROUP BY')) as string
    expect(groupBy).toBeTruthy()
    // 生成的原文（用户实测报的）：`GROUP BY …, SUBSTRING(b."客户ID", 1, 1) AS "首字"` → 解析器报
    // `syntax error at or near "AS"`。GROUP BY 里只能写表达式/别名，不能带 AS。
    expect(groupBy).not.toContain(' AS ')
    expect(groupBy).toContain('"首字"')
  })

  it('分组依据点了 ＋ 但还没选字段：拦住（别生成 `PARTITION BY a.""`），并如实报出来', () => {
    const got = buildSql([orders, details], joins, [
      {
        kind: 'agg',
        table: '订单明细',
        field: '金额',
        fn: 'sum',
        name: '求和(金额)',
        // 界面上那枚 ＋ 加出来的空行：选了个字段就合法，一格都没选就得拦
        partition: [
          { alias: '订单', column: '城市' },
          { alias: '订单', column: '' },
        ],
      },
    ])
    expect(got.inertFragments).toEqual(['计算列「求和(金额)」分组依据还缺字段'])
    expect(got.sql).not.toContain('求和(金额)')
    expect(got.sql).not.toContain('PARTITION BY')
  })
})
