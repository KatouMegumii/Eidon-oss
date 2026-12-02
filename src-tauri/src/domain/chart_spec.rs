//! ChartSpec —— "这份数据要画成什么"（P5）。
//!
//! 架构红线：**只**持久化 ChartSpec（图表类型 + 列编码 + 标题），不存 ECharts option，
//! 也不存任何渲染产物。渲染由前端从 `(ChartSpec, QueryData)` 现算。
//!
//! 编码引用的是 **plan 的输出列名**（维度名 / 指标别名），不是原始字段名：
//! 校验时对着 `ValidatedQueryPlan.output_columns` 检查，所以"图上的列"和"查出来的列"
//! 不可能对不上。

use serde::{Deserialize, Serialize};

/// 图表类型。按"二维表 → 柱状图 → KPI"的顺序落地（用户确认的优先级）。
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ChartKind {
    /// 二维表：把结果原样列出来（所有输出列，按 plan 顺序）。
    Table,
    /// 柱状图：一个分类维度 + 一个数值指标。
    Bar,
}

impl ChartKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            ChartKind::Table => "table",
            ChartKind::Bar => "bar",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "table" => Some(ChartKind::Table),
            "bar" => Some(ChartKind::Bar),
            _ => None,
        }
    }

    /// 该类型是否要求指定 `dimension` / `measure` 编码。
    pub fn needs_encoding(&self) -> bool {
        matches!(self, ChartKind::Bar)
    }
}

fn default_kind() -> String {
    ChartKind::Table.as_str().to_string()
}

/// 一张图表的完整规格。
///
/// `kind` 在 DTO 里是**字符串**而不是枚举：类型值是用户输入（旧版本前端、手写 JSON
/// 都可能给别的值），交给 [`ChartSpec::kind`] 解析后由校验器给出人能看懂的说明，
/// 而不是让 serde 在 IPC 边界抛 "unknown variant"。存储列本来就是 TEXT。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub struct ChartSpec {
    #[serde(default = "default_kind")]
    pub kind: String,
    #[serde(default)]
    pub title: String,
    /// 分类轴列（输出列名）；仅柱状图需要。
    #[serde(default)]
    pub dimension: Option<String>,
    /// 数值列（指标输出列名）；仅柱状图需要。
    #[serde(default)]
    pub measure: Option<String>,
    /// 跟随最新版本还是钉住保存时的版本（默认钉住：不悄悄换数据）。
    #[serde(default)]
    pub version_policy: VersionPolicy,
}

impl ChartSpec {
    /// 解析图表类型；未知类型返回 `None`（由校验器负责解释）。
    pub fn kind(&self) -> Option<ChartKind> {
        ChartKind::parse(self.kind.trim())
    }
}

/// 标题长度上限（超长标题没有意义，也会撑坏卡片）。
pub const MAX_TITLE_LEN: usize = 80;

/// 图表跟着哪个版本走。
///
/// - `Latest`：每次打开/运行都解析成数据集当前的最新版本（看板图的默认期望）。
/// - `Pinned`：钉在保存时那个版本（已核对口径的报告不该被刷新悄悄改掉）。
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum VersionPolicy {
    Latest,
    #[default]
    Pinned,
}

impl VersionPolicy {
    pub fn as_str(&self) -> &'static str {
        match self {
            VersionPolicy::Latest => "latest",
            VersionPolicy::Pinned => "pinned",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "latest" => Some(VersionPolicy::Latest),
            "pinned" => Some(VersionPolicy::Pinned),
            _ => None,
        }
    }
}

/// 图表编码检查出来的一条问题（形状与 `PlanIssue` 一致，便于前端统一展示）。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub struct ChartIssue {
    /// `kind` / `title` / `dimension` / `measure`。
    pub target: String,
    pub message: String,
}

/// 校验 ChartSpec 与它的 plan 是否自洽。
///
/// 只做"这份规格能不能画"的判断，不碰数据：编码引用的列必须在 plan 的输出列里，
/// 柱状图的 x 必须真的是维度、y 必须真的是指标。
pub fn validate(
    spec: &ChartSpec,
    plan: &crate::domain::query_plan::ValidatedQueryPlan,
) -> Result<ChartKind, Vec<ChartIssue>> {
    let mut issues: Vec<ChartIssue> = Vec::new();

    let Some(kind) = spec.kind() else {
        issues.push(ChartIssue {
            target: "kind".into(),
            message: "该图表类型尚未支持（当前支持：二维表、柱状图）".into(),
        });
        return Err(issues);
    };

    let title = spec.title.trim();
    if title.chars().count() > MAX_TITLE_LEN {
        issues.push(ChartIssue {
            target: "title".into(),
            message: format!("标题最长 {MAX_TITLE_LEN} 个字符"),
        });
    }

    if kind.needs_encoding() {
        let dimension = spec.dimension.as_deref().unwrap_or("").trim();
        let measure = spec.measure.as_deref().unwrap_or("").trim();

        if dimension.is_empty() {
            issues.push(ChartIssue {
                target: "dimension".into(),
                message: "柱状图需要选择分类维度".into(),
            });
        } else {
            match plan.output_columns.iter().find(|c| c.name == dimension) {
                None => issues.push(ChartIssue {
                    target: "dimension".into(),
                    message: format!("列「{dimension}」不在该查询的输出里"),
                }),
                Some(col) => {
                    if !matches!(col.kind, crate::domain::query_plan::OutputKind::Dimension) {
                        issues.push(ChartIssue {
                            target: "dimension".into(),
                            message: format!("「{dimension}」是指标，不能作为分类维度"),
                        });
                    }
                }
            }
        }

        if measure.is_empty() {
            issues.push(ChartIssue {
                target: "measure".into(),
                message: "柱状图需要选择一个数值指标".into(),
            });
        } else {
            match plan.output_columns.iter().find(|c| c.name == measure) {
                None => issues.push(ChartIssue {
                    target: "measure".into(),
                    message: format!("列「{measure}」不在该查询的输出里"),
                }),
                Some(col) => {
                    if !matches!(col.kind, crate::domain::query_plan::OutputKind::Measure(_)) {
                        issues.push(ChartIssue {
                            target: "measure".into(),
                            message: format!("「{measure}」是维度，不能作为数值轴"),
                        });
                    }
                }
            }
        }
    }

    if issues.is_empty() {
        Ok(kind)
    } else {
        Err(issues)
    }
}

/// 校验一份**没有 QueryPlan** 的规格（手写 SQL 定义用）。
///
/// 为什么需要它：`validate` 的核心能力是「编码引用的列必须真的在输出里」，而手写 SQL
/// 的输出列在保存时并不需要先跑一遍（保存不该因为一次超时或一次网络抖动而失败），
/// SQL 投影也未必能还原出计划。所以这里只做**与数据无关的形状检查**：类型可识别、
/// 标题不超长、柱状图两个轴不空。列名对不对得上留到运行/渲染那一刻再报。
///
/// 原 `validate` 一行不改：可视化配置那条路的保证（图上列 == 查出来的列）不能放松。
pub fn validate_dynamic(spec: &ChartSpec) -> Result<ChartKind, Vec<ChartIssue>> {
    let mut issues: Vec<ChartIssue> = Vec::new();

    let Some(kind) = spec.kind() else {
        issues.push(ChartIssue {
            target: "kind".into(),
            message: "该图表类型尚未支持（当前支持：二维表、柱状图）".into(),
        });
        return Err(issues);
    };

    if spec.title.trim().chars().count() > MAX_TITLE_LEN {
        issues.push(ChartIssue {
            target: "title".into(),
            message: format!("标题最长 {MAX_TITLE_LEN} 个字符"),
        });
    }

    if kind.needs_encoding() {
        if spec.dimension.as_deref().unwrap_or("").trim().is_empty() {
            issues.push(ChartIssue {
                target: "dimension".into(),
                message: "柱状图需要选择分类维度".into(),
            });
        }
        if spec.measure.as_deref().unwrap_or("").trim().is_empty() {
            issues.push(ChartIssue {
                target: "measure".into(),
                message: "柱状图需要选择一个数值指标".into(),
            });
        }
    }

    if issues.is_empty() {
        Ok(kind)
    } else {
        Err(issues)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::dataset_field::FieldDtype;
    use crate::domain::query_plan::{
        Aggregation, Measure, OutputColumn, OutputKind, PlanFieldRef, QueryPlan, ValidatedMeasure,
        ValidatedQueryPlan,
    };
    use crate::services::query_plan::validate as validate_plan;

    fn plan() -> ValidatedQueryPlan {
        let schema = vec![
            PlanFieldRef {
                name: "站点".into(),
                dtype: FieldDtype::String,
            },
            PlanFieldRef {
                name: "gmv".into(),
                dtype: FieldDtype::Decimal,
            },
        ];
        let raw = QueryPlan {
            version_id: "v1".into(),
            dimensions: vec!["站点".into()],
            measures: vec![Measure {
                field: "gmv".into(),
                agg: Aggregation::Sum,
                alias: Some("成交额".into()),
            }],
            ..Default::default()
        };
        validate_plan(&raw, &schema).expect("plan valid")
    }

    fn spec(kind: &str) -> ChartSpec {
        ChartSpec {
            kind: kind.to_string(),
            title: "站点成交额".into(),
            dimension: None,
            measure: None,
            version_policy: VersionPolicy::Pinned,
        }
    }

    #[test]
    fn table_needs_no_encoding() {
        let kind = validate(&spec("table"), &plan()).unwrap();
        assert_eq!(kind, ChartKind::Table);
        assert!(!ChartKind::Table.needs_encoding());
    }

    #[test]
    fn bar_accepts_a_dimension_and_a_measure() {
        let mut s = spec("bar");
        s.dimension = Some("站点".into());
        s.measure = Some("成交额".into());
        assert_eq!(validate(&s, &plan()).unwrap(), ChartKind::Bar);
    }

    #[test]
    fn bar_requires_both_axes() {
        let issues = validate(&spec("bar"), &plan()).unwrap_err();
        assert_eq!(
            issues.iter().map(|i| i.target.as_str()).collect::<Vec<_>>(),
            vec!["dimension", "measure"]
        );
    }

    #[test]
    fn bar_rejects_unknown_or_swapped_columns() {
        let mut unknown = spec("bar");
        unknown.dimension = Some("不存在".into());
        unknown.measure = Some("也不存在".into());
        let issues = validate(&unknown, &plan()).unwrap_err();
        assert!(issues[0].message.contains("不在该查询的输出里"));
        assert!(issues[1].message.contains("不在该查询的输出里"));

        // 轴换位：指标当维度、维度当指标 → 两条都要报。
        let mut swapped = spec("bar");
        swapped.dimension = Some("成交额".into());
        swapped.measure = Some("站点".into());
        let issues = validate(&swapped, &plan()).unwrap_err();
        assert!(issues[0].message.contains("是指标"));
        assert!(issues[1].message.contains("是维度"));
    }

    #[test]
    fn unsupported_kind_is_reported_not_panicked() {
        // 未知类型（例如还没实现的 KPI/饼图）走人能看懂的问题列表，而不是 serde 报错。
        let issues = validate(&spec("pie"), &plan()).unwrap_err();
        assert_eq!(issues[0].target, "kind");
        assert!(issues[0].message.contains("尚未支持"));
    }

    #[test]
    fn overlong_title_is_rejected() {
        let mut s = spec("table");
        s.title = "字".repeat(MAX_TITLE_LEN + 1);
        let issues = validate(&s, &plan()).unwrap_err();
        assert_eq!(issues[0].target, "title");
    }

    #[test]
    fn empty_title_is_allowed_the_caller_decides_the_default() {
        let mut s = spec("table");
        s.title = "  ".into();
        assert!(validate(&s, &plan()).is_ok());
    }

    #[test]
    fn kind_input_tolerates_unknown_values_from_json() {
        let parsed: ChartSpec = serde_json::from_value(serde_json::json!({
            "kind": "pie",
            "title": "饼图",
        }))
        .unwrap();
        assert_eq!(parsed.kind, "pie");
        assert!(validate(&parsed, &plan()).is_err());

        let default: ChartSpec = serde_json::from_value(serde_json::json!({})).unwrap();
        assert_eq!(default.kind, "table");
    }

    #[test]
    fn version_policy_round_trips_and_defaults_to_pinned() {
        for p in [VersionPolicy::Latest, VersionPolicy::Pinned] {
            assert_eq!(VersionPolicy::parse(p.as_str()), Some(p));
        }
        assert_eq!(VersionPolicy::parse("sometimes"), None);
        // 缺省钉住：刷新数据集不该悄悄改变一张已有图表的数据。
        assert_eq!(VersionPolicy::default(), VersionPolicy::Pinned);

        let parsed: ChartSpec = serde_json::from_value(serde_json::json!({
            "kind": "table",
            "version_policy": "latest",
        }))
        .unwrap();
        assert_eq!(parsed.version_policy, VersionPolicy::Latest);
    }

    #[test]
    fn kinds_round_trip_through_their_strings() {
        for k in [ChartKind::Table, ChartKind::Bar] {
            assert_eq!(ChartKind::parse(k.as_str()), Some(k));
        }
        assert_eq!(ChartKind::parse("kpi"), None);
    }

    #[test]
    fn output_columns_helper_matches_plan_order() {
        // 校验器的输出列顺序（维度在前、指标在后）是编码校验的依据。
        let plan = plan();
        assert_eq!(
            plan.output_columns,
            vec![
                OutputColumn {
                    name: "站点".into(),
                    kind: OutputKind::Dimension
                },
                OutputColumn {
                    name: "成交额".into(),
                    kind: OutputKind::Measure(Aggregation::Sum)
                },
            ]
        );
    }

    #[test]
    fn validated_measure_is_addressable_by_its_output_name() {
        let plan = plan();
        let m: &ValidatedMeasure = &plan.measures[0];
        assert_eq!(m.output, "成交额");
    }

    #[test]
    fn dynamic_validation_checks_shape_only() {
        // 表格：只有类型与标题参与判断，列名不校验（SQL 定义的列在保存时还不知道）。
        let mut table = spec("table");
        table.dimension = Some("SQL 里的任意列".into());
        table.measure = Some("也可以是任意列".into());
        assert_eq!(validate_dynamic(&table).unwrap(), ChartKind::Table);

        // 柱状图必须有两个轴，但**不**校验它们存不存在于某个计划的输出里。
        assert_eq!(
            validate_dynamic(&spec("bar"))
                .unwrap_err()
                .iter()
                .map(|i| i.target.as_str())
                .collect::<Vec<_>>(),
            vec!["dimension", "measure"]
        );
        let mut bar = spec("bar");
        bar.dimension = Some("站点".into());
        bar.measure = Some("成交额".into());
        assert_eq!(validate_dynamic(&bar).unwrap(), ChartKind::Bar);

        // 未知类型与超长标题仍然要拦。
        assert_eq!(
            validate_dynamic(&spec("pie")).unwrap_err()[0].target,
            "kind"
        );
        let mut long = spec("table");
        long.title = "字".repeat(MAX_TITLE_LEN + 1);
        assert_eq!(validate_dynamic(&long).unwrap_err()[0].target, "title");
    }
}
