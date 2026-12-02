//! QueryPlan —— "要查什么"的强类型描述（P5 图表分析工作区）。
//!
//! 前端**只**提交这份描述：不能提交 SQL、文件路径或任意表达式。字段名与聚合都在
//! Rust 侧按 `DatasetVersion` 的 schema 校验（见 [`crate::services::query_plan`]），
//! 执行时由 SQL Builder 以参数化 + 安全引用拼装，并强制 LIMIT / 超时 / 结果上限。
//!
//! 这份 DTO 会被持久化（`query_plans` 表）并随图表分析一起重开，所以它必须是稳定的
//! 纯数据：没有派生字段、没有执行期信息（执行结果见 `QueryRun`）。

use crate::domain::dataset_field::FieldDtype;
use serde::{Deserialize, Deserializer, Serialize};

/// 把显式 `null` 也当成"空列表"。
///
/// `#[serde(default)]` 只处理**字段缺失**；前端把"这个操作符不需要取值"表达成
/// `values: null`，直接反序列化会失败在 IPC 边界上——
/// 真机上出现过：`invalid args \`plan\` for command \`run_query_plan\`: invalid type: null, expected a sequence`。
/// 前端已经改成不发 null，但 IPC 入参本来就该容错，两处都做。
fn null_to_empty<'de, D, T>(deserializer: D) -> Result<Vec<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Ok(Option::<Vec<T>>::deserialize(deserializer)?.unwrap_or_default())
}

/// 不传 `limit` 时的默认行数上限。
pub const DEFAULT_LIMIT: usize = 5_000;

/// `limit` 的硬上限：再大也不放开（结果要回前端，也要保住内存）。
pub const MAX_LIMIT: usize = 100_000;

/// 输出列名（含用户给的别名）允许的最大长度。
pub const MAX_OUTPUT_NAME_LEN: usize = 64;

/// 一次分析的完整描述。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub struct QueryPlan {
    /// 查哪个版本（`latest` / `pinned` 的解析发生在调用方，plan 里永远是具体版本）。
    pub version_id: String,
    /// 分组维度（字段名，来自该版本的 schema），先于指标输出。
    #[serde(default, deserialize_with = "null_to_empty")]
    pub dimensions: Vec<String>,
    /// 聚合指标。
    #[serde(default, deserialize_with = "null_to_empty")]
    pub measures: Vec<Measure>,
    /// 过滤条件（按顺序 AND / 逐条可标 OR）。
    #[serde(default, deserialize_with = "null_to_empty")]
    pub filters: Vec<PlanFilter>,
    /// 排序：只能引用维度名或指标输出名。
    #[serde(default, deserialize_with = "null_to_empty")]
    pub order_by: Vec<PlanSort>,
    /// 行数上限；`None` 用 [`DEFAULT_LIMIT`]。
    #[serde(default)]
    pub limit: Option<usize>,
    /// 「每组取前 N 行」（2026-11-20，图表的 Top N）：给了它就在 SQL 里套一层
    /// `row_number() OVER (PARTITION BY … ORDER BY …)`，只留每组前 N 行。
    /// 不分组时用 `partition_by: []`（= 全局 Top N，等价于 ORDER BY + LIMIT）。
    #[serde(default)]
    pub rank: Option<PlanRank>,
    /// 「自定义维度 / 指标」的计算列（2026-11-20）：先在这层派生出来，再当普通字段引用。
    #[serde(default, deserialize_with = "null_to_empty")]
    pub calc: Vec<CalcField>,
}

/// 一个计算列（图表的「自定义维度 / 指标」）。
///
/// **结构化描述，不是 SQL**：`agg(field) OVER (PARTITION BY …)` 这层派生由 SQL Builder 拼，
/// 字段名 / 聚合 / 分组仍然对着该版本的 schema 校验。前端只提交"算什么、按什么分组"。
///
/// 语义（只有一种，不搞两套）：**逐行派生一列** —— 结果就像表里多了一列 `name`，
/// 行 / 列 / 值都能引用它（当维度 = 按它分组；当指标 = 再聚合它）。
/// 不套 `PARTITION BY` 时是"整张表的总量"，每行都带同一个值。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub struct CalcField {
    /// 计算列的名字（也是它在行 / 列 / 值里的引用名与输出列名）。
    pub name: String,
    /// 来源字段（该版本 schema 里的一个字段）。
    pub field: String,
    pub agg: Aggregation,
    /// 窗口分组：这些维度各自相同的行为一组（空 = 整张表一组）。
    #[serde(default, deserialize_with = "null_to_empty")]
    pub partition_by: Vec<String>,
}

/// 分组取前 N：`PARTITION BY partition_by ORDER BY order` 里取前 `limit` 行。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub struct PlanRank {
    /// 分组维度（输出列名）；空 = 整张表一组（全局 Top N）。
    #[serde(default, deserialize_with = "null_to_empty")]
    pub partition_by: Vec<String>,
    /// 组内排序（维度名或指标输出名）。
    pub order: PlanSort,
    /// 每组保留几行（1..=MAX_LIMIT）。
    pub limit: usize,
}

/// 一个聚合指标。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub struct Measure {
    /// 被聚合的字段名。
    pub field: String,
    pub agg: Aggregation,
    /// 输出列名；缺省为 `{agg}_{field}`（如 `sum_gmv`）。
    #[serde(default)]
    pub alias: Option<String>,
}

/// 聚合函数白名单。
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Aggregation {
    Sum,
    Avg,
    Min,
    Max,
    /// 非空计数。
    Count,
    CountDistinct,
}

impl Aggregation {
    pub fn as_str(&self) -> &'static str {
        match self {
            Aggregation::Sum => "sum",
            Aggregation::Avg => "avg",
            Aggregation::Min => "min",
            Aggregation::Max => "max",
            Aggregation::Count => "count",
            Aggregation::CountDistinct => "count_distinct",
        }
    }

    /// 该聚合是否只能用在数值字段上（`sum` / `avg`）。
    pub fn requires_numeric(&self) -> bool {
        matches!(self, Aggregation::Sum | Aggregation::Avg)
    }

    /// 该聚合是否对字段类型没有要求（`count` 系列）。
    pub fn accepts_any_dtype(&self) -> bool {
        matches!(self, Aggregation::Count | Aggregation::CountDistinct)
    }
}

/// 过滤操作符白名单。
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FilterOp {
    Eq,
    Ne,
    Gt,
    Ge,
    Lt,
    Le,
    Contains,
    NotContains,
    StartsWith,
    EndsWith,
    IsNull,
    IsNotNull,
    In,
    NotIn,
}

impl FilterOp {
    /// 需要 `value` 的操作符（`is_null` / `in` 系列除外）。
    pub fn needs_value(&self) -> bool {
        !matches!(
            self,
            FilterOp::IsNull | FilterOp::IsNotNull | FilterOp::In | FilterOp::NotIn
        )
    }

    /// 需要 `values` 的操作符。
    pub fn needs_values(&self) -> bool {
        matches!(self, FilterOp::In | FilterOp::NotIn)
    }

    /// 只对字符串有意义的操作符。
    pub fn string_only(&self) -> bool {
        matches!(
            self,
            FilterOp::Contains | FilterOp::NotContains | FilterOp::StartsWith | FilterOp::EndsWith
        )
    }

    /// 只对可比较的大小的类型（数值 / 日期时间）有意义的操作符。
    pub fn ordered_only(&self) -> bool {
        matches!(
            self,
            FilterOp::Gt | FilterOp::Ge | FilterOp::Lt | FilterOp::Le
        )
    }
}

/// 条件之间的连接词。
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum Logic {
    #[default]
    And,
    Or,
}

/// 一条过滤条件。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub struct PlanFilter {
    pub field: String,
    pub op: FilterOp,
    #[serde(default)]
    pub value: Option<String>,
    /// `in` / `not_in` 的取值列表。
    #[serde(default, deserialize_with = "null_to_empty")]
    pub values: Vec<String>,
    /// 字符串比较是否区分大小写（默认 false = 不区分）。
    #[serde(default)]
    pub case_sensitive: bool,
    /// 与**前一条**条件的连接词（第一条忽略）。
    #[serde(default)]
    pub logic: Logic,
}

/// 排序方向。
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum SortDirection {
    #[default]
    Asc,
    Desc,
}

/// 一条排序规则。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub struct PlanSort {
    /// 维度名或指标输出名。
    pub field: String,
    #[serde(default)]
    pub dir: SortDirection,
    #[serde(default)]
    pub nulls_first: bool,
}

// ── 校验产物 ────────────────────────────────────────────────────────────────

/// schema 里的一个字段（校验器的输入；由调用方从版本字段表构造）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlanFieldRef {
    pub name: String,
    pub dtype: FieldDtype,
}

/// 通过校验的指标：字段已解析、输出列名已定死。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedMeasure {
    pub field: PlanFieldRef,
    pub agg: Aggregation,
    pub output: String,
}

/// 通过校验的排序目标：只能引用维度或指标输出列（原名 + 方向）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ValidatedSort {
    Dimension {
        name: String,
        dir: SortDirection,
        nulls_first: bool,
    },
    /// 指标输出列名。
    Measure {
        name: String,
        dir: SortDirection,
        nulls_first: bool,
    },
}

impl ValidatedSort {
    pub fn name(&self) -> &str {
        match self {
            ValidatedSort::Dimension { name, .. } | ValidatedSort::Measure { name, .. } => name,
        }
    }

    pub fn dir(&self) -> SortDirection {
        match self {
            ValidatedSort::Dimension { dir, .. } | ValidatedSort::Measure { dir, .. } => *dir,
        }
    }

    pub fn nulls_first(&self) -> bool {
        match self {
            ValidatedSort::Dimension { nulls_first, .. }
            | ValidatedSort::Measure { nulls_first, .. } => *nulls_first,
        }
    }
}

/// 输出列的类型：维度还是某个聚合。
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum OutputKind {
    Dimension,
    Measure(Aggregation),
}

/// 结果集的一列（顺序即输出顺序：维度在前、指标在后）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OutputColumn {
    pub name: String,
    pub kind: OutputKind,
}

/// 校验通过的完整计划：执行层（SQL Builder / Executor）只吃这个，不再看原始 DTO。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedQueryPlan {
    pub version_id: String,
    pub dimensions: Vec<PlanFieldRef>,
    pub measures: Vec<ValidatedMeasure>,
    pub filters: Vec<PlanFilter>,
    pub order_by: Vec<ValidatedSort>,
    /// 已解析并夹取过的行数上限。
    pub limit: usize,
    /// 校验过的「每组前 N 行」。
    pub rank: Option<ValidatedRank>,
    /// 校验过的计算列（SQL Builder 先派生这一层，再按普通字段引用）。
    pub calc: Vec<ValidatedCalc>,
    pub output_columns: Vec<OutputColumn>,
}

/// 校验过的计算列：来源字段与分组维度都已经落成 schema 里的字段。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedCalc {
    pub name: String,
    pub field: PlanFieldRef,
    pub agg: Aggregation,
    pub partition_by: Vec<PlanFieldRef>,
}

/// 校验过的分组取前 N（维度已确认属于本次查询的输出维度）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedRank {
    pub partition_by: Vec<String>,
    pub order: ValidatedSort,
    pub limit: usize,
}

/// 校验问题代码（UI 可据此给不同提示/修复入口）。
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PlanIssueCode {
    /// 没给 version_id。
    NoVersion,
    /// 既没有维度也没有指标。
    EmptyPlan,
    /// 字段不在该版本的 schema 里。
    UnknownField,
    /// 该聚合不支持这种字段类型（如字符串 sum）。
    NotAggregatable,
    /// 该字段不能作为分组维度。
    NotGroupable,
    /// 操作符与字段类型不匹配（如字符串 > / 布尔 contains）。
    BadOperator,
    /// 缺少 value / values，或该操作符不该带值。
    BadFilterValue,
    /// 别名非法（空、太长、含引号/分号等）。
    BadAlias,
    /// 输出列名重复。
    DuplicateOutput,
    /// 排序列引用了不存在的维度或指标。
    UnknownOrderBy,
    /// limit 越界。
    LimitOutOfRange,
    /// 「每组前 N 行」的分组维度 / 排序列不合法。
    BadRank,
    /// 输出列过多（拖垮前端表格）。
    TooManyOutputs,
    /// 手写 SQL 没通过只读校验（`target` 固定为 `sql`）。
    ///
    /// 与其它 code 的区别：它描述的是**文本层**的不合法（多语句 / 写操作 / 文件函数），
    /// 在字段级校验之前就已经判定，所以一条 SQL 只会产生一组这样的问题，且没有
    /// 可标红的字段。执行侧不会因为这条问题收到任何 SQL。
    InvalidSql,
}

/// 一条校验问题：一次返回全部问题，UI 可以逐个字段标红而不是"只报第一个"。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub struct PlanIssue {
    /// 出问题的位置，如 `dimensions[0]` / `measures.gmv` / `filters[2]` / `limit`。
    pub target: String,
    pub code: PlanIssueCode,
    /// 面向用户的中文说明。
    pub message: String,
}
