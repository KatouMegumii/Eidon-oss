import { describe, it, expect } from 'vitest'
import { DEFAULT_CHART_STYLE, type AnalysisProps } from './pageLayoutApi'
import {
  clampTopN,
  formatValue,
  markUsesSplit,
  measureLabels,
  specCalc,
  specCols,
  specFilters,
  specReady,
  specRows,
  specValues,
  toQueryPlan,
} from './chartSpec'

/**
 * 图表组件的纯换算（2026-11-18）。
 *
 * 这些规则**与 Rust `domain::chart_node` 必须逐条一致**（那边
 * `plan_puts_x_first_then_split_then_measure` / `split_equal_to_x_is_dropped_not_duplicated`
 * 是同一套断言）—— 两边跑偏的后果是"界面上看着对、取数出来的列对不上"。
 */
function spec(patch: Partial<AnalysisProps> = {}): AnalysisProps {
  return {
    dataset_id: 'ds-1',
    version_id: 'v1',
    mark: 'bar',
    rows: ['city'],
    cols: [],
    values: [{ field: 'gmv', agg: 'sum' }],
    limit: 10,
    style: DEFAULT_CHART_STYLE,
    ...patch,
  }
}

describe('图表通道 → QueryPlan', () => {
  it('维度顺序 = 行... + 列...，指标在后（可多个）', () => {
    const plan = toQueryPlan(
      spec({
        rows: ['city', 'region'],
        cols: ['channel'],
        values: [
          { field: 'gmv', agg: 'sum' },
          { field: 'profit', agg: 'avg' },
        ],
      }),
      'v1',
    )
    expect(plan.version_id).toBe('v1')
    expect(plan.dimensions).toEqual(['city', 'region', 'channel'])
    expect(plan.measures).toEqual([
      { field: 'gmv', agg: 'sum', alias: null },
      { field: 'profit', agg: 'avg', alias: null },
    ])
    expect(plan.limit).toBe(10)
  })

  it('同一列既当行又当列：当没放列（不重复 GROUP BY）', () => {
    expect(toQueryPlan(spec({ cols: ['city'] }), 'v1').dimensions).toEqual(['city'])
  })

  it('不给聚合就按 sum（与后端同一个缺省）', () => {
    const plan = toQueryPlan(spec({ values: [{ field: 'gmv', agg: null }] }), 'v1')
    expect(plan.measures[0]!.agg).toBe('sum')
  })

  it('老页面（只有 x / y / split）照样能翻译', () => {
    const legacy = spec({
      rows: null,
      cols: null,
      values: null,
      x: 'city',
      y: { field: 'gmv', agg: null },
      split: 'channel',
    })
    expect(toQueryPlan(legacy, 'v1').dimensions).toEqual(['city', 'channel'])
    expect(toQueryPlan(legacy, 'v1').measures).toEqual([{ field: 'gmv', agg: 'sum', alias: null }])
  })

  it('空串与空白不算字段', () => {
    const plan = toQueryPlan(
      spec({ rows: [' city ', '  '], values: [{ field: ' gmv ', agg: null }] }),
      'v1',
    )
    expect(plan.dimensions).toEqual(['city'])
    expect(plan.measures[0]!.field).toBe('gmv')
  })
})

describe('通道读取（rows / cols / values + 旧键兜底）', () => {
  it('新数组优先，空数组退回旧单通道', () => {
    expect(specRows(spec())).toEqual(['city'])
    expect(specRows(spec({ rows: [], x: 'city' }))).toEqual(['city'])
    expect(specCols(spec({ cols: ['channel'], split: 'city' }))).toEqual(['channel'])
    expect(specCols(spec({ split: 'channel' }))).toEqual(['channel'])
    expect(specValues(spec({ values: [], y: { field: 'gmv', agg: null } }))).toEqual([
      { field: 'gmv', agg: null },
    ])
  })

  it('指标显示名：同一字段挂了两种聚合才缀聚合名', () => {
    expect(measureLabels([{ field: 'gmv', agg: 'sum' }])).toEqual(['gmv'])
    expect(
      measureLabels([
        { field: 'gmv', agg: 'sum' },
        { field: 'gmv', agg: 'avg' },
      ]),
    ).toEqual(['gmv · 合计', 'gmv · 均值'])
  })
})

describe('计算字段（2026-11-20）', () => {
  it('名字 / 来源字段缺一条就不进查询（正在编辑的不该把图打成红的）', () => {
    expect(
      specCalc(
        spec({
          calc: [
            { name: '  ', field: 'gmv', agg: 'sum', partition_by: [] },
            { name: '订单数', field: ' ', agg: 'count', partition_by: [] },
            { name: '区域总额', field: 'gmv', agg: 'sum', partition_by: [' city ', ''] },
          ],
        }),
      ),
    ).toEqual([{ name: '区域总额', field: 'gmv', agg: 'sum', partition_by: ['city'] }])
  })

  it('进 plan：结构化描述原样带下去（SQL 由后端拼）', () => {
    const plan = toQueryPlan(
      spec({ calc: [{ name: '区域总额', field: 'gmv', agg: 'sum', partition_by: ['city'] }] }),
      'v1',
    )
    expect(plan.calc).toEqual([
      { name: '区域总额', field: 'gmv', agg: 'sum', partition_by: ['city'] },
    ])
    // 没配计算字段 = 空数组（不把 undefined 塞进 plan）
    expect(toQueryPlan(spec(), 'v1').calc).toEqual([])
  })
})

describe('筛选（2026-11-20）', () => {
  it('条件原样进 plan：字段/操作符/取值都修边，顺序不动', () => {
    const plan = toQueryPlan(
      spec({
        filters: [
          { field: ' city ', op: 'eq', value: ' 北京 ' },
          { field: 'gmv', op: 'ge', value: '100', logic: 'or' },
        ],
      }),
      'v1',
    )
    expect(plan.filters).toEqual([
      {
        field: 'city',
        op: 'eq',
        value: '北京',
        values: [],
        case_sensitive: false,
        logic: 'and',
      },
      {
        field: 'gmv',
        op: 'ge',
        value: '100',
        values: [],
        case_sensitive: false,
        logic: 'or',
      },
    ])
  })

  it('半条不进查询：选了字段还没填值的条件只留在 spec 里', () => {
    // 正在打字的条件不该把图打成红色错误（后端会报"该条件需要一个取值"）
    expect(
      specFilters(
        spec({
          filters: [
            { field: 'city', op: 'eq', value: '  ' },
            { field: 'gmv', op: 'ge', value: '10' },
            { field: '  ', op: 'eq', value: 'x' },
          ],
        }),
      ),
    ).toHaveLength(1)
    // 不需要取值的操作符填完字段就算数
    expect(specFilters(spec({ filters: [{ field: 'city', op: 'is_null' }] }))).toHaveLength(1)
    // in 系列看 values
    expect(
      specFilters(spec({ filters: [{ field: 'city', op: 'in', values: [' ', '北京'] }] })),
    ).toHaveLength(1)
  })

  it('没配筛选 = 空数组（不写 undefined 进 plan）', () => {
    expect(toQueryPlan(spec(), 'v1').filters).toEqual([])
  })
})

describe('Top N（2026-11-20）', () => {
  const topn = (patch: Partial<AnalysisProps> = {}) =>
    spec({
      rows: ['city', 'region'],
      values: [
        { field: 'gmv', agg: 'sum' },
        { field: 'profit', agg: 'avg' },
      ],
      topn: true,
      topn_n: 5,
      ...patch,
    })

  it('开着：按第一个指标倒序、全局取前 N（partition_by 为空）', () => {
    const plan = toQueryPlan(topn(), 'v1')
    expect(plan.order_by).toEqual([{ field: 'sum_gmv', dir: 'desc', nulls_first: false }])
    expect(plan.rank).toEqual({
      partition_by: [],
      order: { field: 'sum_gmv', dir: 'desc', nulls_first: false },
      limit: 5,
    })
    // 开了 Top N 就不再按整表 limit 截断（行数交给 rank）
    expect(plan.limit).toBeNull()
  })

  it('选排序指标 / 分组维度 / 正序：都落到 plan 上', () => {
    const plan = toQueryPlan(
      topn({ topn_by: { field: 'profit', agg: 'avg' }, topn_group: 'region', topn_dir: 'asc' }),
      'v1',
    )
    expect(plan.rank!.order).toEqual({ field: 'avg_profit', dir: 'asc', nulls_first: false })
    expect(plan.rank!.partition_by).toEqual(['region'])
  })

  it('分组维度不在行里：当没分组（不让用户配出一个必然报错的组合）', () => {
    const plan = toQueryPlan(topn({ topn_group: 'not_a_dim' }), 'v1')
    expect(plan.rank!.partition_by).toEqual([])
  })

  it('关着：不排序、不排名，按老页面的 limit 截断', () => {
    const plan = toQueryPlan(spec({ topn: false, limit: 10 }), 'v1')
    expect(plan.order_by).toEqual([])
    expect(plan.rank ?? null).toBeNull()
    expect(plan.limit).toBe(10)
  })

  it('行数夹在 1–1000', () => {
    expect(clampTopN(0)).toBe(1)
    expect(clampTopN(5000)).toBe(1000)
    expect(clampTopN(Number.NaN)).toBe(10)
  })
})

describe('specReady', () => {
  it('缺数据集 / 缺行维度 / 缺指标都不算就绪；版本可以为空（= 跟随最新）', () => {
    expect(specReady(spec())).toBe(true)
    expect(specReady(spec({ dataset_id: '' }))).toBe(false)
    expect(specReady(spec({ rows: [] }))).toBe(false)
    expect(specReady(spec({ values: [] }))).toBe(false)
    expect(specReady(spec({ version_id: null }))).toBe(true)
    // 空字符串也算没选（右栏清空输入框给的是 ""，不是 null）
    expect(specReady(spec({ rows: ['  '] }))).toBe(false)
  })
})

describe('markUsesSplit', () => {
  it('饼图不画多系列，所以它忽略拆分', () => {
    expect(markUsesSplit('bar')).toBe(true)
    expect(markUsesSplit('line')).toBe(true)
    expect(markUsesSplit('area')).toBe(true)
    expect(markUsesSplit('pie')).toBe(false)
    expect(markUsesSplit('table')).toBe(false)
  })
})

describe('formatValue', () => {
  const style = (patch: Partial<typeof DEFAULT_CHART_STYLE> = {}) => ({
    ...DEFAULT_CHART_STYLE,
    ...patch,
  })

  it('自动：上万用万、上亿用亿，带单位后去尾零', () => {
    expect(formatValue(23_456, style())).toBe('2.3万')
    expect(formatValue(234_567_890, style())).toBe('2.3亿')
    expect(formatValue(999, style())).toBe('999')
    expect(formatValue(20_000, style())).toBe('2万')
  })

  it('各档格式都认', () => {
    expect(formatValue(1234.5, style({ num_format: 'full' }))).toBe('1,235')
    expect(formatValue(1234.5, style({ num_format: 'fix0' }))).toBe('1235')
    expect(formatValue(1234.5, style({ num_format: 'fix2' }))).toBe('1234.50')
    expect(formatValue(0.1234, style({ num_format: 'pct', digits: 1 }))).toBe('12.3%')
    expect(formatValue(2_500_000, style({ num_format: 'wan', digits: 0 }))).toBe('250万')
  })

  it('前后缀加在最外层（¥ / 元）', () => {
    expect(formatValue(23_456, style({ num_format: 'wan', prefix: '¥', suffix: '元' }))).toBe(
      '¥2.3万元',
    )
  })

  it('负值不丢符号（比率字段经常为负）', () => {
    expect(formatValue(-12_000, style({ num_format: 'wan' }))).toBe('-1.2万')
  })

  it('原值 / 自动小数 / 固定小数位（2026-11-20 补全）', () => {
    expect(formatValue(1234.5, style({ num_format: 'raw' }))).toBe('1,234.5')
    expect(formatValue(1234, style({ num_format: 'raw', digits: 2 }))).toBe('1,234')
    expect(formatValue(1234, style({ num_format: 'raw', digits: 2, digits_auto: false }))).toBe(
      '1,234.00',
    )
    expect(formatValue(0.125, style({ num_format: 'raw', digits: 2 }))).toBe('0.13')
    // 系列自己数出来的自动小数位优先（`ChartSeries.digits`）
    expect(formatValue(1.2346, style({ num_format: 'raw' }), 3)).toBe('1.235')
  })
})
