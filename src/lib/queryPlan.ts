import type { QualityNote } from './quality'

/**
 * `QueryPlan` 家族的 DTO（与 Rust `domain/query_plan.rs` 一一对应）。
 *
 * 这个文件原来叫 `analysisApi.ts`（"图表分析 API"）。分析那一块停用后
 * （用户："全部停用、删掉，这块要好好重新规划的"），剩下的全是**复合数据集 / 模型**在用的
 * 公共类型：模型的输入里带一个可选的 `QueryPlan`，SQL 预览消费 `AnalysisRun`。
 *
 * 架构红线照旧：前端永远不提交 SQL 片段、文件路径或任意表达式；可视化配置由后端按版本的
 * schema 校验后自己拼参数化 SQL 在 DuckDB 里只读执行。
 */

/** 聚合白名单（与 Rust `Aggregation` 一一对应）。 */
export type Aggregation = 'sum' | 'avg' | 'min' | 'max' | 'count' | 'count_distinct'

/** 过滤操作符白名单（与 Rust `FilterOp` 一一对应）。 */
export type FilterOp =
  | 'eq'
  | 'ne'
  | 'gt'
  | 'ge'
  | 'lt'
  | 'le'
  | 'contains'
  | 'not_contains'
  | 'starts_with'
  | 'ends_with'
  | 'is_null'
  | 'is_not_null'
  | 'in'
  | 'not_in'

export type FilterLogic = 'and' | 'or'
export type SortDirection = 'asc' | 'desc'

/** 一个聚合指标。 */
export interface Measure {
  field: string
  agg: Aggregation
  /** 输出列名；缺省由后端生成 `{agg}_{field}`。 */
  alias?: string | null
}

/** 一条过滤条件。 */
export interface PlanFilter {
  field: string
  op: FilterOp
  value?: string | null
  /**
   * `in` / `not_in` 的候选值。
   *
   * 注意**不要**发 `null`：Rust 侧是 `Vec<String>`，`#[serde(default)]` 只容忍字段缺失，
   * 显式 null 会在 IPC 边界炸成 `invalid type: null, expected a sequence`（真机上报过）。
   * 不需要取值时给空数组。
   */
  values?: string[]
  /** 字符串比较是否区分大小写（默认 false）。 */
  case_sensitive?: boolean
  /** 与**前一条**条件的连接词（第一条忽略）。 */
  logic?: FilterLogic
}

export interface PlanSort {
  /** 维度名或指标输出名。 */
  field: string
  dir?: SortDirection
  nulls_first?: boolean
}

/**
 * 「每组取前 N 行」（2026-11-20，图表的 Top N）。
 *
 * 后端在 SQL 里套一层 `row_number() OVER (PARTITION BY … ORDER BY …)` 再筛 `__rn <= limit`；
 * `partition_by` 为空 = 全局 Top N（等价于 ORDER BY + LIMIT）。
 */
export interface PlanRank {
  /** 分组维度（输出列名）；空数组 = 不分组。 */
  partition_by: string[]
  /** 组内排序（维度名或指标输出名）。 */
  order: PlanSort
  /** 每组保留几行。 */
  limit: number
}

/**
 * 一个计算列（2026-11-20 图表的「自定义维度 / 指标」，与 Rust `CalcField` 同形）。
 *
 * **结构化描述，不是 SQL**：`agg(field) OVER (PARTITION BY partition_by)` 这层派生由 SQL
 * Builder 拼；这里只表达"用哪个字段、怎么算、按什么分组"。
 */
export interface PlanCalc {
  /** 名字：同时是引用名与输出列名。 */
  name: string
  field: string
  agg: Aggregation
  /** 窗口分组（空 = 整张表一组，每行都带同一个总量）。 */
  partition_by: string[]
}

/** 一次查询的完整描述 —— 也是会被持久化的形状。 */
export interface QueryPlan {
  version_id: string
  dimensions: string[]
  measures: Measure[]
  filters: PlanFilter[]
  order_by: PlanSort[]
  /** 行数上限；缺省 5000，上限 100000。 */
  limit?: number | null
  /** 每组取前 N 行；`null` / 缺省 = 不排名。 */
  rank?: PlanRank | null
  /** 计算列：SQL 先派生这一层，之后它们就像普通字段一样被引用。 */
  calc?: PlanCalc[]
}

/** 结果集的一列。 */
export interface QueryColumn {
  name: string
  /** 前端格式化用的类型：`string` / `integer` / `decimal` / `date` … */
  dtype: string
  /** 维度还是某个聚合。 */
  kind: 'dimension' | { measure: Aggregation }
}

export type QueryStatus = 'succeeded' | 'truncated' | 'failed'

/** 一次运行的记录。 */
export interface QueryRun {
  status: QueryStatus
  row_count: number
  elapsed_ms: number
  limit: number
  error?: string
}

/** 质量标记（统一形状，见 `lib/quality.ts`）。 */
export type { QualityCode, QualityNote } from './quality'

/** 一次查询的结果：列定义 + 行（每行按列顺序的数组）。 */
export interface QueryData {
  version_id: string
  columns: QueryColumn[]
  rows: unknown[][]
  run: QueryRun
  quality: QualityNote[]
}

/** 一条校验问题。 */
export interface PlanIssue {
  /** 出问题的位置：`dimensions[0]` / `measures[0]` / `filters[2]` / `limit`。 */
  target: string
  code: string
  message: string
}

/** 运行结果：要么有数据，要么有计划问题。 */
export interface AnalysisRun {
  data: QueryData | null
  issues: PlanIssue[]
}
