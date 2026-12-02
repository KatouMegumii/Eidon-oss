//! QueryPlan → DuckDB SQL（P5，纯字符串拼装，不碰连接）。
//!
//! 所有**用户可控**的东西都不进 SQL 文本：
//! - 标识符（字段名、指标别名）只在 `DatasetVersion` 的 schema 里出现过、且经
//!   [`crate::services::query_plan::validate`] 校验过；这里再做一层双引号引用
//!   （内部 `"` → `""`），所以即使字段名里带引号/空格也不会越界。
//! - 取值一律走 `?n` 参数绑定；数值/日期/布尔字段额外 `TRY_CAST`，避免
//!   VARCHAR 参数与列类型比较时的隐式转换报错，且非法输入退化为 NULL（不匹配）
//!   而不是抛错。
//! - 聚合函数、操作符、排序方向都只来自枚举，没有任何字符串插值。
//!
//! WHERE 的每个条件都被括号包裹，并逐条左结合展开（`((c1 AND c2) OR c3)`），
//! 这样 SQL 的优先级不会和用户看到的顺序产生歧义。

use crate::domain::dataset_field::FieldDtype;
use crate::domain::query_plan::{
    Aggregation, FilterOp, Logic, PlanFilter, SortDirection, ValidatedQueryPlan,
};
use crate::error::AppError;
// 这两份映射**只有一处实现**（在导入侧）：以前这里各抄了一份，逐字节相同。
use crate::services::file_ingest::{dtype_of, preview_cast_target};

/// 拼好的 SQL + 按顺序绑定的参数（`?1`、`?2` …）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SqlQuery {
    pub sql: String,
    pub params: Vec<String>,
    /// 哪个参数是**行数上限**（1 起）。
    ///
    /// 内联参数时它必须写成裸数字（`LIMIT 10`），其余参数要写成带引号的字面量
    /// （`lower('app')`）。靠"最后一个参数就是 limit"这种隐式约定太脆，所以显式带着走。
    pub limit_param: Option<usize>,
}

/// 一次查询的**数据来源**：版本 Parquet + 可见字段映射。
///
/// `visible` 用可见字段名（前端/plan 里的名字），ordinal 指向 Parquet 的原始列——
/// 与 `read_parquet_preview` 的约定一致（字段可重命名、可隐藏）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourceColumns {
    /// 已经转义好的 `read_parquet('…')` 表达式。
    pub parquet_expr: String,
    /// Parquet 原始列名（按 ordinal 排列）。
    pub names: Vec<String>,
    /// Parquet 原始列的 DuckDB 类型。
    pub types: Vec<String>,
    /// `(ordinal, 可见字段名, 字段类型)`。
    pub visible: Vec<(u32, String, FieldDtype)>,
}

impl SourceColumns {
    /// 把路径转成 `read_parquet('…')`：Windows 反斜杠归一为 `/`，单引号翻倍。
    pub fn parquet_expr(path: &std::path::Path) -> String {
        let escaped = path
            .to_string_lossy()
            .replace('\\', "/")
            .replace('\'', "''");
        format!("read_parquet('{escaped}')")
    }

    /// 可见字段名 → 引用后的列表达式（用户改过 dtype 时按新类型 CAST）。
    pub fn column_expr(&self, field_name: &str) -> Option<String> {
        let (ordinal, _, dtype) = self.visible.iter().find(|(_, n, _)| n == field_name)?;
        let i = *ordinal as usize;
        let original = self.names.get(i)?;
        let quoted = quote_ident(original);
        let original_dtype = self.types.get(i).map(|t| dtype_of(t))?;
        if *dtype == original_dtype {
            return Some(quoted);
        }
        match preview_cast_target(dtype) {
            Some(target) => Some(format!("TRY_CAST({quoted} AS {target})")),
            None => Some(quoted),
        }
    }
}

/// 把 `build_sql` 生成的 `?n` 占位符**内联**成字面量，得到可读、可直接运行的 SQL。
///
/// 用途：给用户看"可视化配置对应的 SQL"，以及让用户在那段文本上继续手改。
/// 参数仍然放在字面量里（而不是塞进 `?n` 列表）是因为：用户要读得懂、复制得走、
/// 改得动；构建时生成的 `TRY_CAST(… AS DOUBLE)` 外壳会保留，所以类型语义不变。
///
/// 按下标**从大到小**替换，避免 `?1` 命中 `?10` 的前缀。
pub fn inline_params(query: &SqlQuery) -> String {
    let mut out = query.sql.clone();
    let limit_param = query.limit_param.unwrap_or(0);
    for i in (0..query.params.len()).rev() {
        let placeholder = format!("?{}", i + 1);
        if !out.contains(&placeholder) {
            continue;
        }
        let raw = &query.params[i];
        // 行数上限写成裸数字（`LIMIT 10`）；其余写成字符串字面量（引号翻倍转义）。
        let literal = if i + 1 == limit_param {
            raw.clone()
        } else {
            format!("'{}'", raw.replace('\'', "''"))
        };
        out = out.replace(&placeholder, &literal);
    }
    out
}

/// 拼一条 SELECT。
///
/// `fetch_limit` 是**引擎侧**读取的行数（executor 传 `limit + 1` 用来探测截断）。
pub fn build_sql(
    plan: &ValidatedQueryPlan,
    src: &SourceColumns,
    fetch_limit: usize,
) -> Result<SqlQuery, AppError> {
    let mut params: Vec<String> = Vec::new();
    // 数据来源：有计算列时先派生一层（`SELECT *, … FROM parquet`），之后它们就是普通列。
    let from_expr = from_expr(plan, src)?;
    let col_of = |name: &str| -> Option<String> {
        if plan.calc.iter().any(|c| c.name == name) {
            return Some(quote_ident(name));
        }
        src.column_expr(name)
    };

    // ── SELECT：维度列直出，指标列聚合 ──
    let mut projection: Vec<String> = Vec::new();
    for dim in &plan.dimensions {
        let expr = col_of(&dim.name)
            .ok_or_else(|| AppError::InvalidInput(format!("字段不在该版本中：{}", dim.name)))?;
        projection.push(format!("{expr} AS {}", quote_ident(&dim.name)));
    }
    for measure in &plan.measures {
        let expr = col_of(&measure.field.name).ok_or_else(|| {
            AppError::InvalidInput(format!("字段不在该版本中：{}", measure.field.name))
        })?;
        let agg = match measure.agg {
            Aggregation::CountDistinct => format!("COUNT(DISTINCT {expr})"),
            other => format!("{}({expr})", other.as_str().to_uppercase()),
        };
        projection.push(format!("{agg} AS {}", quote_ident(&measure.output)));
    }

    // ── WHERE：每个条件一个括号，逐条左结合 ──
    let mut where_sql = String::new();
    for (i, filter) in plan.filters.iter().enumerate() {
        let cond = condition_sql(filter, src, &mut params)?;
        where_sql = if i == 0 {
            format!("({cond})")
        } else {
            let logic = match filter.logic {
                Logic::And => "AND",
                Logic::Or => "OR",
            };
            format!("({where_sql} {logic} ({cond}))")
        };
    }

    // ── GROUP BY：按维度在 SELECT 里的序号（维度先输出，所以就是 1..n）──
    let group_by = if plan.dimensions.is_empty() {
        String::new()
    } else {
        let ordinals: Vec<String> = (1..=plan.dimensions.len()).map(|i| i.to_string()).collect();
        format!(" GROUP BY {}", ordinals.join(", "))
    };

    // ── ORDER BY：只能引用输出列名（维度名 / 指标别名）──
    let mut order_parts: Vec<String> = Vec::new();
    for sort in &plan.order_by {
        let dir = match sort.dir() {
            SortDirection::Desc => "DESC",
            SortDirection::Asc => "ASC",
        };
        let nulls = if sort.nulls_first() {
            "NULLS FIRST"
        } else {
            "NULLS LAST"
        };
        order_parts.push(format!("{} {dir} {nulls}", quote_ident(sort.name())));
    }
    let order_by = if order_parts.is_empty() {
        String::new()
    } else {
        format!(" ORDER BY {}", order_parts.join(", "))
    };

    let where_clause = if where_sql.is_empty() {
        String::new()
    } else {
        format!(" WHERE {where_sql}")
    };

    // ── 每组取前 N 行：套一层 row_number()（2026-11-20，图表 Top N）──
    //
    // 不用 QUALIFY：这条 SQL 还要能被"看到配置对应的 SQL"原样复制出去，
    // 子查询在所有 DuckDB 版本上都成立。外层只投影输出列，`__rn` 是内部列、不外泄。
    // 参数顺序也照顾可读性：先「每组几行」、再「总上限」。
    if let Some(rank) = &plan.rank {
        let mut inner_projection = projection.clone();
        inner_projection.push(format!(
            "row_number() OVER ({}) AS {}",
            rank_window(rank),
            quote_ident(RANK_COLUMN)
        ));
        let rn_idx = params.len() + 1;
        params.push(rank.limit.to_string());
        let limit_idx = params.len() + 1;
        params.push(i64::try_from(fetch_limit).unwrap_or(i64::MAX).to_string());
        let limit_sql = format!(" LIMIT ?{limit_idx}");
        let outer: Vec<String> = plan
            .output_columns
            .iter()
            .map(|c| quote_ident(&c.name))
            .collect();
        return Ok(SqlQuery {
            sql: format!(
                "SELECT {} FROM (SELECT {} FROM {}{where_clause}{group_by}) WHERE {} <= ?{rn_idx}{order_by}{limit_sql}",
                outer.join(", "),
                inner_projection.join(", "),
                from_expr,
                quote_ident(RANK_COLUMN),
            ),
            params,
            limit_param: Some(limit_idx),
        });
    }

    let limit_idx = params.len() + 1;
    params.push(i64::try_from(fetch_limit).unwrap_or(i64::MAX).to_string());
    let limit_sql = format!(" LIMIT ?{limit_idx}");

    Ok(SqlQuery {
        sql: format!(
            "SELECT {} FROM {}{where_clause}{group_by}{order_by}{limit_sql}",
            projection.join(", "),
            from_expr
        ),
        params,
        limit_param: Some(limit_idx),
    })
}

/// 计算列的派生层。
///
/// 有计算列时数据来源变成 `(SELECT *, <expr> AS <name> … FROM read_parquet(…))`：
/// 外面那层照旧按维度 / 指标 / WHERE / GROUP BY 写，SQL 结构一点没变。
/// 表达式里的列名都经 [`SourceColumns::column_expr`] 引用（带 dtype 的 `TRY_CAST`），
/// 聚合函数只来自枚举 —— 用户可控的只有"用哪个字段、哪种聚合、按哪些维度分组"。
fn from_expr(plan: &ValidatedQueryPlan, src: &SourceColumns) -> Result<String, AppError> {
    if plan.calc.is_empty() {
        return Ok(src.parquet_expr.clone());
    }
    let mut exprs: Vec<String> = Vec::new();
    for c in &plan.calc {
        let col = src.column_expr(&c.field.name).ok_or_else(|| {
            AppError::InvalidInput(format!("字段不在该版本中：{}", c.field.name))
        })?;
        // 校验层已经挡掉 `count_distinct`（窗口不支持 DISTINCT），这里只拼白名单里的那几种。
        let call = format!("{}({col})", c.agg.as_str().to_uppercase());
        let window = if c.partition_by.is_empty() {
            "()".to_string()
        } else {
            let parts: Vec<String> = c
                .partition_by
                .iter()
                .map(|p| {
                    src.column_expr(&p.name)
                        .unwrap_or_else(|| quote_ident(&p.name))
                })
                .collect();
            format!("(PARTITION BY {})", parts.join(", "))
        };
        exprs.push(format!("{call} OVER {window} AS {}", quote_ident(&c.name)));
    }
    Ok(format!(
        "(SELECT *, {} FROM {})",
        exprs.join(", "),
        src.parquet_expr
    ))
}

/// 分组取前 N 用的内部列名。
const RANK_COLUMN: &str = "__rn";

/// `PARTITION BY … ORDER BY …` 子句体（分组为空 = 全局，只有 ORDER BY）。
fn rank_window(rank: &crate::domain::query_plan::ValidatedRank) -> String {
    let dir = match rank.order.dir() {
        SortDirection::Desc => "DESC",
        SortDirection::Asc => "ASC",
    };
    let nulls = if rank.order.nulls_first() {
        "NULLS FIRST"
    } else {
        "NULLS LAST"
    };
    let order = format!("ORDER BY {} {dir} {nulls}", quote_ident(rank.order.name()));
    if rank.partition_by.is_empty() {
        order
    } else {
        let parts: Vec<String> = rank.partition_by.iter().map(|n| quote_ident(n)).collect();
        format!("PARTITION BY {} {order}", parts.join(", "))
    }
}

/// 单条过滤条件 → SQL 片段（值进 `params`）。
/// 单条 `PlanFilter` → 参数化 SQL 条件（`build_sql` 用）。
///
/// ⚠️ **另有一份"界面筛选 → WHERE"的实现**：`file_ingest::build_filter_where`（163 行）。
/// 两者都做"括号化 + 逐条左结合 + 参数池 + 数值列才允许比较操作符"，但**输入 DTO 与语义不同**
/// （这里收 `QueryPlan` 的 `PlanFilter`、支持 `case_sensitive` 折叠；那边收界面 `FilterGroup`、
/// 支持嵌套分组与 `keep_matching`），所以 2026-10-14 code review **决定不合并** ——
/// 那是查询正确性代码、两边都没有直接测试，为整洁而合并风险不对等。
/// **但改过滤语义时两处都要看**：这是本仓唯一一处"同一语义写了两遍"的遗留。
fn condition_sql(
    filter: &PlanFilter,
    src: &SourceColumns,
    params: &mut Vec<String>,
) -> Result<String, AppError> {
    let field = src
        .visible
        .iter()
        .find(|(_, n, _)| n == &filter.field)
        .map(|(_, _, d)| d.clone())
        .ok_or_else(|| AppError::InvalidInput(format!("字段不在该版本中：{}", filter.field)))?;
    let col = src
        .column_expr(&filter.field)
        .ok_or_else(|| AppError::InvalidInput(format!("字段不在该版本中：{}", filter.field)))?;

    // 字符串比较默认不区分大小写（与 plan 的 case_sensitive 语义一致）。
    let fold = field == FieldDtype::String && !filter.case_sensitive;
    let lhs = if fold {
        format!("lower({col})")
    } else {
        col.clone()
    };
    let value = || filter.value.clone().unwrap_or_default();

    Ok(match filter.op {
        FilterOp::IsNull => format!("{col} IS NULL"),
        FilterOp::IsNotNull => format!("{col} IS NOT NULL"),
        FilterOp::Eq | FilterOp::Ne => {
            let p = bind(params, value(), &field, fold);
            let op = if matches!(filter.op, FilterOp::Eq) {
                "="
            } else {
                "<>"
            };
            format!("{lhs} {op} {p}")
        }
        FilterOp::Gt | FilterOp::Ge | FilterOp::Lt | FilterOp::Le => {
            let op = match filter.op {
                FilterOp::Gt => ">",
                FilterOp::Ge => ">=",
                FilterOp::Lt => "<",
                _ => "<=",
            };
            format!("{lhs} {op} {}", bind(params, value(), &field, false))
        }
        FilterOp::Contains | FilterOp::NotContains => {
            let p = bind(params, value(), &field, fold);
            let call = format!("contains({lhs}, {p})");
            if matches!(filter.op, FilterOp::Contains) {
                call
            } else {
                format!("NOT {call}")
            }
        }
        FilterOp::StartsWith | FilterOp::EndsWith => {
            let p = bind(params, value(), &field, fold);
            let fn_name = if matches!(filter.op, FilterOp::StartsWith) {
                "starts_with"
            } else {
                "ends_with"
            };
            format!("{fn_name}({lhs}, {p})")
        }
        FilterOp::In | FilterOp::NotIn => {
            let values: Vec<String> = filter
                .values
                .iter()
                .filter(|v| !v.trim().is_empty())
                .cloned()
                .collect();
            if values.is_empty() {
                return Err(AppError::InvalidInput("IN 条件缺少候选值".into()));
            }
            let mut placeholders: Vec<String> = Vec::with_capacity(values.len());
            for v in values {
                placeholders.push(bind(params, v, &field, fold));
            }
            let list = placeholders.join(", ");
            if matches!(filter.op, FilterOp::In) {
                format!("{lhs} IN ({list})")
            } else {
                format!("{lhs} NOT IN ({list})")
            }
        }
    })
}

/// 绑定一个参数并返回它的占位符（数值/日期/布尔加 `TRY_CAST`）。
fn bind(params: &mut Vec<String>, value: String, field: &FieldDtype, fold: bool) -> String {
    let idx = params.len() + 1;
    params.push(value);
    let base = match cast_target(field) {
        Some(t) => format!("TRY_CAST(?{idx} AS {t})"),
        None => format!("?{idx}"),
    };
    if fold {
        format!("lower({base})")
    } else {
        base
    }
}

/// 双引号引用标识符（内部双引号翻倍）。
///
/// `pub(crate)`：手写 SQL 执行侧注册来源视图时（[`crate::services::sql_analysis`]）
/// 要用同一份引用规则，避免出现「一处翻倍、一处没翻倍」的引用漏洞。
pub(crate) fn quote_ident(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

/// 参数绑定时的目标类型：让 VARCHAR 参数与列类型可直接比较。
fn cast_target(dtype: &FieldDtype) -> Option<&'static str> {
    match dtype {
        FieldDtype::Integer => Some("BIGINT"),
        FieldDtype::Decimal | FieldDtype::Float => Some("DOUBLE"),
        FieldDtype::Boolean => Some("BOOLEAN"),
        FieldDtype::Date => Some("DATE"),
        FieldDtype::Time => Some("TIME"),
        FieldDtype::Timestamp => Some("TIMESTAMP"),
        FieldDtype::String | FieldDtype::Json | FieldDtype::Unknown => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::query_plan::{
        Logic, Measure, PlanFieldRef, PlanSort, QueryPlan, SortDirection,
    };
    use crate::services::query_plan::validate;

    fn schema() -> Vec<PlanFieldRef> {
        vec![
            PlanFieldRef {
                name: "站点".into(),
                dtype: FieldDtype::String,
            },
            PlanFieldRef {
                name: "gmv".into(),
                dtype: FieldDtype::Decimal,
            },
            PlanFieldRef {
                name: "cnt".into(),
                dtype: FieldDtype::Integer,
            },
            PlanFieldRef {
                name: "day".into(),
                dtype: FieldDtype::Date,
            },
            // 字段名里带引号：标识符引用必须翻倍而不是被截断。
            PlanFieldRef {
                name: "we\"ird".into(),
                dtype: FieldDtype::String,
            },
        ]
    }

    fn source() -> SourceColumns {
        SourceColumns {
            parquet_expr: "read_parquet('/tmp/x.parquet')".to_string(),
            names: vec![
                "站点".into(),
                "gmv".into(),
                "cnt".into(),
                "day".into(),
                "we\"ird".into(),
            ],
            types: vec![
                "VARCHAR".into(),
                "DECIMAL(18,2)".into(),
                "BIGINT".into(),
                "DATE".into(),
                "VARCHAR".into(),
            ],
            visible: vec![
                (0, "站点".into(), FieldDtype::String),
                (1, "gmv".into(), FieldDtype::Decimal),
                (2, "cnt".into(), FieldDtype::Integer),
                (3, "day".into(), FieldDtype::Date),
                (4, "we\"ird".into(), FieldDtype::String),
            ],
        }
    }

    fn build(plan: &QueryPlan, limit: usize) -> SqlQuery {
        let validated = validate(plan, &schema()).expect("valid plan");
        build_sql(&validated, &source(), limit).expect("sql")
    }

    fn base_plan() -> QueryPlan {
        QueryPlan {
            version_id: "v1".into(),
            dimensions: vec!["站点".into()],
            measures: vec![Measure {
                field: "gmv".into(),
                agg: Aggregation::Sum,
                alias: Some("成交额".into()),
            }],
            ..Default::default()
        }
    }

    fn query(sql: &str, params: &[&str], limit_param: Option<usize>) -> SqlQuery {
        SqlQuery {
            sql: sql.to_string(),
            params: params.iter().map(|p| p.to_string()).collect(),
            limit_param,
        }
    }

    /// 「每组取前 N 行」（2026-11-20，图表 Top N）：套一层 row_number 子查询，
    /// 外层只投影输出列，`__rn` 不外泄。
    #[test]
    fn rank_wraps_query_with_row_number_and_partition() {
        let mut plan = base_plan();
        plan.rank = Some(crate::domain::query_plan::PlanRank {
            partition_by: vec!["站点".into()],
            order: crate::domain::query_plan::PlanSort {
                field: "成交额".into(),
                dir: crate::domain::query_plan::SortDirection::Desc,
                nulls_first: false,
            },
            limit: 3,
        });
        let q = build(&plan, 101);
        assert_eq!(
            q.sql,
            "SELECT \"站点\", \"成交额\" FROM (SELECT \"站点\" AS \"站点\", SUM(\"gmv\") AS \"成交额\", \
             row_number() OVER (PARTITION BY \"站点\" ORDER BY \"成交额\" DESC NULLS LAST) AS \"__rn\" \
             FROM read_parquet('/tmp/x.parquet') GROUP BY 1) WHERE \"__rn\" <= ?1 \
             ORDER BY \"成交额\" DESC NULLS LAST LIMIT ?2"
        );
        // 参数顺序：每组行数在前、外层上限在后（limit_param 仍指向最后一个）
        assert_eq!(q.params, vec!["3".to_string(), "101".to_string()]);
        assert_eq!(q.limit_param, Some(2));
    }

    /// 计算列（2026-11-20，图表的「自定义维度 / 指标」）：数据来源包一层派生列，
    /// 外面那层的维度 / 指标 / WHERE / GROUP BY 结构一点不动。
    #[test]
    fn calc_fields_are_derived_one_layer_below() {
        let mut plan = base_plan();
        plan.measures = vec![
            Measure {
                field: "区域总额".into(),
                agg: Aggregation::Max,
                alias: Some("区域总额".into()),
            },
        ];
        plan.calc = vec![crate::domain::query_plan::CalcField {
            name: "区域总额".into(),
            field: "gmv".into(),
            agg: Aggregation::Sum,
            partition_by: vec!["站点".into()],
        }];
        let q = build(&plan, 11);
        assert_eq!(
            q.sql,
            "SELECT \"站点\" AS \"站点\", MAX(\"区域总额\") AS \"区域总额\" FROM (SELECT *, SUM(\"gmv\") OVER (PARTITION BY \"站点\") AS \"区域总额\" FROM read_parquet('/tmp/x.parquet')) GROUP BY 1 LIMIT ?1"
        );
        assert_eq!(q.params, vec!["11".to_string()]);
    }

    /// 不给 PARTITION BY：整张表一组（每行带同一个总量），窗口写成 `OVER ()`。
    #[test]
    fn calc_without_partition_is_a_global_window() {
        let mut plan = base_plan();
        plan.calc = vec![crate::domain::query_plan::CalcField {
            name: "总量".into(),
            field: "gmv".into(),
            agg: Aggregation::Sum,
            partition_by: Vec::new(),
        }];
        plan.dimensions = vec!["总量".into()];
        plan.measures = vec![Measure {
            field: "cnt".into(),
            agg: Aggregation::Sum,
            alias: None,
        }];
        let q = build(&plan, 11);
        assert!(q.sql.contains("SUM(\"gmv\") OVER () AS \"总量\""), "{}", q.sql);
        assert!(q.sql.starts_with("SELECT \"总量\" AS \"总量\""), "{}", q.sql);
    }

    /// 计算列不能被筛：WHERE 跑在派生层之前，拿它拼条件只会在 SQL 里指向一个不存在的列。
    #[test]
    fn calc_field_cannot_be_used_as_a_filter() {
        let mut plan = base_plan();
        plan.calc = vec![crate::domain::query_plan::CalcField {
            name: "区域总额".into(),
            field: "gmv".into(),
            agg: Aggregation::Sum,
            partition_by: vec!["站点".into()],
        }];
        plan.filters = vec![crate::domain::query_plan::PlanFilter {
            field: "区域总额".into(),
            op: crate::domain::query_plan::FilterOp::Gt,
            value: Some("1".into()),
            values: Vec::new(),
            case_sensitive: false,
            logic: Logic::And,
        }];
        let err = validate(&plan, &schema()).expect_err("计算列不能筛");
        assert!(err.iter().any(|i| i.target == "filters[0]"));
    }

    /// 不分组 = 全局 Top N：只有 ORDER BY、没有 PARTITION BY。
    #[test]
    fn rank_without_partition_is_a_global_top_n() {
        let mut plan = base_plan();
        plan.rank = Some(crate::domain::query_plan::PlanRank {
            partition_by: Vec::new(),
            order: crate::domain::query_plan::PlanSort {
                field: "成交额".into(),
                dir: crate::domain::query_plan::SortDirection::Asc,
                nulls_first: false,
            },
            limit: 5,
        });
        let q = build(&plan, 6);
        assert!(q
            .sql
            .contains("row_number() OVER (ORDER BY \"成交额\" ASC NULLS LAST)"));
        assert!(!q.sql.contains("PARTITION BY"));
    }

    #[test]
    fn inline_params_quotes_values_but_keeps_the_limit_bare() {
        let q = query(
            "SELECT * FROM v1 WHERE (\"站点\" = ?1) AND (\"gmv\" > TRY_CAST(?2 AS DOUBLE)) LIMIT ?3",
            &["it's", "30", "100"],
            Some(3),
        );
        assert_eq!(
            inline_params(&q),
            "SELECT * FROM v1 WHERE (\"站点\" = 'it''s') AND (\"gmv\" > TRY_CAST('30' AS DOUBLE)) LIMIT 100"
        );
        // 行数上限必须是裸数字：`LIMIT '100'` 虽然 DuckDB 会隐式转换，但投影解析不了，
    }

    #[test]
    fn inline_params_handles_double_digit_indices() {
        // ?1 不能命中 ?10 的前缀：从大到小替换。
        let params: Vec<String> = (1..=10).map(|i| i.to_string()).collect();
        let refs: Vec<&str> = params.iter().map(|p| p.as_str()).collect();
        let q = query("SELECT ?10, ?1", &refs, None);
        assert_eq!(inline_params(&q), "SELECT '10', '1'");
    }

    #[test]
    fn builds_projection_group_by_and_limit_param() {
        let q = build(&base_plan(), 101);
        assert_eq!(
            q.sql,
            "SELECT \"站点\" AS \"站点\", SUM(\"gmv\") AS \"成交额\" \
             FROM read_parquet('/tmp/x.parquet') GROUP BY 1 LIMIT ?1"
        );
        assert_eq!(q.params, vec!["101".to_string()]);
    }

    #[test]
    fn aggregate_only_query_has_no_group_by() {
        let plan = QueryPlan {
            version_id: "v1".into(),
            measures: vec![Measure {
                field: "cnt".into(),
                agg: Aggregation::CountDistinct,
                alias: None,
            }],
            ..Default::default()
        };
        let q = build(&plan, 5);
        assert!(q
            .sql
            .starts_with("SELECT COUNT(DISTINCT \"cnt\") AS \"count_distinct_cnt\""));
        assert!(!q.sql.contains("GROUP BY"));
    }

    #[test]
    fn quotes_identifiers_even_when_the_name_contains_a_quote() {
        let plan = QueryPlan {
            version_id: "v1".into(),
            dimensions: vec!["we\"ird".into()],
            ..Default::default()
        };
        let q = build(&plan, 5);
        assert!(
            q.sql.contains("\"we\"\"ird\" AS \"we\"\"ird\""),
            "{}",
            q.sql
        );
    }

    #[test]
    fn string_operators_fold_case_by_default() {
        let mut plan = base_plan();
        plan.filters = vec![PlanFilter {
            field: "站点".into(),
            op: FilterOp::Contains,
            value: Some("app".into()),
            values: vec![],
            case_sensitive: false,
            logic: Logic::And,
        }];
        let q = build(&plan, 5);
        assert!(
            q.sql
                .contains("WHERE (contains(lower(\"站点\"), lower(?1)))"),
            "{}",
            q.sql
        );
        assert_eq!(q.params, vec!["app".to_string(), "5".to_string()]);
    }

    #[test]
    fn case_sensitive_string_match_has_no_lower() {
        let mut plan = base_plan();
        plan.filters = vec![PlanFilter {
            field: "站点".into(),
            op: FilterOp::StartsWith,
            value: Some("APP".into()),
            values: vec![],
            case_sensitive: true,
            logic: Logic::And,
        }];
        let q = build(&plan, 5);
        assert!(q.sql.contains("starts_with(\"站点\", ?1)"), "{}", q.sql);
    }

    #[test]
    fn numeric_filters_cast_the_parameter() {
        let mut plan = base_plan();
        plan.filters = vec![PlanFilter {
            field: "gmv".into(),
            op: FilterOp::Gt,
            value: Some("100".into()),
            values: vec![],
            case_sensitive: false,
            logic: Logic::And,
        }];
        let q = build(&plan, 5);
        assert!(
            q.sql.contains("\"gmv\" > TRY_CAST(?1 AS DOUBLE)"),
            "{}",
            q.sql
        );
    }

    #[test]
    fn date_filters_cast_the_parameter_to_date() {
        let mut plan = base_plan();
        plan.filters = vec![PlanFilter {
            field: "day".into(),
            op: FilterOp::Ge,
            value: Some("2026-01-01".into()),
            values: vec![],
            case_sensitive: false,
            logic: Logic::And,
        }];
        let q = build(&plan, 5);
        assert!(q.sql.contains("TRY_CAST(?1 AS DATE)"), "{}", q.sql);
    }

    #[test]
    fn null_operators_take_no_parameter() {
        let mut plan = base_plan();
        plan.filters = vec![
            PlanFilter {
                field: "gmv".into(),
                op: FilterOp::IsNotNull,
                value: None,
                values: vec![],
                case_sensitive: false,
                logic: Logic::And,
            },
            PlanFilter {
                field: "站点".into(),
                op: FilterOp::IsNull,
                value: None,
                values: vec![],
                case_sensitive: false,
                logic: Logic::Or,
            },
        ];
        let q = build(&plan, 7);
        assert!(
            q.sql
                .contains("WHERE ((\"gmv\" IS NOT NULL) OR (\"站点\" IS NULL))"),
            "{}",
            q.sql
        );
        assert_eq!(q.params, vec!["7".to_string()]);
    }

    #[test]
    fn in_operator_binds_every_value() {
        let mut plan = base_plan();
        plan.filters = vec![PlanFilter {
            field: "站点".into(),
            op: FilterOp::NotIn,
            value: None,
            values: vec!["APP".into(), "WEB".into()],
            case_sensitive: false,
            logic: Logic::And,
        }];
        let q = build(&plan, 5);
        assert!(
            q.sql
                .contains("lower(\"站点\") NOT IN (lower(?1), lower(?2))"),
            "{}",
            q.sql
        );
        assert_eq!(
            q.params,
            vec!["APP".to_string(), "WEB".to_string(), "5".to_string()]
        );
    }

    #[test]
    fn conditions_are_parenthesised_left_to_right() {
        let mut plan = base_plan();
        plan.filters = vec![
            PlanFilter {
                field: "gmv".into(),
                op: FilterOp::Gt,
                value: Some("1".into()),
                values: vec![],
                case_sensitive: false,
                logic: Logic::And,
            },
            PlanFilter {
                field: "cnt".into(),
                op: FilterOp::Lt,
                value: Some("9".into()),
                values: vec![],
                case_sensitive: false,
                logic: Logic::Or,
            },
        ];
        let q = build(&plan, 5);
        assert!(
            q.sql.contains(
                "WHERE ((\"gmv\" > TRY_CAST(?1 AS DOUBLE)) OR (\"cnt\" < TRY_CAST(?2 AS BIGINT)))"
            ),
            "{}",
            q.sql
        );
    }

    #[test]
    fn order_by_uses_output_names_with_direction_and_nulls() {
        let mut plan = base_plan();
        plan.order_by = vec![
            PlanSort {
                field: "成交额".into(),
                dir: SortDirection::Desc,
                nulls_first: false,
            },
            PlanSort {
                field: "站点".into(),
                dir: SortDirection::Asc,
                nulls_first: true,
            },
        ];
        let q = build(&plan, 5);
        assert!(
            q.sql
                .contains("ORDER BY \"成交额\" DESC NULLS LAST, \"站点\" ASC NULLS FIRST"),
            "{}",
            q.sql
        );
    }

    #[test]
    fn parquet_expr_escapes_backslashes_and_quotes() {
        let expr = SourceColumns::parquet_expr(std::path::Path::new("C:\\data\\it's.parquet"));
        assert_eq!(expr, "read_parquet('C:/data/it''s.parquet')");
    }

    #[test]
    fn unknown_field_in_source_is_an_invalid_input_error() {
        let validated = validate(&base_plan(), &schema()).unwrap();
        let mut src = source();
        src.visible.retain(|(_, n, _)| n != "gmv");
        let err = build_sql(&validated, &src, 5).unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)));
    }
}
