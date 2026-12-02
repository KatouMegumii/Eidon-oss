//! QueryPlan 校验器（P5）。
//!
//! 前端提交的 plan 是**不可信输入**：这一层把字段名、聚合、操作符、别名、排序、行数
//! 上限全部对着 `DatasetVersion` 的 schema 检查一遍，产出一个 [`ValidatedQueryPlan`]。
//! 执行层（SQL Builder / Executor）只吃校验产物，不再看原始 DTO —— 这样"能不能查"
//! 只有一个判据，也不会出现某处绕过校验直接拼 SQL。
//!
//! 设计取舍：**一次返回全部问题**（`Err(Vec<PlanIssue>)`），而不是遇到第一个就返回。
//! 用户配了 5 个指标、其中 2 个非法时，界面应该同时标红这 2 个，而不是让他改一次跑一次。

use crate::domain::dataset_field::FieldDtype;
use crate::domain::query_plan::{
    Aggregation, Logic, Measure, OutputColumn, OutputKind, PlanFieldRef, PlanFilter,
    PlanIssue, PlanIssueCode, PlanSort, QueryPlan, ValidatedCalc, ValidatedMeasure,
    ValidatedQueryPlan, ValidatedRank, ValidatedSort, DEFAULT_LIMIT, MAX_LIMIT,
    MAX_OUTPUT_NAME_LEN,
};

/// 一次分析最多输出多少列（再多前端表格就没法看了，也拖慢查询）。
pub const MAX_OUTPUT_COLUMNS: usize = 64;

/// 校验一份 QueryPlan。
///
/// 成功返回可直接执行的 [`ValidatedQueryPlan`]；失败返回**全部**问题（至少一条）。
pub fn validate(
    plan: &QueryPlan,
    schema: &[PlanFieldRef],
) -> Result<ValidatedQueryPlan, Vec<PlanIssue>> {
    let mut issues: Vec<PlanIssue> = Vec::new();

    if plan.version_id.trim().is_empty() {
        issues.push(issue(
            "version_id",
            PlanIssueCode::NoVersion,
            "缺少数据集版本",
        ));
    }
    if plan.dimensions.is_empty() && plan.measures.is_empty() {
        issues.push(issue(
            "plan",
            PlanIssueCode::EmptyPlan,
            "至少需要一个维度或一个指标",
        ));
    }

    // 计算列先验（它自己是一层派生列），再把它们的名字并进 schema：
    // 行 / 列 / 值里引用计算列时，校验器看到的就是"表里多了这几列"。
    let calc = validate_calc(plan, schema, &mut issues);
    let mut with_calc: Vec<PlanFieldRef> = schema.to_vec();
    for c in &calc {
        with_calc.push(PlanFieldRef {
            name: c.name.clone(),
            dtype: calc_dtype(c),
        });
    }

    let dimensions = validate_dimensions(plan, &with_calc, &mut issues);
    let measures = validate_measures(plan, &with_calc, &mut issues);
    // 筛选跑在派生这一层**之前**（WHERE 在窗口函数外）：计算列不能用来筛选。
    validate_filters(plan, schema, &mut issues);

    if dimensions.len() + measures.len() > MAX_OUTPUT_COLUMNS {
        issues.push(issue(
            "plan",
            PlanIssueCode::TooManyOutputs,
            format!("输出列最多 {MAX_OUTPUT_COLUMNS} 个"),
        ));
    }

    let output_columns = output_columns(&dimensions, &measures, &mut issues);
    let mut order_by = validate_order_by(plan, &dimensions, &measures, &mut issues);
    let limit = validate_limit(plan, &mut issues);
    let rank = validate_rank(plan, &dimensions, &measures, &mut issues);

    // 分组取前 N 的**输出顺序**就是组内那一套排序（否则外层拿到的行是乱序）。
    if let Some(rank) = &rank {
        if order_by.is_empty() {
            order_by.push(rank.order.clone());
        }
    }

    if !issues.is_empty() {
        return Err(issues);
    }

    Ok(ValidatedQueryPlan {
        version_id: plan.version_id.clone(),
        dimensions,
        measures,
        filters: plan.filters.clone(),
        order_by,
        limit,
        rank,
        calc,
        output_columns,
    })
}

/// 计算列的上限：再多就该去数据集里加工，不在图上堆。
pub const MAX_CALC: usize = 4;
/// 一计算列最多按几个维度分组。
pub const MAX_CALC_PARTITION: usize = 3;

/// 校验「自定义维度 / 指标」的计算列。
///
/// 规则只有四条：名字能用且不撞已有字段 / 来源字段在版本里 / 聚合对得上 dtype /
/// 分组维度都能分组。**不做**隐式改写 —— 错的就是错的，让界面照实说。
fn validate_calc(
    plan: &QueryPlan,
    schema: &[PlanFieldRef],
    issues: &mut Vec<PlanIssue>,
) -> Vec<ValidatedCalc> {
    let mut out: Vec<ValidatedCalc> = Vec::new();
    if plan.calc.len() > MAX_CALC {
        issues.push(issue(
            "calc",
            PlanIssueCode::TooManyOutputs,
            format!("计算字段最多 {MAX_CALC} 个"),
        ));
    }
    for (i, c) in plan.calc.iter().take(MAX_CALC).enumerate() {
        let target = format!("calc[{i}]");
        let name = c.name.trim();
        if name.is_empty() {
            issues.push(issue(
                &target,
                PlanIssueCode::BadAlias,
                "计算字段需要一个名字",
            ));
            continue;
        }
        if name.chars().count() > MAX_OUTPUT_NAME_LEN {
            issues.push(issue(&target, PlanIssueCode::BadAlias, "计算字段的名字太长"));
            continue;
        }
        if schema.iter().any(|f| f.name == name) || out.iter().any(|c| c.name == name) {
            issues.push(issue(
                &target,
                PlanIssueCode::BadAlias,
                format!("「{name}」与已有字段重名"),
            ));
            continue;
        }
        let Some(field) = find_field(schema, &c.field) else {
            issues.push(issue(
                &target,
                PlanIssueCode::UnknownField,
                format!("字段「{}」不在该版本中", c.field),
            ));
            continue;
        };
        // 窗口函数不支持 DISTINCT：去重计数在「计算列」里没有诚实的写法，直接说不支持，
        // 而不是悄悄按 COUNT 算（那会给出一个看着对、其实错的数）。
        if c.agg == Aggregation::CountDistinct {
            issues.push(issue(
                &target,
                PlanIssueCode::NotAggregatable,
                "计算字段不支持去重计数".to_string(),
            ));
            continue;
        }
        if !aggregation_allowed(c.agg, &field.dtype) {
            issues.push(issue(
                &target,
                PlanIssueCode::NotAggregatable,
                format!(
                    "字段「{}」是 {}，不能做 {}",
                    c.field,
                    field.dtype.as_str(),
                    c.agg.as_str()
                ),
            ));
            continue;
        }
        if c.partition_by.len() > MAX_CALC_PARTITION {
            issues.push(issue(
                &target,
                PlanIssueCode::BadOperator,
                format!("分组依据最多 {MAX_CALC_PARTITION} 个"),
            ));
            continue;
        }
        let mut partition = Vec::new();
        let mut bad = false;
        for part in &c.partition_by {
            match find_field(schema, part) {
                Some(f) if !matches!(f.dtype, FieldDtype::Json | FieldDtype::Unknown) => {
                    partition.push(f.clone())
                }
                _ => {
                    issues.push(issue(
                        &target,
                        PlanIssueCode::NotGroupable,
                        format!("分组依据「{part}」不能作为维度"),
                    ));
                    bad = true;
                }
            }
        }
        if bad {
            continue;
        }
        out.push(ValidatedCalc {
            name: name.to_string(),
            field: field.clone(),
            agg: c.agg,
            partition_by: partition,
        });
    }
    out
}

/// 计算列在派生之后的 dtype：计数是整数，求和 / 均值是小数，最值跟着来源字段。
fn calc_dtype(c: &ValidatedCalc) -> FieldDtype {
    match c.agg {
        Aggregation::Count | Aggregation::CountDistinct => FieldDtype::Integer,
        Aggregation::Sum | Aggregation::Avg => FieldDtype::Decimal,
        Aggregation::Min | Aggregation::Max => c.field.dtype.clone(),
    }
}

fn validate_dimensions(
    plan: &QueryPlan,
    schema: &[PlanFieldRef],
    issues: &mut Vec<PlanIssue>,
) -> Vec<PlanFieldRef> {
    let mut out: Vec<PlanFieldRef> = Vec::new();
    for (i, name) in plan.dimensions.iter().enumerate() {
        let target = format!("dimensions[{i}]");
        let Some(field) = find_field(schema, name) else {
            issues.push(issue(
                &target,
                PlanIssueCode::UnknownField,
                format!("字段「{name}」不在该版本中"),
            ));
            continue;
        };
        // JSON / 未知类型当作分组维度没有意义（每个值都是一坨结构）。
        if matches!(field.dtype, FieldDtype::Json | FieldDtype::Unknown) {
            issues.push(issue(
                &target,
                PlanIssueCode::NotGroupable,
                format!("字段「{name}」不能作为分组维度"),
            ));
            continue;
        }
        out.push(field.clone());
    }
    out
}

fn validate_measures(
    plan: &QueryPlan,
    schema: &[PlanFieldRef],
    issues: &mut Vec<PlanIssue>,
) -> Vec<ValidatedMeasure> {
    let mut out: Vec<ValidatedMeasure> = Vec::new();
    for (i, measure) in plan.measures.iter().enumerate() {
        let target = format!("measures[{i}]");
        let Some(field) = find_field(schema, &measure.field) else {
            issues.push(issue(
                &target,
                PlanIssueCode::UnknownField,
                format!("字段「{}」不在该版本中", measure.field),
            ));
            continue;
        };
        if !aggregation_allowed(measure.agg, &field.dtype) {
            issues.push(issue(
                &target,
                PlanIssueCode::NotAggregatable,
                format!(
                    "字段「{}」是 {}，不能做 {}",
                    measure.field,
                    field.dtype.as_str(),
                    measure.agg.as_str()
                ),
            ));
            continue;
        }
        let output = match measure.alias.as_deref() {
            Some(alias) => match sanitize_alias(alias) {
                Some(clean) => clean,
                None => {
                    issues.push(issue(
                        &target,
                        PlanIssueCode::BadAlias,
                        format!(
                            "指标名「{alias}」不合法（不能为空、不能带引号/分号/控制字符，最长 {MAX_OUTPUT_NAME_LEN} 字符）"
                        ),
                    ));
                    continue;
                }
            },
            None => default_alias(measure),
        };
        out.push(ValidatedMeasure {
            field: field.clone(),
            agg: measure.agg,
            output,
        });
    }
    out
}

fn validate_filters(plan: &QueryPlan, schema: &[PlanFieldRef], issues: &mut Vec<PlanIssue>) {
    for (i, filter) in plan.filters.iter().enumerate() {
        let target = format!("filters[{i}]");
        let Some(field) = find_field(schema, &filter.field) else {
            issues.push(issue(
                &target,
                PlanIssueCode::UnknownField,
                format!("字段「{}」不在该版本中", filter.field),
            ));
            continue;
        };
        if filter.op.string_only() && field.dtype != FieldDtype::String {
            issues.push(issue(
                &target,
                PlanIssueCode::BadOperator,
                format!("字段「{}」不是字符串，不能用该匹配方式", filter.field),
            ));
            continue;
        }
        if filter.op.ordered_only() && !is_ordered(&field.dtype) {
            issues.push(issue(
                &target,
                PlanIssueCode::BadOperator,
                format!(
                    "字段「{}」是 {}，不能比较大小",
                    filter.field,
                    field.dtype.as_str()
                ),
            ));
            continue;
        }
        if filter.op.needs_value() {
            let has_value = filter
                .value
                .as_deref()
                .map(|v| !v.trim().is_empty())
                .unwrap_or(false);
            if !has_value {
                issues.push(issue(
                    &target,
                    PlanIssueCode::BadFilterValue,
                    "该条件需要一个取值",
                ));
                continue;
            }
        } else if filter.value.as_deref().is_some_and(|v| !v.is_empty()) {
            issues.push(issue(
                &target,
                PlanIssueCode::BadFilterValue,
                "该条件不需要取值",
            ));
            continue;
        }
        if filter.op.needs_values() {
            let usable = filter.values.iter().any(|v| !v.trim().is_empty());
            if !usable {
                issues.push(issue(
                    &target,
                    PlanIssueCode::BadFilterValue,
                    "该条件至少需要一个候选值",
                ));
                continue;
            }
        }
    }
}

fn output_columns(
    dimensions: &[PlanFieldRef],
    measures: &[ValidatedMeasure],
    issues: &mut Vec<PlanIssue>,
) -> Vec<OutputColumn> {
    let mut seen: Vec<String> = Vec::new();
    let mut out: Vec<OutputColumn> = Vec::new();
    for field in dimensions {
        push_output(
            &mut out,
            &mut seen,
            issues,
            field.name.clone(),
            OutputKind::Dimension,
        );
    }
    for measure in measures.iter() {
        push_output(
            &mut out,
            &mut seen,
            issues,
            measure.output.clone(),
            OutputKind::Measure(measure.agg),
        );
    }
    out
}

fn push_output(
    out: &mut Vec<OutputColumn>,
    seen: &mut Vec<String>,
    issues: &mut Vec<PlanIssue>,
    name: String,
    kind: OutputKind,
) {
    let key = name.to_lowercase();
    if seen.contains(&key) {
        issues.push(issue(
            "plan",
            PlanIssueCode::DuplicateOutput,
            format!("输出列名「{name}」重复，请改用不同的指标名"),
        ));
        return;
    }
    seen.push(key);
    out.push(OutputColumn { name, kind });
}

fn validate_order_by(
    plan: &QueryPlan,
    dimensions: &[PlanFieldRef],
    measures: &[ValidatedMeasure],
    issues: &mut Vec<PlanIssue>,
) -> Vec<ValidatedSort> {
    let mut out: Vec<ValidatedSort> = Vec::new();
    for (i, sort) in plan.order_by.iter().enumerate() {
        let target = format!("order_by[{i}]");
        if dimensions.iter().any(|d| d.name == sort.field) {
            out.push(ValidatedSort::Dimension {
                name: sort.field.clone(),
                dir: sort.dir,
                nulls_first: sort.nulls_first,
            });
            continue;
        }
        if measures.iter().any(|m| m.output == sort.field) {
            out.push(ValidatedSort::Measure {
                name: sort.field.clone(),
                dir: sort.dir,
                nulls_first: sort.nulls_first,
            });
            continue;
        }
        issues.push(issue(
            &target,
            PlanIssueCode::UnknownOrderBy,
            format!("排序字段「{}」既不是维度也不是指标", sort.field),
        ));
    }
    out
}

/// 「每组取前 N 行」：分组维度必须是本次输出的维度，排序列必须是维度或指标，N 有界。
fn validate_rank(
    plan: &QueryPlan,
    dimensions: &[PlanFieldRef],
    measures: &[ValidatedMeasure],
    issues: &mut Vec<PlanIssue>,
) -> Option<ValidatedRank> {
    let rank = plan.rank.as_ref()?;
    let mut ok = true;

    let mut partition_by: Vec<String> = Vec::new();
    for (i, name) in rank.partition_by.iter().enumerate() {
        if dimensions.iter().any(|d| &d.name == name) {
            if !partition_by.iter().any(|n| n == name) {
                partition_by.push(name.clone());
            }
        } else {
            ok = false;
            issues.push(issue(
                &format!("rank.partition_by[{i}]"),
                PlanIssueCode::BadRank,
                format!("分组维度「{name}」不是本次查询的分组维度"),
            ));
        }
    }

    let order = if dimensions.iter().any(|d| d.name == rank.order.field) {
        Some(ValidatedSort::Dimension {
            name: rank.order.field.clone(),
            dir: rank.order.dir,
            nulls_first: rank.order.nulls_first,
        })
    } else if measures.iter().any(|m| m.output == rank.order.field) {
        Some(ValidatedSort::Measure {
            name: rank.order.field.clone(),
            dir: rank.order.dir,
            nulls_first: rank.order.nulls_first,
        })
    } else {
        ok = false;
        issues.push(issue(
            "rank.order",
            PlanIssueCode::UnknownOrderBy,
            format!("排序字段「{}」既不是维度也不是指标", rank.order.field),
        ));
        None
    };

    let limit = if rank.limit == 0 || rank.limit > MAX_LIMIT {
        ok = false;
        issues.push(issue(
            "rank.limit",
            PlanIssueCode::LimitOutOfRange,
            format!("每组行数必须在 1–{MAX_LIMIT} 之间"),
        ));
        1
    } else {
        rank.limit
    };

    if !ok {
        return None;
    }
    Some(ValidatedRank {
        partition_by,
        order: order?,
        limit,
    })
}

fn validate_limit(plan: &QueryPlan, issues: &mut Vec<PlanIssue>) -> usize {
    match plan.limit {
        None => DEFAULT_LIMIT,
        Some(0) => {
            issues.push(issue(
                "limit",
                PlanIssueCode::LimitOutOfRange,
                "行数上限必须大于 0",
            ));
            DEFAULT_LIMIT
        }
        Some(n) if n > MAX_LIMIT => {
            issues.push(issue(
                "limit",
                PlanIssueCode::LimitOutOfRange,
                format!("行数上限最多 {MAX_LIMIT}"),
            ));
            MAX_LIMIT
        }
        Some(n) => n,
    }
}

// ── 小工具 ─────────────────────────────────────────────────────────────────

fn find_field<'a>(schema: &'a [PlanFieldRef], name: &str) -> Option<&'a PlanFieldRef> {
    schema
        .iter()
        .find(|f| f.name == name)
        // 字段名大小写不敏感兜底（DuckDB 标识符本身不区分大小写）。
        .or_else(|| schema.iter().find(|f| f.name.eq_ignore_ascii_case(name)))
}

/// 可比较大小的字段（数值 + 日期时间）。
fn is_ordered(dtype: &FieldDtype) -> bool {
    dtype.is_numeric() || dtype.is_temporal()
}

fn aggregation_allowed(agg: Aggregation, dtype: &FieldDtype) -> bool {
    if agg.accepts_any_dtype() {
        return true;
    }
    if agg.requires_numeric() {
        return dtype.is_numeric();
    }
    // min / max：数值、日期时间、字符串都可以（字符串按字典序）。
    is_ordered(dtype) || *dtype == FieldDtype::String
}

/// 指标的默认输出名：`{agg}_{字段}`。
///
/// `pub(crate)`：SQL 投影（`sql_project`）要按同一规则判断「SQL 里的输出列名到底是不是
/// 默认名」，两处必须用同一个函数，否则往返会把默认名变成显式别名（或反过来）。
pub(crate) fn default_alias(measure: &Measure) -> String {
    let mut name = format!("{}_{}", measure.agg.as_str(), measure.field);
    name.truncate(MAX_OUTPUT_NAME_LEN);
    name
}

/// 校验并规整用户给的别名。
///
/// 这里**只**拦明显危险/无意义的东西（空、超长、引号/分号/控制字符）：真正的 SQL 安全
/// 交给 SQL Builder 的标识符引用（把内部双引号翻倍），两者是纵深防御而不是互相替代。
fn sanitize_alias(alias: &str) -> Option<String> {
    let trimmed = alias.trim();
    if trimmed.is_empty() || trimmed.chars().count() > MAX_OUTPUT_NAME_LEN {
        return None;
    }
    let forbidden = |c: char| c.is_control() || matches!(c, '"' | '\'' | '`' | ';');
    if trimmed.chars().any(forbidden) {
        return None;
    }
    Some(trimmed.to_string())
}

fn issue(target: &str, code: PlanIssueCode, message: impl Into<String>) -> PlanIssue {
    PlanIssue {
        target: target.to_string(),
        code,
        message: message.into(),
    }
}

/// 供外部（命令层）判断是否有过滤条件（决定 SQL 是否带 WHERE）。
pub fn has_filters(plan: &ValidatedQueryPlan) -> bool {
    !plan.filters.is_empty()
}

/// 供外部读取第一条条件以外的连接词（SQL Builder 用）。
pub fn filter_logic(filter: &PlanFilter) -> Logic {
    filter.logic
}

/// 排序方向是否降序。
pub fn is_descending(sort: &PlanSort) -> bool {
    matches!(sort.dir, crate::domain::query_plan::SortDirection::Desc)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::query_plan::{CalcField, FilterOp, SortDirection};

    fn field(name: &str, dtype: FieldDtype) -> PlanFieldRef {
        PlanFieldRef {
            name: name.to_string(),
            dtype,
        }
    }

    fn schema() -> Vec<PlanFieldRef> {
        vec![
            field("gmv", FieldDtype::Decimal),
            field("cnt", FieldDtype::Integer),
            field("site", FieldDtype::String),
            field("day", FieldDtype::Date),
            field("flag", FieldDtype::Boolean),
            field("payload", FieldDtype::Json),
        ]
    }

    fn plan() -> QueryPlan {
        QueryPlan {
            version_id: "v1".into(),
            ..Default::default()
        }
    }

    /// 只测过滤条件时的底座：过滤器要有输出才不算空计划，所以带一个维度。
    fn filter_plan() -> QueryPlan {
        let mut p = plan();
        p.dimensions = vec!["site".into()];
        p
    }

    fn measure(field: &str, agg: Aggregation) -> Measure {
        Measure {
            field: field.into(),
            agg,
            alias: None,
        }
    }

    fn codes(result: Result<ValidatedQueryPlan, Vec<PlanIssue>>) -> Vec<PlanIssueCode> {
        result
            .expect_err("应当校验失败")
            .iter()
            .map(|i| i.code)
            .collect()
    }

    /// 计算列（2026-11-20）：验完就并进 schema —— 行 / 列 / 值引用它时按"表里多了一列"看。
    #[test]
    fn calc_fields_join_the_schema() {
        let mut p = plan();
        p.dimensions = vec!["site".into()];
        p.calc = vec![CalcField {
            name: "region_total".into(),
            field: "gmv".into(),
            agg: Aggregation::Sum,
            partition_by: vec!["site".into()],
        }];
        p.measures = vec![measure("region_total", Aggregation::Max)];
        let v = validate(&p, &schema()).expect("valid");
        assert_eq!(v.calc.len(), 1);
        assert_eq!(v.calc[0].name, "region_total");
        assert_eq!(
            v.output_columns
                .iter()
                .map(|c| c.name.as_str())
                .collect::<Vec<_>>(),
            vec!["site", "max_region_total"]
        );
        // 聚合的 dtype 跟着计算列的聚合走（求和 → decimal 才能再求和 / 取最值）
        assert!(v.measures[0].field.dtype.is_numeric());
    }

    /// 计算列自己的错要逐条说清楚：重名 / 字段不在 / 聚合与 dtype 不配 / 分组维度不能分组。
    #[test]
    fn calc_fields_are_validated_like_real_columns() {
        let mut p = plan();
        p.dimensions = vec!["站点".into()];
        p.calc = vec![
            CalcField {
                name: "gmv".into(),
                field: "gmv".into(),
                agg: Aggregation::Sum,
                partition_by: Vec::new(),
            },
            CalcField {
                name: "x1".into(),
                field: "nope".into(),
                agg: Aggregation::Sum,
                partition_by: Vec::new(),
            },
            CalcField {
                name: "x2".into(),
                field: "site".into(),
                agg: Aggregation::Sum,
                partition_by: Vec::new(),
            },
            CalcField {
                name: "x3".into(),
                field: "gmv".into(),
                agg: Aggregation::Sum,
                partition_by: vec!["payload".into()],
            },
        ];
        let got = codes(validate(&p, &schema()));
        assert!(got.contains(&PlanIssueCode::BadAlias), "{got:?}");
        assert!(got.contains(&PlanIssueCode::UnknownField), "{got:?}");
        assert!(got.contains(&PlanIssueCode::NotAggregatable), "{got:?}");
        assert!(got.contains(&PlanIssueCode::NotGroupable), "{got:?}");
    }

    #[test]
    fn accepts_a_dimension_plus_a_sum_measure() {
        let mut p = plan();
        p.dimensions = vec!["site".into()];
        p.measures = vec![measure("gmv", Aggregation::Sum)];
        let v = validate(&p, &schema()).expect("valid");
        assert_eq!(
            v.output_columns
                .iter()
                .map(|c| (c.name.as_str(), c.kind))
                .collect::<Vec<_>>(),
            vec![
                ("site", OutputKind::Dimension),
                ("sum_gmv", OutputKind::Measure(Aggregation::Sum)),
            ]
        );
        assert_eq!(v.limit, DEFAULT_LIMIT);
    }

    #[test]
    fn keeps_the_plan_order_of_dimensions_and_measures() {
        let mut p = plan();
        p.dimensions = vec!["day".into(), "site".into()];
        p.measures = vec![
            measure("gmv", Aggregation::Sum),
            measure("cnt", Aggregation::CountDistinct),
        ];
        let v = validate(&p, &schema()).unwrap();
        assert_eq!(
            v.output_columns
                .iter()
                .map(|c| c.name.as_str())
                .collect::<Vec<_>>(),
            vec!["day", "site", "sum_gmv", "count_distinct_cnt"]
        );
    }

    #[test]
    fn rejects_a_plan_without_version_or_content() {
        let mut p = plan();
        p.version_id = "  ".into();
        assert_eq!(
            codes(validate(&p, &schema())),
            vec![PlanIssueCode::NoVersion, PlanIssueCode::EmptyPlan]
        );
    }

    #[test]
    fn reports_unknown_fields_for_dimensions_and_measures() {
        let mut p = plan();
        p.dimensions = vec!["nope".into()];
        p.measures = vec![measure("ghost", Aggregation::Count)];
        let got = codes(validate(&p, &schema()));
        assert_eq!(
            got,
            vec![PlanIssueCode::UnknownField, PlanIssueCode::UnknownField]
        );
    }

    #[test]
    fn rejects_sum_and_avg_on_non_numeric_fields() {
        let mut p = plan();
        p.measures = vec![
            measure("site", Aggregation::Sum),
            measure("day", Aggregation::Avg),
        ];
        assert_eq!(
            codes(validate(&p, &schema())),
            vec![
                PlanIssueCode::NotAggregatable,
                PlanIssueCode::NotAggregatable
            ]
        );
    }

    #[test]
    fn count_works_on_any_dtype_but_min_does_not_work_on_boolean_or_json() {
        let mut ok = plan();
        ok.measures = vec![
            measure("payload", Aggregation::Count),
            measure("flag", Aggregation::CountDistinct),
        ];
        assert!(validate(&ok, &schema()).is_ok());

        let mut bad = plan();
        bad.measures = vec![
            measure("flag", Aggregation::Min),
            measure("payload", Aggregation::Max),
        ];
        assert_eq!(
            codes(validate(&bad, &schema())),
            vec![
                PlanIssueCode::NotAggregatable,
                PlanIssueCode::NotAggregatable
            ]
        );
    }

    #[test]
    fn min_accepts_strings_and_dates() {
        let mut p = plan();
        p.measures = vec![
            measure("site", Aggregation::Min),
            measure("day", Aggregation::Max),
        ];
        assert!(validate(&p, &schema()).is_ok());
    }

    #[test]
    fn rejects_json_and_unknown_dimensions() {
        let mut p = plan();
        p.dimensions = vec!["payload".into()];
        assert_eq!(
            codes(validate(&p, &schema())),
            vec![PlanIssueCode::NotGroupable]
        );
    }

    #[test]
    fn filter_operators_must_match_the_field_type() {
        let mut text_op_on_number = filter_plan();
        text_op_on_number.filters = vec![PlanFilter {
            field: "gmv".into(),
            op: FilterOp::Contains,
            value: Some("12".into()),
            values: vec![],
            case_sensitive: false,
            logic: Logic::And,
        }];
        assert_eq!(
            codes(validate(&text_op_on_number, &schema())),
            vec![PlanIssueCode::BadOperator]
        );

        let mut order_on_string = filter_plan();
        order_on_string.filters = vec![PlanFilter {
            field: "site".into(),
            op: FilterOp::Gt,
            value: Some("A".into()),
            values: vec![],
            case_sensitive: false,
            logic: Logic::And,
        }];
        assert_eq!(
            codes(validate(&order_on_string, &schema())),
            vec![PlanIssueCode::BadOperator]
        );

        // 日期比大小是合法的。
        let mut date_cmp = filter_plan();
        date_cmp.filters = vec![PlanFilter {
            field: "day".into(),
            op: FilterOp::Ge,
            value: Some("2026-01-01".into()),
            values: vec![],
            case_sensitive: false,
            logic: Logic::And,
        }];
        assert!(validate(&date_cmp, &schema()).is_ok());
    }

    #[test]
    fn filter_values_must_match_the_operator() {
        let mut missing = filter_plan();
        missing.filters = vec![PlanFilter {
            field: "site".into(),
            op: FilterOp::Eq,
            value: None,
            values: vec![],
            case_sensitive: false,
            logic: Logic::And,
        }];
        assert_eq!(
            codes(validate(&missing, &schema())),
            vec![PlanIssueCode::BadFilterValue]
        );

        let mut empty_in = filter_plan();
        empty_in.filters = vec![PlanFilter {
            field: "site".into(),
            op: FilterOp::In,
            value: None,
            values: vec!["  ".into()],
            case_sensitive: false,
            logic: Logic::And,
        }];
        assert_eq!(
            codes(validate(&empty_in, &schema())),
            vec![PlanIssueCode::BadFilterValue]
        );

        let mut stray = filter_plan();
        stray.filters = vec![PlanFilter {
            field: "site".into(),
            op: FilterOp::IsNull,
            value: Some("不该有".into()),
            values: vec![],
            case_sensitive: false,
            logic: Logic::And,
        }];
        assert_eq!(
            codes(validate(&stray, &schema())),
            vec![PlanIssueCode::BadFilterValue]
        );
    }

    #[test]
    fn validates_aliases_and_generates_defaults() {
        let mut custom = plan();
        custom.measures = vec![Measure {
            field: "gmv".into(),
            agg: Aggregation::Sum,
            alias: Some("  成交额  ".into()),
        }];
        let v = validate(&custom, &schema()).unwrap();
        assert_eq!(v.measures[0].output, "成交额");

        for bad in ["", "   ", "a;drop table x", "he said \"hi\"", "back`tick"] {
            let mut p = plan();
            p.measures = vec![Measure {
                field: "gmv".into(),
                agg: Aggregation::Sum,
                alias: Some(bad.into()),
            }];
            assert_eq!(
                codes(validate(&p, &schema())),
                vec![PlanIssueCode::BadAlias],
                "别名 {bad:?} 应当被拒绝"
            );
        }

        let too_long = "x".repeat(MAX_OUTPUT_NAME_LEN + 1);
        let mut p = plan();
        p.measures = vec![Measure {
            field: "gmv".into(),
            agg: Aggregation::Sum,
            alias: Some(too_long),
        }];
        assert_eq!(
            codes(validate(&p, &schema())),
            vec![PlanIssueCode::BadAlias]
        );
    }

    #[test]
    fn rejects_duplicate_output_names() {
        let mut same_measure = plan();
        same_measure.measures = vec![
            measure("gmv", Aggregation::Sum),
            measure("gmv", Aggregation::Sum),
        ];
        assert_eq!(
            codes(validate(&same_measure, &schema())),
            vec![PlanIssueCode::DuplicateOutput]
        );

        let mut alias_clash = plan();
        alias_clash.dimensions = vec!["site".into()];
        alias_clash.measures = vec![Measure {
            field: "gmv".into(),
            agg: Aggregation::Sum,
            alias: Some("SITE".into()),
        }];
        // DuckDB 标识符不区分大小写，所以 SITE 与 site 也算重复。
        assert_eq!(
            codes(validate(&alias_clash, &schema())),
            vec![PlanIssueCode::DuplicateOutput]
        );
    }

    #[test]
    fn order_by_must_reference_a_dimension_or_a_measure_output() {
        let mut ok = plan();
        ok.dimensions = vec!["site".into()];
        ok.measures = vec![measure("gmv", Aggregation::Sum)];
        ok.order_by = vec![
            PlanSort {
                field: "sum_gmv".into(),
                dir: SortDirection::Desc,
                nulls_first: false,
            },
            PlanSort {
                field: "site".into(),
                dir: SortDirection::Asc,
                nulls_first: true,
            },
        ];
        let v = validate(&ok, &schema()).unwrap();
        assert_eq!(
            v.order_by,
            vec![
                ValidatedSort::Measure {
                    name: "sum_gmv".into(),
                    dir: SortDirection::Desc,
                    nulls_first: false,
                },
                ValidatedSort::Dimension {
                    name: "site".into(),
                    dir: SortDirection::Asc,
                    nulls_first: true,
                },
            ]
        );
        assert_eq!(v.order_by[0].name(), "sum_gmv");
        assert!(is_descending(&ok.order_by[0]));
        assert!(v.order_by[1].nulls_first());

        let mut bad = plan();
        bad.dimensions = vec!["site".into()];
        bad.order_by = vec![PlanSort {
            field: "gmv".into(), // 没被选出、也没被聚合
            dir: SortDirection::Asc,
            nulls_first: false,
        }];
        assert_eq!(
            codes(validate(&bad, &schema())),
            vec![PlanIssueCode::UnknownOrderBy]
        );
    }

    #[test]
    fn clamps_and_rejects_out_of_range_limits() {
        let mut p = plan();
        p.dimensions = vec!["site".into()];
        p.limit = Some(0);
        assert_eq!(
            codes(validate(&p, &schema())),
            vec![PlanIssueCode::LimitOutOfRange]
        );

        p.limit = Some(MAX_LIMIT + 1);
        assert_eq!(
            codes(validate(&p, &schema())),
            vec![PlanIssueCode::LimitOutOfRange]
        );

        p.limit = Some(MAX_LIMIT);
        assert_eq!(validate(&p, &schema()).unwrap().limit, MAX_LIMIT);

        p.limit = Some(200);
        assert_eq!(validate(&p, &schema()).unwrap().limit, 200);
    }

    #[test]
    fn returns_every_problem_at_once() {
        let mut p = plan();
        p.version_id = "".into();
        p.dimensions = vec!["payload".into(), "nope".into()];
        p.measures = vec![measure("site", Aggregation::Sum)];
        p.limit = Some(0);
        let got = codes(validate(&p, &schema()));
        assert_eq!(
            got,
            vec![
                PlanIssueCode::NoVersion,
                PlanIssueCode::NotGroupable,
                PlanIssueCode::UnknownField,
                PlanIssueCode::NotAggregatable,
                PlanIssueCode::LimitOutOfRange,
            ]
        );
    }

    #[test]
    fn rejects_too_many_output_columns() {
        let mut schema = Vec::new();
        let mut p = plan();
        for i in 0..(MAX_OUTPUT_COLUMNS + 1) {
            let name = format!("c{i}");
            schema.push(field(&name, FieldDtype::String));
            p.dimensions.push(name);
        }
        let got = codes(validate(&p, &schema));
        assert!(got.contains(&PlanIssueCode::TooManyOutputs));
    }

    #[test]
    fn filter_and_logic_helpers_are_exposed_for_the_sql_builder() {
        let mut p = plan();
        p.dimensions = vec!["site".into()];
        p.filters = vec![PlanFilter {
            field: "site".into(),
            op: FilterOp::Eq,
            value: Some("APP".into()),
            values: vec![],
            case_sensitive: false,
            logic: Logic::Or,
        }];
        let v = validate(&p, &schema()).unwrap();
        assert!(has_filters(&v));
        assert_eq!(filter_logic(&v.filters[0]), Logic::Or);
    }
}
