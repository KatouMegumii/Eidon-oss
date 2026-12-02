/**
 * 可视化关联 → SQL（§4A G2 的低代码入口，Stage 3）。
 *
 * **单向**：可视化配置生成 SQL；SQL 反过来不还原成关联图。这不是偷懒——`sql_project.rs`
 * 里 JOIN 明确判为"不可投影回可视化配置"（原型自己也是这个选择：自定义 SQL 不反向转换）。
 * 所以界面上必须如实说清"这段 SQL 已经手工改过，关联图不再与它同步"，而不是假装两边一致。
 *
 * 为什么生成**显式列清单**而不是 `a.*, b.*`：两张表都有 `站点` 时，`a.*, b.*` 会产出两个
 * 同名列，产物走出去就是一份"列名打架"的数据集（下游改名、分析引用都会变得没法解释）。
 * 所以这里逐列列出，并且**跳过与前面重名的列**——跳过的列会返回给界面显示出来，
 * 让人看得见"少了哪一列、为什么"，而不是静默丢。
 */

/** 连接类型（决定生成的 JOIN 关键字与给人的说明）。 */
export type JoinType = 'INNER' | 'LEFT' | 'RIGHT' | 'FULL'

export const JOIN_TYPES: Record<JoinType, { label: string; sql: string; note: string }> = {
  INNER: { label: '内连接', sql: 'INNER JOIN', note: '只保留两边都匹配上的行' },
  LEFT: { label: '左连接', sql: 'LEFT JOIN', note: '保留左边全部行，右边没匹配上的列为空' },
  RIGHT: { label: '右连接', sql: 'RIGHT JOIN', note: '保留右边全部行，左边没匹配上的列为空' },
  FULL: { label: '全连接', sql: 'FULL OUTER JOIN', note: '两边的行都保留，没匹配上的列为空' },
}

/** 比较运算符（关联条件里能用的）。 */
export const JOIN_OPS = ['=', '!=', '>', '>=', '<', '<='] as const

export interface JoinCondition {
  /** `别名.列`（别名 = 来源的别名，不是 a/b/c）。 */
  left: string
  op: string
  right: string
}

/**
 * 一条关联：**这张表（子表）挂到哪张表上、怎么挂**。
 *
 * 为什么不是"第 i+1 个来源接到第 i 个"：SQL 里 `FROM A JOIN B ON … JOIN C ON …` 的每条 ON
 * 可以引用**任何已经出现过的表**，所以真实的形状是一棵**以主表为根**的树——
 * `A 连 B + C` 是星形，`A 连 B、B 连 C` 是链。按"下标挨着"生成（原来的做法）只能表达链，
 * 画出来的却是星形（线与 SQL 不一致）。现在两边都从这棵树推导。
 */
/**
 * 一条关联（一条连线）：**左表固定是主表**，右表就是这条关联自己那张来源。
 *
 * 用户："直接编辑连接线，然后连接线上固定左表右表，返璞归真一点，就自动连线，只是需要配置连接配置"。
 * 所以这里只剩两件事：怎么连（`type`）+ 按什么连（`conditions`，且只在**主表 ↔ 本表**之间）。
 */
export interface JoinSpec {
  type: JoinType
  conditions: JoinCondition[]
}

/** 关联表：键 = **子表**的别名（这条关联属于它）。主表不在这里（它是根）。 */
export type JoinMap = Record<string, JoinSpec>

/** 生成 SQL 时的一个来源（顺序 = 关联顺序，第一个是主表）。 */
export interface VisualSource {
  /** SQL 里的表名（用户可见、可改的别名）。 */
  alias: string
  /** 这个来源的可见字段名（读不到就是空数组）。 */
  columns: string[]
  /**
   * 列名 → 类型（`integer` / `decimal` / `float` / `string` / `date`…）。
   *
   * **生成 SQL 不需要它**（`buildSql` 完全不看），界面拿它把"算不了的"拦在前端：
   * 文本列不给求和 / 平均值。读不到类型的来源就没有这一项——那时**什么都不拦**（不知道就别猜）。
   */
  dtypes?: Record<string, string>
}

/** 表别名：与起手式一致（a、b、c…），超过 26 个才回退成 t1、t2… */
export function tableAlias(index: number): string {
  if (index < 26) return String.fromCharCode(97 + index)
  return `t${index + 1}`
}

/** `别名.列` 拆开；拆不出来返回 null。 */
export function splitRef(ref: string): { alias: string; column: string } | null {
  const at = ref.lastIndexOf('.')
  if (at <= 0) return null
  const alias = ref.slice(0, at)
  const column = ref.slice(at + 1)
  if (alias === '' || column === '') return null
  return { alias, column }
}

export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

/**
 * 默认关联：把 `right` 挂到 `left` 上，条件取两张表**同名的列**（最常见的关联键就是同名 join key）。
 *
 * 这是**用户点开配置时**给的一份"填好的草稿"，不是自动连线（用户："应该不是自动连，而是点击卡片
 * 编辑他的关联关系"）：界面上一份数据源默认就是没接上的状态，用户点开才拿这份草稿。
 *
 * 找不到同名列就返回空条件——界面会显示成"还没设关联条件"，生成时明确报错让人去填，
 * **不会**瞎猜一个列名（猜错的表现是"结果少了一半数据"，比报错难查得多）。
 */
export function defaultJoin(left: VisualSource, right: VisualSource): JoinSpec {
  const rightLower = right.columns.map((c) => c.toLowerCase())
  const shared = left.columns.filter((c) => rightLower.includes(c.toLowerCase()))
  // 同名列里优先挑"像主键"的那个（`xxx_id` / `编号` / `号`）：两张表都有 `站点` 时，
  // 拿它当关联键通常是错的，拿会员 ID 当关联键通常是对的。
  const looksLikeKey = (c: string) =>
    /(^|[^a-z])id$/i.test(c) || /(编号|号码)$/.test(c) || /号$/.test(c)
  const key = shared.find(looksLikeKey) ?? shared[0]
  return {
    type: 'LEFT',
    conditions: key
      ? [{ left: `${left.alias}.${key}`, op: '=', right: `${right.alias}.${key}` }]
      : [],
  }
}

/** 一条排好序的关联：子表 + 它的连线配置（左表恒为主表）。 */
export interface PlannedJoin<T extends VisualSource = VisualSource> {
  source: T
  join: JoinSpec
  /** 距主表的层数：星形里除主表外都是 1（画布按层分列 → 主表一列、其余一列）。 */
  depth: number
}

/** 关联的形状：主表 + 其余来源（都挂在主表下面）。 */
export interface JoinPlan<T extends VisualSource = VisualSource> {
  root: T | null
  /** 除主表外的来源，顺序 = 它们在 `sources` 里的顺序（SQL 的 JOIN 顺序就是它）。 */
  order: Array<PlannedJoin<T>>
}

/**
 * 把关联理成一张**星形**：主表 = `sources[0]`（界面上那枚「主表」徽章就是它，`FROM` 也是它），
 * 其余每一份来源各连一条线到主表 —— 左上角写着"每张表一个连线"，连接条件只在这两端之间。
 *
 * 用户（这一轮的定调）："直接编辑连接线，然后连接线上固定左表右表……就自动连线，只是需要配置
 * 连接配置"；"可视化就简单的对 FROM 的内容挂就好了，复杂的直接走自定义 sql"。所以：
 * 不再有"我挂在谁下面"的声明、不再有跨表的条件引用、也就不可能成环（环要用 CTE 才写得出来）。
 * 三条以上的分析把中间那张设为主表就够；再复杂（自连接、先聚合再 join、按两张表去重）去手写 SQL。
 */
export function joinPlan<T extends VisualSource>(sources: T[], joins: JoinMap): JoinPlan<T> {
  const root = sources[0] ?? null
  if (!root) return { root: null, order: [] }

  // 星形：其余每一份来源各一条线挂在主表下面。没配过的（`joins` 里没有）也是一条线——
  // 只是条件还空着（界面会说"没设条件"，「下一步」按住），而不是"没接进关联"。
  const order: Array<PlannedJoin<T>> = sources.slice(1).map((source) => ({
    source,
    join: joins[source.alias] ?? { type: 'LEFT', conditions: [] },
    depth: 1,
  }))
  return { root, order }
}

/**
 * 新增一条关联条件的默认值：两表有**同名列**就用它（优先挑"像主键"的那个，`defaultJoin` 那套），
 * 没有同名列才退回"各自的第一列"。
 *
 * 这是**用户点了「新增条件」之后**才发生的事——不再是"打开弹窗就替你填一条"（用户："怎么就一直
 * 会有一个默认条件嘞？我删了也不行，应该是允许有链接但条件未配情况啊"）。一条线完全可以只有链接、
 * 没有条件：界面上写着「未设条件」，「下一步」按住并说清是哪张表。
 */
export function addConditionRow(
  conditions: JoinCondition[],
  anchorAlias: string,
  childAlias: string,
  tables: Array<{ alias: string; columns: string[] }>,
): JoinCondition[] {
  const anchor = tables.find((t) => t.alias === anchorAlias)
  const child = tables.find((t) => t.alias === childAlias)
  const draft = anchor && child ? defaultJoin(anchor, child).conditions[0] : undefined
  return [
    ...conditions,
    draft ?? {
      left: `${anchorAlias}.${anchor?.columns[0] ?? ''}`,
      op: '=',
      right: `${childAlias}.${child?.columns[0] ?? ''}`,
    },
  ]
}

/** 筛选的运算符。`contains` 生成 `LIKE '%值%'`；两个空值判断不需要填值。 */
export type FilterOp = '=' | '!=' | '>' | '>=' | '<' | '<=' | 'contains' | 'is null' | 'is not null'

export const FILTER_OPS: Array<{ value: FilterOp; label: string; needsValue: boolean }> = [
  { value: '=', label: '等于', needsValue: true },
  { value: '!=', label: '不等于', needsValue: true },
  { value: '>', label: '大于', needsValue: true },
  { value: '>=', label: '大于等于', needsValue: true },
  { value: '<', label: '小于', needsValue: true },
  { value: '<=', label: '小于等于', needsValue: true },
  { value: 'contains', label: '包含', needsValue: true },
  { value: 'is null', label: '为空', needsValue: false },
  { value: 'is not null', label: '不为空', needsValue: false },
]

/** 类型转换的目标类型（DuckDB 的类型名，界面上给中文说明）。 */
import { dtypeHint } from './dtypeLabels'
import { isNumericDtype } from './displayFormat'

export type CastTarget = 'INTEGER' | 'DECIMAL(18,4)' | 'DOUBLE' | 'VARCHAR' | 'DATE' | 'BOOLEAN'

export const CAST_TARGETS: Array<{ value: CastTarget; label: string; defaultSuffix: string }> = [
  { value: 'INTEGER', label: '整数', defaultSuffix: '整数' },
  { value: 'DECIMAL(18,4)', label: '小数', defaultSuffix: '小数' },
  { value: 'DOUBLE', label: '浮点数', defaultSuffix: '浮点' },
  { value: 'VARCHAR', label: '文本', defaultSuffix: '文本' },
  { value: 'DATE', label: '日期', defaultSuffix: '日期' },
  { value: 'BOOLEAN', label: '布尔', defaultSuffix: '布尔' },
]

/**
 * 预设片段（§4A G2 的"预设"，起步四种）。
 *
 * 为什么是这四种：它们覆盖了绝大多数"加工"——挑行（filter）、改类型（cast）、
 * 加一列（derive）、去重（dedup）。**没有** pivot/window：那两种要预览一遍才知道对不对，
 * 用下拉拼出来的东西一旦错了，用户只能看着一份奇怪的数据发呆。
 */
/**
 * 「计算」档的算法。**去重（DISTINCT）不是算法，是旁边那枚开关**——但只有部分算法吃它：
 * - `ok`   去重有意义：计数（`COUNT(DISTINCT 列)` 最常用）、平均值、求和（少见但合法）
 * - `noop` 去重不生效：最大值/最小值（`MAX(DISTINCT x)` ≡ `MAX(x)`）
 * - `no`   不适用：行数（`COUNT(*)` 没有列可去重）
 */
export type AggFn = 'sum' | 'count' | 'avg' | 'max' | 'min' | 'rows'

export const AGG_FN_LABELS: Record<AggFn, string> = {
  sum: '求和',
  count: '计数',
  avg: '平均值',
  max: '最大值',
  min: '最小值',
  rows: '行数',
}

/** 该算法吃了「去重」有没有意义（界面据此决定那枚开关能不能点）。 */
export const AGG_FN_DISTINCT: Record<AggFn, 'ok' | 'noop' | 'no'> = {
  sum: 'ok',
  count: 'ok',
  avg: 'ok',
  max: 'noop',
  min: 'noop',
  rows: 'no',
}

/** 聚合所在的那一列（窗口的 `PARTITION BY` 用它）。 */
export interface PartitionRef {
  /** **来源别名**（数据集名，如「订单」；SQL 里的 a/b/c 是它翻译过去的，不是这里填的）。 */
  alias: string
  /** 来源里的列名。 */
  column: string
}

/** 「计算」档：把某个来源的一个字段按某种算法汇成一列（默认套窗口）。 */
export interface AggFragment {
  kind: 'agg'
  /** 字段来自哪张表（来源别名）。 */
  table: string
  /** 来源里的列名；`fn === 'rows'` 时忽略。 */
  field: string
  /**
   * 计算方式。**新配的字段是空的**（`undefined`）：六枚都不预选，"不给默认值"是本仓的老规矩
   * ——默认选中的那一枚在文本列上会必然报错（`SUM(文本)`），而且用户根本没点过它。
   */
  fn?: AggFn
  /** 去重（只有 `AGG_FN_DISTINCT` 为 `ok` 时生效）。 */
  distinct?: boolean
  /**
   * 套不套窗口（默认套）：套了行数不变、每行附上"它所属分组"的汇总；
   * 不套就是真的分组聚合（整条查询按非聚合列 `GROUP BY`）。
   */
  window?: boolean
  /** 窗口按什么分组；不给就用**关联键**（左表那一侧）。 */
  partition?: PartitionRef[]
  /** 产物列名。 */
  name: string
}

/** 「维度」档的函数（用户定的一档：处理类函数——截取 / 拼接 / 合并空值 / 去空格 / 大写 / 小写）。 */
export type DimOp = 'substr' | 'concat' | 'coalesce' | 'trim' | 'upper' | 'lower'

export const DIM_OP_LABELS: Record<DimOp, string> = {
  substr: '截取',
  concat: '拼接',
  coalesce: '合并空值',
  trim: '去空格',
  upper: '大写',
  lower: '小写',
}

/**
 * 「维度」档：拿一列（拼接 / 合并空值可以好几列）做一次文本处理，产出一列。
 *
 * v1 的边界（都是刻意的）：
 * - **只从一张来源表上取字段**（`table`）——跨表拼接请用「高级」写 SQL；
 * - 每档只给最少的参数（截取给起止、拼接给连接符、合并空值给兜底文本），不铺十几个函数。
 */
export interface DimFragment {
  kind: 'dim'
  op: DimOp
  /** 字段来自哪张表（来源别名）。 */
  table: string
  /** 要处理的字段（拼接 / 合并空值是**多列**，第一格是主字段；其余档只用第一格）。 */
  fields: string[]
  /** 拼接用的连接符（空串 = 直接接）。 */
  sep?: string
  /** 截取：从第几个字开始（1 起）。 */
  start?: number
  /** 截取：取几个字（不给就到结尾）。 */
  length?: number
  /** 合并空值：全空时给什么（空串 = 不给兜底，结果就是 NULL）。 */
  fallback?: string
  /** 产物列名。 */
  name: string
}

/** 分桶的一档（按条件）：条件 + 这一档叫什么。顺序就是 `CASE WHEN` 的先后。 */
export interface BucketStep {
  op: FilterOp
  value: string
  /** 这一档的名字（产出的那一列就写它）。 */
  label: string
}

/** 「分桶」档的两种做法。 */
export type BucketMode = 'conds' | 'range'

/**
 * 「分桶」档：按条件或等宽区间生成一个 `CASE WHEN`，把一列数值/文本变成"几档"。
 *
 * 两件事**必须显式交代**（设计稿里钉的）：`nullLabel`（空值去哪一桶，留空 = 不单独成桶，
 * 跟着"其它"走）与 `elseLabel`（都不满足兜到哪）。
 */
export interface BucketFragment {
  kind: 'bucket'
  mode: BucketMode
  /** 拿哪张表的哪一列分桶。 */
  table: string
  field: string
  /** 按条件：一档一条（顺序 = `WHEN` 的先后）。 */
  conds: BucketStep[]
  /** 等宽区间：从 min 到 max 切成 bins 段。 */
  min?: number
  max?: number
  bins?: number
  /** 空值这一档叫什么（空串 = 不单独成桶）。 */
  nullLabel?: string
  /** 都不满足兜到哪一档（必填，缺了就不生成——"兜到哪"不能靠猜）。 */
  elseLabel: string
  /** 产物列名。 */
  name: string
}

/**
 * 界面/报错里怎么称呼这几类片段（`buildSql` 的 inert 文案前缀、列表里那枚大类徽章是另一套词）。
 */
export const FIELD_KIND_LABELS: Record<'cast' | 'derive' | 'agg' | 'dim' | 'bucket', string> = {
  cast: '改类型',
  derive: '派生列',
  agg: '计算列',
  dim: '维度列',
  bucket: '分桶列',
}

/** 判"还缺什么"时要知道的来源信息（列名与类型都是可选的：**不知道就不拦**）。 */
export interface FieldProblemSource {
  alias: string
  columns?: string[]
  dtypes?: Record<string, string>
}

export type Fragment =
  | { kind: 'filter'; field: string; op: FilterOp; value: string }
  | { kind: 'cast'; field: string; target: CastTarget }
  | { kind: 'derive'; name: string; expression: string }
  | { kind: 'dedup'; fields: string[] }
  | AggFragment
  | DimFragment
  | BucketFragment

/**
 * 一份来源里某一列的产物状态——**卡片字段列表改的就是它**。
 *
 * 「选字段」不是"选全部再在外面投影"，它就是这段 SELECT 的列清单：没勾的列**不进 SELECT**，
 * 改过名的列写 `AS`（用户："选字段，本质上是 sql 就选了其中的某个字段而已"）。
 */
export interface FieldRule {
  /** 进产物吗（没勾 = 这一列不进 SELECT）。 */
  visible: boolean
  /** 产物里的名字（用户起的；空/没有 → 用列名，不写 `AS`）。 */
  name?: string
}

/** 键 = 来源别名 → 列名 → 状态。没给到的列按"进产物、用列名"（默认全选）。 */
export type FieldRules = Record<string, Record<string, FieldRule>>

/** 一次生成的产物列冲突：名字撞了、而且用户还没给它起名字。 */
export interface FieldConflict {
  /** 来源别名（派生列没有表，这里是空串）。 */
  alias: string
  /** 来源里的列名（派生列是它的名字）。 */
  column: string
  /** 想用的产物名（撞了的那个）。 */
  name: string
  /** 与谁撞了（先到的那个名字）。 */
  conflictWith: string
}

/** 产物里的一列（= SELECT 清单里的一项，**定义**这一层就知道的东西）。 */
export interface ProductColumn {
  /** 来源别名（派生列没有表，这里是空串）。 */
  alias: string
  /** 来源里的列名（派生列是它自己的名字）。 */
  column: string
  /** 产物里的名字（`AS` 的那个名字；没改过名就是列名）。 */
  name: string
}

/**
 * 一处聚合的 SQL 调用（`fn === 'rows'` 时不需要列）。
 *
 * `fn` 是必给的：调用方先用 `fn === undefined` 把"还没选计算方式"拦在外面（`buildSql` 就是这么做的）。
 */
export function aggCallSql(
  f: Pick<AggFragment, 'fn' | 'distinct'> & { fn: AggFn },
  columnRef: string,
): string {
  const d = f.distinct === true && AGG_FN_DISTINCT[f.fn] === 'ok' ? 'DISTINCT ' : ''
  switch (f.fn) {
    case 'sum':
      return `SUM(${d}${columnRef})`
    case 'count':
      return `COUNT(${d}${columnRef})`
    case 'avg':
      return `AVG(${d}${columnRef})`
    case 'max':
      return `MAX(${columnRef})`
    case 'min':
      return `MIN(${columnRef})`
    case 'rows':
      return 'COUNT(*)'
  }
}

/**
 * 窗口按什么分组：**默认关联键**（每条关联条件里"左表那一侧"的列）。
 *
 * 为什么不按"主表所有列"：那等于没分组（同单的每一行都会各算各的）。关联键才是
 * "这一行属于哪个分组"的答案；星形 join 下它就是主表的键。
 */
export function defaultPartition(plan: JoinPlan): PartitionRef[] {
  const out: PartitionRef[] = []
  const seen = new Set<string>()
  for (const planned of plan.order) {
    // 与 `buildSql` 里的 `usable` 同一口径：两侧都拆得出"别名.列"才算配好
    const ready = planned.join.conditions.filter(
      (c) => splitRef(c.left) !== null && splitRef(c.right) !== null,
    )
    for (const c of ready) {
      const ref = splitRef(c.left)
      if (!ref) continue
      const key = `${ref.alias}.${ref.column}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ alias: ref.alias, column: ref.column })
    }
  }
  return out
}

/**
 * 分区片段 → `PARTITION BY a."订单ID", a."城市"`。
 *
 * `qualifierOf` 由 `buildSql` 传进来：**来源别名（订单）→ SQL 表别名（a）** 的翻译就这一处，
 * 不翻的话会写出 `"订单"."订单ID"` 这种把表名当限定名的 SQL（只有 FROM 里没起别名才跑得通）。
 */
export function partitionSql(cols: PartitionRef[], qualifierOf: (ref: string) => string): string {
  return `PARTITION BY ${cols
    .map((c) => `${qualifierOf(`${c.alias}.${c.column}`)}.${quoteIdent(c.column)}`)
    .join(', ')}`
}

/** 一次生成的结果。 */
export interface BuiltSql {
  sql: string
  /**
   * 产物会有哪些列、分别从哪来（顺序 = SELECT 的顺序）。
   *
   * 界面拿它画右列「输出字段」：**不必等一次预览**——"选字段"本来就写在 SQL 里，
   * 定义这一层已经知道产物长什么样了（预览给的是**数据**，改了定义就得重跑）。
   */
  columns: ProductColumn[]
  /**
   * 名字撞了、又还没起名字的列：**不猜**（不自动加后缀），这一列不进产物，界面把它标出来
   * 等人起名字或干脆去掉。用户："不给默认：那一行标红，让用户自己起名字"。
   */
  conflicts: FieldConflict[]
  /** 一列都没进产物（勾光了）：生成的 SELECT 是空的，界面要拦住。 */
  noColumns: boolean
  /** 还缺条件的关联（子表别名）；非空时不该拿生成结果去跑。 */
  missingConditions: string[]
  /**
   * 说了但没生效的片段（例如"转换的列被重名跳过了"）。
   *
   * 这类事必须说出来：界面上配了一条规则、生成的 SQL 里却没有它，用户看到的是
   * "我明明设了筛选却没生效"，比直接报错还难查。
   */
  inertFragments: string[]
  /**
   * 产物列名 → 它在 SELECT 里的那个**表达式**（不含 `AS "名字"`）。
   *
   * 给界面用：字段清单里每一行直接显示"这一列会变成什么 SQL"（用户："外面这里写生成的 sql 语句吧"），
   * 点它还能开一个只读小窗复制。出处就是这里生成的同一行 SELECT，所以界面不必自己再拼一遍、
   * 也不会和真跑的那段 SQL 说两样话。
   */
  exprByColumn: Record<string, string>
}

/**
 * 生成 SQL。**列清单 = 用户勾上的那些列**（卡片字段列表），主表在前、其余按链的顺序。
 *
 * 读不到字段（`columns` 为空）时对该来源用 `表别名.*`：这是唯一能在"还不知道有哪些列"
 * 时给出可用 SQL 的办法，界面会提示"字段还没读出来"。
 *
 * `rules` 就是"选字段"：没勾的列不进 SELECT、改过名的写 `AS`；名字撞了又还没起名字的列
 * **不猜**（进 `conflicts`，界面把它标红等人起名字）。
 *
 * `options.distinct` = 去重：就是给这段 SELECT 加个 `DISTINCT`（画布右上角那枚开关），
 * 不做 `GROUP BY` 那种"按某些列去重"的花样。
 */
export function buildSql(
  sources: VisualSource[],
  joins: JoinMap,
  fragments: Fragment[] = [],
  rules: FieldRules = {},
  options: { distinct?: boolean } = {},
): BuiltSql {
  const plan = joinPlan(sources, joins)
  if (!plan.root) {
    return {
      sql: '',
      columns: [],
      conflicts: [],
      noColumns: false,
      missingConditions: [],
      inertFragments: [],
      exprByColumn: {},
    }
  }

  /** 这次关联里的**全部**来源（顺序 = 画布上的顺序）：表别名按它编号，与卡片上的「表别名 b」一致。 */
  const all = [plan.root, ...plan.order.map((p) => p.source)]
  /** 这条条件真的能落进 `ON` 吗（两边都得是 `表.列`；`会员明细.` 这种半填的不算）。 */
  const usable = (c: JoinCondition) => splitRef(c.left) !== null && splitRef(c.right) !== null
  /**
   * **只有配好条件的线才进 FROM 链**。
   *
   * 没设条件的线：那一份来源既不在 `FROM/JOIN` 里、它的列也不进 SELECT、也就不参与"同名"判断
   * —— 用户报的："他都没有链接，为什么会先报字段的错呢？"：一条还没配条件的线，本来就不该让
   * 它的 44 列全冲进产物、先撞出 44 条同名。这种状态下界面只说一件事：**哪张表的关联条件没设好**
   * （线上写「未设条件」、键行写「未设键」、下一步按住）。
   */
  const joined = plan.order.filter((p) => p.join.conditions.some(usable))
  const chain = [plan.root, ...joined.map((p) => p.source)]
  /** 来源别名 → 表别名（按**全部来源**的序号给：中间那份没配条件时，后面的字母也不跳号）。 */
  const tableAliasOf = (alias: string): string => {
    const at = all.findIndex((s) => s.alias === alias)
    return tableAlias(at < 0 ? 0 : at)
  }

  // 「来源别名 → 表别名」的映射：条件是用能认的名字（订单.站点）写的，SQL 里用的是 a/b/c。
  // 不映射就会生成 `"订单"."站点" = "会员"."站点"` 这种把表名当限定名的写法——
  // 只有恰好在 FROM 里没起别名时才能跑通。
  const qualifiers = new Map<string, string>()
  all.forEach((source, i) => qualifiers.set(source.alias.toLowerCase(), tableAlias(i)))
  const qualifierOf = (ref: string): string => {
    const parts = splitRef(ref)
    if (!parts) return ref
    return qualifiers.get(parts.alias.toLowerCase()) ?? quoteIdent(parts.alias)
  }
  /** `a."列"`（片段用的是"别名.列"，SQL 里用表别名）。 */
  const columnSql = (ref: string): string => {
    const parts = splitRef(ref)
    if (!parts) return ref
    return `${qualifierOf(ref)}.${quoteIdent(parts.column)}`
  }
  const renderCondition = (condition: JoinCondition): string =>
    `${columnSql(condition.left)} ${condition.op} ${columnSql(condition.right)}`

  const conflicts: FieldConflict[] = []
  const missingConditions: string[] = []
  const inertFragments: string[] = []
  /** 已经进了 SELECT 的**产物列名**（大小写不敏感：DuckDB 的标识符比较就是这样）。 */
  const seen: string[] = []
  const selectLines: string[] = []
  const columns: ProductColumn[] = []
  /** 产物列名 → 它的 SELECT 表达式（见 `BuiltSql.exprByColumn`）。 */
  const exprByColumn: Record<string, string> = {}

  const casts = new Map(
    fragments
      .filter((f): f is Extract<Fragment, { kind: 'cast' }> => f.kind === 'cast')
      // 同上：只有真的写全了 `别名.列` 才算一条转换
      .filter((f) => splitRef(f.field) !== null)
      .map((f) => [f.field, f.target]),
  )

  /** 这一列进不进产物（没配过 = 进，与"新加进来的来源默认全选"一致）。 */
  const visibleOf = (alias: string, column: string) => rules[alias]?.[column]?.visible ?? true
  /** 这一列在产物里叫什么（没改名 = 列名）。 */
  const nameOf = (alias: string, column: string) => {
    const next = (rules[alias]?.[column]?.name ?? '').trim()
    return next === '' ? column : next
  }
  /**
   * 这个名字还能用吗：撞了就不猜（不自动加后缀），如实记进 `conflicts` —— 那一列不进产物，
   * 卡片上把它标红等人起名字，或者用户干脆把它勾掉。
   */
  const claim = (alias: string, column: string, name: string): boolean => {
    const hit = seen.find((s) => s.toLowerCase() === name.toLowerCase())
    if (hit !== undefined) {
      conflicts.push({ alias, column, name, conflictWith: hit })
      return false
    }
    seen.push(name)
    return true
  }

  chain.forEach((source, index) => {
    const alias = tableAlias(index)
    if (source.columns.length === 0) {
      // 字段未知：只能整体引用（"选字段"此时无从谈起，界面会提示字段还没读出来）
      selectLines.push(`${alias}.*`)
      return
    }
    for (const column of source.columns) {
      if (!visibleOf(source.alias, column)) continue // 没勾 = 不进 SELECT
      const name = nameOf(source.alias, column)
      if (!claim(source.alias, column, name)) continue
      columns.push({ alias: source.alias, column, name })
      const ref = `${source.alias}.${column}`
      // 类型转换换掉这一列的写法，**名字必须显式写出来**：DuckDB 对表达式列自动起的名字
      // 是 `CAST(a.gmv AS INTEGER)` 这种原文（实测），不写别名的话产物的列名就成了一坨 SQL。
      const target = casts.get(ref)
      const expr =
        target !== undefined
          ? `CAST(${alias}.${quoteIdent(column)} AS ${target})`
          : `${alias}.${quoteIdent(column)}`
      exprByColumn[name] = expr
      // 改过名 / 类型转换 → 显式 `AS`；没动过的列不加，读起来就是"这一列直接过去"
      selectLines.push(
        target !== undefined || name !== column ? `${expr} AS ${quoteIdent(name)}` : expr,
      )
    }
  })

  // 派生列：追加在最后（用户自己写表达式，我们不猜他的意图）
  for (const fragment of fragments) {
    if (fragment.kind !== 'derive') continue
    const name = fragment.name.trim()
    const expression = fragment.expression.trim()
    // 缺什么由**同一处口径**说了算（`fieldProblem`：校验、列表标记、这里都用它）
    const why = fieldProblem(fragment, sources)
    if (why !== null) {
      inertFragments.push(fragmentNotice(fragment, name, why))
      continue
    }
    // 派生列没有表，冲突里 `alias` 留空（界面据此把这一行说成"派生列「x」"）
    if (!claim('', name, name)) continue
    columns.push({ alias: '', column: name, name })
    exprByColumn[name] = `(${expression})`
    selectLines.push(`(${expression}) AS ${quoteIdent(name)}`)
  }

  // 分桶列：一列 → `CASE WHEN` 出来的几档
  for (const fragment of fragments) {
    if (fragment.kind !== 'bucket') continue
    const name = fragment.name.trim()
    const why = fieldProblem(fragment, sources)
    if (why !== null) {
      inertFragments.push(fragmentNotice(fragment, name, why))
      continue
    }
    const alias = fragment.table.trim()
    const field = fragment.field.trim()
    if (!claim('', name, name)) continue
    columns.push({ alias: '', column: name, name })
    const expr = bucketExprSql(fragment, columnSql(`${alias}.${field}`))
    exprByColumn[name] = expr
    selectLines.push(`${expr} AS ${quoteIdent(name)}`)
  }

  // 维度列：拿一列（拼接 / 合并空值可以好几列）做一次文本处理
  for (const fragment of fragments) {
    if (fragment.kind !== 'dim') continue
    const name = fragment.name.trim()
    const why = fieldProblem(fragment, sources)
    if (why !== null) {
      inertFragments.push(fragmentNotice(fragment, name, why))
      continue
    }
    const alias = fragment.table.trim()
    const fields = (fragment.fields ?? []).map((f) => f.trim()).filter((f) => f !== '')
    // 计算列没有表，冲突里 `alias` 留空（与其他派生列同一套说法）
    if (!claim('', name, name)) continue
    columns.push({ alias: '', column: name, name })
    const expr = dimExprSql(fragment, fields, (f) => columnSql(`${alias}.${f}`))
    exprByColumn[name] = expr
    selectLines.push(`${expr} AS ${quoteIdent(name)}`)
  }

  /**
   * **一条 SELECT 只能有一个形态**：套窗口（行数不变）或者不套窗口（整条查询 `GROUP BY` 塌成一行）。
   * 两个计算字段各选一种时，这样生成的 SQL 在 DuckDB 里跑不通
   * （实测：`column "z" must appear in the GROUP BY clause or must be part of an aggregate function`）。
   *
   * 处理方式：**照配置生成，只把这件事报出来**，不做兜底——
   * 用户："这个就提示用户跑不通，让他自己去修改就好了，不用给用户做兜底了，跑不通也是有可能的，
   * 不是所有配置都能兼容的"。所以这一段照每一条自己的 `window` 写，跑不通由生成结果自己承担。
   */
  const aggFragments = fragments.filter((f) => f.kind === 'agg')
  const mixedWindow =
    aggFragments.some((f) => f.window === false) && aggFragments.some((f) => f.window !== false)
  if (mixedWindow) {
    inertFragments.push(
      '有计算字段选了"不套窗口"、有字段套着窗口：一条查询只能选一种，这样生成的 SQL 跑不通',
    )
  }

  // 计算列（聚合）：默认套窗口（行数不变），不套窗口时才需要整条查询按非聚合列分组
  let needsGroupBy = false
  for (const fragment of fragments) {
    if (fragment.kind !== 'agg') continue
    const name = fragment.name.trim()
    const why = fieldProblem(fragment, sources)
    if (why !== null) {
      inertFragments.push(fragmentNotice(fragment, name, why))
      continue
    }
    const alias = fragment.table.trim()
    const fn = fragment.fn as AggFn
    const partition = fragment.partition ?? []
    // 计算列没有表，冲突里 `alias` 留空（与其他派生列同一套说法）
    if (!claim('', name, name)) continue
    columns.push({ alias: '', column: name, name })
    // 去重与窗口**可以同时用**：实测本仓这版 DuckDB（v1.5.5）支持窗口聚合里带 DISTINCT
    // （`SUM(DISTINCT x) OVER (PARTITION BY g)` 算出来的就是"组内不同值之和"）。
    // 真不支持的只有算法本身（`AGG_FN_DISTINCT`：最大值/最小值是 no-op、行数没有列）。
    const call = aggCallSql(
      { fn, distinct: fragment.distinct },
      columnSql(`${alias}.${fragment.field}`),
    )
    if (fragment.window === false) {
      needsGroupBy = true
      exprByColumn[name] = call
      selectLines.push(`${call} AS ${quoteIdent(name)}`)
    } else {
      const parts = partition.length > 0 ? partition : defaultPartition(plan)
      // 一个分组列都没有（单表且没配关联）→ `OVER ()`：整表一个值，语义仍然清楚
      const over = parts.length > 0 ? ` OVER (${partitionSql(parts, qualifierOf)})` : ' OVER ()'
      exprByColumn[name] = `${call}${over}`
      selectLines.push(`${call}${over} AS ${quoteIdent(name)}`)
    }
  }

  const lines: string[] = [options.distinct === true ? 'SELECT DISTINCT' : 'SELECT']
  const noColumns = selectLines.length === 0
  if (noColumns) {
    lines.push('  -- 一列都没勾')
  } else {
    lines.push(...selectLines.map((l) => `  ${l},`))
    lines[lines.length - 1] = lines[lines.length - 1].replace(/,$/, '')
  }
  lines.push(`FROM ${quoteIdent(plan.root.alias)} ${tableAlias(0)}`)

  // 每条 JOIN 都是一条线：左表恒为主表（`FROM` 那张）。**没设条件的线不进 FROM**（见上面
  // `joined`），这里只如实报出来：界面说"X 的关联条件没设好"并按住「下一步」。
  for (const planned of plan.order) {
    const { source, join } = planned
    const on = join.conditions.filter(usable).map((c) => renderCondition(c))
    if (on.length === 0) {
      // 一条条件都没设、或者条件行都在但列没选（半填）——两种都接不上，如实记一笔：
      // `joined` 已经把它挡在 FROM 之外，这里只是把"谁没配"报给界面。
      missingConditions.push(source.alias)
      continue
    }
    lines.push(
      `${JOIN_TYPES[join.type].sql} ${quoteIdent(source.alias)} ${tableAliasOf(source.alias)}`,
    )
    lines.push(`  ON ${on.join('\n  AND ')}`)
  }

  if (needsGroupBy) {
    // 分组键 = 所有**非聚合**的产物列（聚合列不参与分组）。一列都没有时是整表聚合（一行）。
    const aggNames = new Set(
      fragments.filter((f) => f.kind === 'agg').map((f) => quoteIdent(f.name.trim())),
    )
    const keys = selectLines
      .map((l) => {
        // 带别名的列**按别名分组**：`GROUP BY` 里只能写表达式或别名，**不能带 `AS`**
        // ——用户实测报的 `GROUP BY …, SUBSTRING(a."所属中心", 1, 1) AS "Test2"` 会让解析器报
        // `syntax error at or near "AS"`。（原来 `filter` 直接留下了整行原文，只在这条路上会带 AS。）
        const m = / AS (.+)$/.exec(l)
        return m ? m[1] : l
      })
      .filter((out) => !aggNames.has(out))
    if (keys.length > 0) lines.push(`GROUP BY ${keys.join(', ')}`)
  }

  const filters = fragments.filter(
    // 「只选了表、还没选列」（`会员.`）算半填：不进 WHERE（不然会写出 `a.""` 这种）
    (f): f is Extract<Fragment, { kind: 'filter' }> =>
      f.kind === 'filter' && splitRef(f.field) !== null,
  )
  if (filters.length > 0) {
    const where = filters.map((f) => renderFilter(f, columnSql))
    lines.push(`WHERE ${where.join('\n  AND ')}`)
  }

  const dedup = fragments.find(
    (f): f is Extract<Fragment, { kind: 'dedup' }> => f.kind === 'dedup' && f.fields.length > 0,
  )
  if (dedup) {
    // QUALIFY + row_number：不需要 ORDER BY（DISTINCT ON 必须配 ORDER BY，还得把键排到最前），
    // 也不会改变其余行的顺序。
    const keys = dedup.fields.map((f) => columnSql(f)).join(', ')
    lines.push(`QUALIFY row_number() OVER (PARTITION BY ${keys}) = 1`)
  }

  return {
    sql: `${lines.join('\n')}\n`,
    columns,
    conflicts,
    noColumns,
    missingConditions,
    inertFragments,
    exprByColumn,
  }
}

/**
 * inert 那句话：`计算列「X」还没选字段`。
 *
 * 前缀按片段种类（`FIELD_KIND_LABELS`），"缺什么"由 `fieldProblem` 给——**两处不再各写一份**。
 * 没名字的那一条不带「」里的空名（`派生列还没起名字`）。
 */
function fragmentNotice(fragment: Fragment, name: string, why: string): string {
  const kind = fragment.kind as keyof typeof FIELD_KIND_LABELS
  const label = FIELD_KIND_LABELS[kind] ?? '片段'
  return `${label}${name === '' ? '' : `「${name}」`}${why}`
}

/**
 * 分桶还缺什么（`null` = 配齐了）。**前端先拦**：让"没配好"停在定义层，不要等 DuckDB 报错。
 */
export function bucketProblem(fragment: BucketFragment): string | null {
  if (fragment.mode === 'range') {
    const { min, max, bins } = fragment
    const bad = (v: number | undefined) => v === undefined || !Number.isFinite(v)
    if (bad(min) || bad(max) || bad(bins)) return '还缺区间（最小 / 最大 / 切几段）'
    if (bins! < 1) return '切几段至少要 1 段'
    if (min! >= max!) return '最大的必须比最小的大'
    return null
  }
  if (fragment.conds.length === 0) return '还没加任何一档'
  if (fragment.conds.some((c) => c.label.trim() === '')) return '有一档还没起名字'
  if (
    fragment.conds.some(
      (c) =>
        FILTER_OPS.find((o) => o.value === c.op)?.needsValue !== false && c.value.trim() === '',
    )
  ) {
    return '有一档还没填值'
  }
  return null
}

/**
 * 分桶那句 `CASE WHEN`。
 *
 * 顺序：**空值先判**（`x IS NULL` 放最前面，免得被别的分支抢先）→ 各档 → `ELSE` 兜底。
 * 等宽区间那档用 `[a, b)` 的半开区间，最后一段闭到 max；比 min 还小的落在第一段里
 * （标签上写的就是这一段的上界），比 max 大的落进 `ELSE`。
 */
export function bucketExprSql(
  fragment: Pick<
    BucketFragment,
    'mode' | 'field' | 'conds' | 'min' | 'max' | 'bins' | 'nullLabel' | 'elseLabel'
  >,
  columnSqlText: string,
): string {
  const whens: string[] = []
  const nullLabel = (fragment.nullLabel ?? '').trim()
  if (nullLabel !== '') whens.push(`${columnSqlText} IS NULL THEN ${stringLiteral(nullLabel)}`)

  if (fragment.mode === 'range') {
    const min = fragment.min ?? 0
    const max = fragment.max ?? 0
    const bins = Math.max(1, Math.floor(fragment.bins ?? 1))
    const step = (max - min) / bins
    for (let i = 0; i < bins - 1; i += 1) {
      const lo = min + step * i
      const hi = min + step * (i + 1)
      whens.push(
        `${columnSqlText} < ${numberLiteral(hi)} THEN ${stringLiteral(`[${trimNum(lo)}, ${trimNum(hi)})`)}`,
      )
    }
    const lo = min + step * (bins - 1)
    whens.push(
      `${columnSqlText} <= ${numberLiteral(max)} THEN ${stringLiteral(`[${trimNum(lo)}, ${trimNum(max)}]`)}`,
    )
  } else {
    for (const cond of fragment.conds) {
      const value = cond.value.trim()
      const needsValue = FILTER_OPS.find((o) => o.value === cond.op)?.needsValue !== false
      let test: string
      if (cond.op === 'is null') test = `${columnSqlText} IS NULL`
      else if (cond.op === 'is not null') test = `${columnSqlText} IS NOT NULL`
      else if (cond.op === 'contains') test = `${columnSqlText} LIKE ${stringLiteral(`%${value}%`)}`
      else test = `${columnSqlText} ${cond.op} ${needsValue ? valueLiteral(value) : ''}`.trim()
      whens.push(`${test} THEN ${stringLiteral(cond.label.trim())}`)
    }
  }

  return `CASE WHEN ${whens.join(' WHEN ')} ELSE ${stringLiteral(fragment.elseLabel.trim())} END`
}

/** 数字写进 SQL：整数不写小数点（`100` 而不是 `100.0`），小数保留（并掐掉浮点尾巴）。 */
function numberLiteral(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(6)))
}

/** 区间标签里的数字：同上，另外把 `-0` 收成 `0`。 */
function trimNum(n: number): string {
  const v = Number.isInteger(n) ? n : Number(n.toFixed(6))
  return String(Object.is(v, -0) ? 0 : v)
}

/**
 * 这条片段**还缺什么**（`null` = 配齐了能生成）。
 *
 * **一处口径，四处用**：编辑卡那枚「保存」拦不拦、列表那一行标不标"没填完"、卡片里提示写哪一句、
 * 以及 `buildSql` 到底生成不生成这一列。以前是校验一处、生成另一处各写一份，已经漏过一次
 * （分桶没说"都不满足兜到哪"时，列表放行、`buildSql` 却把这一列悄悄丢掉）。
 *
 * 几个刻意的判断：
 * - 计算方式**不给默认**，没选就是没配好；选了但这一列算不了（文本列求和）也照样拦（`dtypes` 给到时才判）。
 * - **名字**（产物列名）必填；`cast` 没有"新列名"这个概念，所以不看它。
 * - 来源表不在了、列不在那张表上——都算没配好（`columns` 给到时才判）。
 */
export function fieldProblem(
  fragment: Fragment,
  sources: FieldProblemSource[] = [],
): string | null {
  const kind = fragment.kind
  if (kind === 'filter' || kind === 'dedup') return null
  if (kind === 'cast') {
    const column = splitRef(fragment.field)?.column ?? ''
    return column === '' ? '还没选字段' : null
  }
  if (fragment.name.trim() === '') return '还没起名字'
  if (kind === 'derive') {
    return fragment.expression.trim() === '' ? '还没写表达式' : null
  }
  const alias = fragment.table.trim()
  if (alias === '') return '还没选来源表'
  const source = sources.find((s) => s.alias === alias)
  if (sources.length > 0 && !source) return '来源表不在了'

  const known = (column: string): boolean =>
    source?.columns === undefined || source.columns.includes(column)

  if (kind === 'agg') {
    if (fragment.fn === undefined) return '还没选计算方式'
    if (fragment.fn !== 'rows' && fragment.field.trim() === '') return '还没选字段'
    if (fragment.fn !== 'rows' && !known(fragment.field.trim())) return '这一列不在来源表上'
    // 选了求和 / 平均值但这一列是文本：算不了（`dtypes` 没给到时**什么都不拦**）
    const dtype = source?.dtypes?.[fragment.field.trim()]
    if (fragment.fn !== 'rows' && dtype !== undefined && !AGG_FN_TYPES_OK[fragment.fn](dtype)) {
      return `「${fragment.field.trim()}」这一列是${dtypeHint(dtype)}，算不了${AGG_FN_LABELS[fragment.fn]}`
    }
    if (
      fragment.window !== false &&
      (fragment.partition ?? []).some((p) => p.column.trim() === '')
    ) {
      return '分组依据还缺字段'
    }
    return null
  }

  if (kind === 'dim') {
    const fields = fragment.fields ?? []
    if (fields.length === 0 || fields.some((f) => f.trim() === '')) return '还没选字段'
    if (fields.some((f) => !known(f.trim()))) return '这一列不在来源表上'
    return null
  }

  // 分桶：字段之上还有两件必须交代的事（空值那一档可以留空，兜底那一档不行）
  const field = fragment.field.trim()
  if (field === '') return '还没选字段'
  if (!known(field)) return '这一列不在来源表上'
  if (fragment.elseLabel.trim() === '') return '还没说"都不满足兜到哪"'
  return bucketProblem(fragment)
}

/**
 * 某种计算方式**对某一列类型**能不能算。今天只有"求和 / 平均值要数值列"这一条；
 * 判断复用 `isNumericDtype`（`lib/displayFormat.ts` 里那份，预览表右对齐用的也是它）。
 */
const AGG_FN_TYPES_OK: Record<AggFn, (dtype: string) => boolean> = {
  sum: isNumericDtype,
  avg: isNumericDtype,
  count: () => true,
  max: () => true,
  min: () => true,
  rows: () => true,
}

/** 界面与校验共用的入口：这种计算方式对某个列类型能不能算。 */
export function aggFnAcceptsDtype(fn: AggFn, dtype: string | undefined): boolean {
  return dtype === undefined || AGG_FN_TYPES_OK[fn](dtype)
}

/**
 * 维度列那句表达式。
 *
 * - 截取 `SUBSTRING(col, 从第几个, 取几个)`（没给长度就到结尾）；
 * - 拼接 `CONCAT(a, '-', b)`——用 `CONCAT` 而不是 `||`：**它有 NULL 就当空串**，
 *   拼"省+市"时某一格是空的不会把整列变成 NULL（那是 `||` 的行为）；
 * - 合并空值 `COALESCE(a, b, '兜底')`；
 * - 去空格 `TRIM(col)`；大写/小写 `UPPER(col)` / `LOWER(col)`。
 */
export function dimExprSql(
  fragment: Pick<DimFragment, 'op' | 'sep' | 'start' | 'length' | 'fallback'>,
  fields: string[],
  columnOf: (field: string) => string,
): string {
  const cols = fields.map(columnOf)
  switch (fragment.op) {
    case 'substr': {
      const start = Math.max(1, Math.floor(fragment.start ?? 1) || 1)
      const len = Math.floor(fragment.length ?? 0)
      return len >= 1
        ? `SUBSTRING(${cols[0]}, ${start}, ${len})`
        : `SUBSTRING(${cols[0]}, ${start})`
    }
    case 'concat': {
      const sep = fragment.sep ?? ''
      const parts: string[] = []
      cols.forEach((c, i) => {
        if (i > 0 && sep !== '') parts.push(stringLiteral(sep))
        parts.push(c)
      })
      return `CONCAT(${parts.join(', ')})`
    }
    case 'coalesce': {
      const fallback = (fragment.fallback ?? '').trim()
      return `COALESCE(${[...cols, ...(fallback === '' ? [] : [stringLiteral(fallback)])].join(', ')})`
    }
    case 'trim':
      return `TRIM(${cols[0]})`
    case 'upper':
      return `UPPER(${cols[0]})`
    case 'lower':
      return `LOWER(${cols[0]})`
  }
}

/** 一条筛选条件的 SQL 片段。 */
function renderFilter(
  filter: Extract<Fragment, { kind: 'filter' }>,
  columnSql: (ref: string) => string,
): string {
  const column = columnSql(filter.field)
  if (filter.op === 'is null' || filter.op === 'is not null') {
    return `${column} ${filter.op.toUpperCase()}`
  }
  if (filter.op === 'contains') {
    return `${column} LIKE ${stringLiteral(`%${filter.value.trim()}%`)}`
  }
  return `${column} ${filter.op} ${valueLiteral(filter.value)}`
}

/** 值是数字就原样写，否则当字符串字面量（单引号翻倍转义）。 */
export function valueLiteral(value: string): string {
  const text = value.trim()
  if (text !== '' && /^-?\d+(\.\d+)?$/.test(text)) return text
  return stringLiteral(text)
}

export function stringLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}
