//! 模型（Model）：一次「加工」的一等公民定义（手册 §4A G1）。
//!
//! 心智来自 dbt 的「模型 = 一段 SELECT」，但**不镜像它的机制**：产物不是外部表，
//! 而是 Eidon 自己的 **新 DatasetVersion**（不可变、有版本号、有血缘、可被分析引用）。
//!
//! 与 `QueryPlan` 的分工（这是本模块最要紧的一条边界）：
//! - `QueryPlan`（`domain::query_plan`）描述「看什么」：一次分析的取数，跑完就完了；
//! - `ModelDefinition` 描述「怎么加工」：可保存、可重跑、有产物（新版本）。
//!
//! 两种作者形态共用同一个实体（§4A G2：低代码/预设 ↔ SQL 同源）：
//! - [`ModelKind::Query`]：可视化配置，由 P5 的 SQL Builder 编译成 SQL；
//! - [`ModelKind::Sql`]：用户手写的单条只读 SELECT（join 多张表就走这条）。
//!
//! 无论哪种，**规范实体都是"一段 SELECT + 它引用的版本"**，可视化配置只是它的结构化视图。

use serde::{Deserialize, Serialize};

use crate::domain::query_plan::QueryPlan;
use crate::domain::dataset_field::{
    default_display_align, default_display_boolean_style, default_display_date_format,
    default_display_decimals, default_display_format, default_display_negative,
    default_display_thousands, default_display_unit, default_display_valign,
};

/// 模型定义的表达方式（`models.kind`）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelKind {
    /// 可视化配置（维/指标/筛选/排序/limit），由 SQL Builder 编译。
    Query,
    /// 用户手写的单条只读 SELECT（多表 join 走这条）。
    Sql,
}

impl ModelKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            ModelKind::Query => "query",
            ModelKind::Sql => "sql",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "query" => Some(ModelKind::Query),
            "sql" => Some(ModelKind::Sql),
            _ => None,
        }
    }
}

/// 最近一次运行的结果状态（没跑过就是 `None`，不写假状态）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelRunStatus {
    /// 正在跑（后台任务已起）。前端据此显示"运行中"，不必等终态。
    Running,
    Succeeded,
    Failed,
}

impl ModelRunStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            ModelRunStatus::Running => "running",
            ModelRunStatus::Succeeded => "succeeded",
            ModelRunStatus::Failed => "failed",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "running" => Some(ModelRunStatus::Running),
            "succeeded" => Some(ModelRunStatus::Succeeded),
            "failed" => Some(ModelRunStatus::Failed),
            _ => None,
        }
    }
}

/// 最近一次运行的摘要（列表页据此显示状态，不必去查版本表）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModelLastRun {
    pub status: ModelRunStatus,
    /// 失败原因（面向用户的中文说明）；成功为 `None`。
    pub error: Option<String>,
    pub at: String,
}

/// 输出字段投影的一项（§4A G2 Stage 2）：产物里的这一列**从内层 SQL 的哪一列来、叫什么**。
///
/// `visible = false` 表示"这一列不要"：投影会把它从产物里去掉（中间过程的辅助列、
/// join 出来的重复列，都不该出现在别人要用的数据集里）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModelOutputField {
    /// 内层 SQL 产出的列名（投影的输入）。
    pub source: String,
    /// 输出名（默认与 `source` 相同）。
    pub name: String,
    /// 是否进入产物。
    #[serde(default = "default_true")]
    pub visible: bool,
    /// 用户在这一列上配过的**显示格式**；`None` = 没配过。
    ///
    /// "没配过"（None）与"配成默认值"（Some(全默认)）是两件事：前者交给物化阶段按
    /// 「继承来源列的格式 → 按 dtype 给默认」来定（`services::model::resolve_display_configs`），
    /// 后者是用户明确看过的选择，必须原样落库。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display: Option<FieldDisplayConfig>,
}

/// 一列的显示格式（§4A G2 第二步里 FormatEditor 配的那些）。
///
/// 单独立一个结构而不是把十几个字段平铺到 `ModelOutputField` 上：`Option<FieldDisplayConfig>`
/// 才表达得出"没配过"；平铺就得靠"值等于默认值"来猜，那正是"用户没改却被覆盖"的来源。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FieldDisplayConfig {
    /// 数值格式：plain / thousands / percent / scientific。
    #[serde(default = "default_display_format")]
    pub display_format: String,
    /// 显示小数位：>=0 固定，-1 自动。
    #[serde(default = "default_display_decimals")]
    pub display_decimals: i32,
    /// 千分位开关（与 `display_format = thousands` 配套）。
    #[serde(default = "default_display_thousands")]
    pub display_thousands: bool,
    /// 空值展示文字（自由文本；"dash"/"blank" 是历史值）。
    #[serde(default)]
    pub null_display: String,
    /// 水平对齐：auto / left / center / right。
    #[serde(default = "default_display_align")]
    pub display_align: String,
    /// 垂直对齐：top / center / bottom。
    #[serde(default = "default_display_valign")]
    pub display_valign: String,
    /// 最大显示长度（0 = 不限）。
    #[serde(default)]
    pub display_max_len: i32,
    /// 前缀（只影响展示）。
    #[serde(default)]
    pub display_prefix: String,
    /// 后缀（只影响展示）。
    #[serde(default)]
    pub display_suffix: String,
    /// 文本是否换行。
    #[serde(default)]
    pub display_wrap: bool,
    /// 数值单位缩写：none / k / m / b。
    #[serde(default = "default_display_unit")]
    pub display_unit: String,
    /// 负数样式：minus / parens。
    #[serde(default = "default_display_negative")]
    pub display_negative: String,
    /// 日期显示预设：iso / cn / us / short / datetime / time。
    #[serde(default = "default_display_date_format")]
    pub display_date_format: String,
    /// 布尔显示样式：yesno / check / truefalse / binary / custom。
    #[serde(default = "default_display_boolean_style")]
    pub display_boolean_style: String,
    /// 自定义 TRUE 文案（style = custom）。
    #[serde(default)]
    pub display_boolean_true: String,
    /// 自定义 FALSE 文案（style = custom）。
    #[serde(default)]
    pub display_boolean_false: String,
    /// 一律当纯文本渲染。
    #[serde(default)]
    pub display_as_text: bool,
}

impl Default for FieldDisplayConfig {
    fn default() -> Self {
        Self {
            display_format: default_display_format(),
            display_decimals: default_display_decimals(),
            display_thousands: default_display_thousands(),
            null_display: String::new(),
            display_align: default_display_align(),
            display_valign: default_display_valign(),
            display_max_len: 0,
            display_prefix: String::new(),
            display_suffix: String::new(),
            display_wrap: false,
            display_unit: default_display_unit(),
            display_negative: default_display_negative(),
            display_date_format: default_display_date_format(),
            display_boolean_style: default_display_boolean_style(),
            display_boolean_true: String::new(),
            display_boolean_false: String::new(),
            display_as_text: false,
        }
    }
}

impl From<&crate::domain::dataset_field::DatasetField> for FieldDisplayConfig {
    /// 继承：把来源那一列已经落库的显示配置原样搬过来（复合数据集的口径）。
    fn from(f: &crate::domain::dataset_field::DatasetField) -> Self {
        Self {
            display_format: f.display_format.as_str().to_string(),
            display_decimals: f.display_decimals,
            display_thousands: f.display_thousands,
            null_display: f.null_display.clone(),
            display_align: f.display_align.clone(),
            display_valign: f.display_valign.clone(),
            display_max_len: f.display_max_len,
            display_prefix: f.display_prefix.clone(),
            display_suffix: f.display_suffix.clone(),
            display_wrap: f.display_wrap,
            display_unit: f.display_unit.clone(),
            display_negative: f.display_negative.clone(),
            display_date_format: f.display_date_format.clone(),
            display_boolean_style: f.display_boolean_style.clone(),
            display_boolean_true: f.display_boolean_true.clone(),
            display_boolean_false: f.display_boolean_false.clone(),
            display_as_text: f.display_as_text,
        }
    }
}


fn default_true() -> bool {
    true
}

/// 模型的**定义本体**——「一段 SELECT」的两种表达方式，二者只有一个非空。
///
/// 用 `serde` 原样存进 `models.definition_json`：读回来时一律重新过校验器，
/// 存库不豁免校验（字段改名、版本删除都会让三周前的合法定义今天不合法）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModelDefinition {
    pub kind: ModelKind,
    /// `kind = sql` 时的 SQL 正文。**绝不进日志。**
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sql: Option<String>,
    /// `kind = query` 时的结构化配置。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<QueryPlan>,
    /// 输出字段投影（改名/隐藏）。`None` = 不投影（旧定义，SQL 原样执行）。
    ///
    /// 只对 `kind = sql` 有意义：`kind = query` 的输出列由 QueryPlan 自己决定。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<Vec<ModelOutputField>>,
}

impl ModelDefinition {
    pub fn sql(sql: impl Into<String>) -> Self {
        ModelDefinition {
            kind: ModelKind::Sql,
            sql: Some(sql.into()),
            plan: None,
            output: None,
        }
    }

    /// 带输出字段投影的 SQL 定义（`output` 为 `None`/空 = 与 [`Self::sql`] 相同）。
    pub fn sql_with_output(sql: impl Into<String>, output: Option<Vec<ModelOutputField>>) -> Self {
        let mut definition = Self::sql(sql);
        definition.output = output.filter(|fields| !fields.is_empty());
        definition
    }

    pub fn query(plan: QueryPlan) -> Self {
        ModelDefinition {
            kind: ModelKind::Query,
            sql: None,
            plan: Some(plan),
            output: None,
        }
    }

    /// 输出字段投影（没配就是 `None`）。
    pub fn output_fields(&self) -> Option<&[ModelOutputField]> {
        self.output.as_deref()
    }

    /// SQL 正文（仅 `kind = sql`）。调用方要拿它去执行/校验，**不要**拿去打日志。
    pub fn sql_text(&self) -> Option<&str> {
        self.sql.as_deref()
    }
}

/// 一个存下来的模型。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Model {
    pub id: String,
    /// 模型挂在哪个数据集上（产出的新版本也属于这个数据集）。
    pub dataset_id: String,
    pub name: String,
    pub definition: ModelDefinition,
    /// 定义引用的版本——血缘的来源端。
    pub source_version_ids: Vec<String>,
    /// SQL 里能引用的表名，与 `source_version_ids` **按下标对齐**。
    ///
    /// 空 = 旧数据：按 `v1`、`v2`… 补默认值（旧定义里写的就是这些名字，所以不变义）。
    pub source_aliases: Vec<String>,
    /// 最近一次运行物化出来的版本（没跑过/失败为 `None`）。
    pub produced_version_id: Option<String>,
    pub last_run: Option<ModelLastRun>,
    pub created_at: String,
    pub updated_at: String,
}

impl Model {
    pub fn sql_text(&self) -> Option<&str> {
        self.definition.sql_text()
    }

    /// 实际生效的别名：存了就用存的，没存（旧数据/未指定）就按 `v1`、`v2`… 补。
    pub fn effective_aliases(&self) -> Vec<String> {
        effective_aliases(&self.source_aliases, self.source_version_ids.len())
    }
}

/// 别名的补默认逻辑（**只定义一次**：存储读取、命令层、前端展示都要用同一套）。
pub fn effective_aliases(aliases: &[String], source_count: usize) -> Vec<String> {
    if aliases.len() == source_count && source_count > 0 {
        return aliases.to_vec();
    }
    (0..source_count)
        .map(crate::services::sql_analysis::default_alias)
        .collect()
}

/// 新建/更新模型时提交的定义（命令层 DTO，写库前必须先过 `services::model::validate`）。
#[derive(Debug, Clone, Deserialize)]
pub struct SaveModel {
    /// `None` = 新建；`Some` = 更新那一条（保留 id 与血缘、产物版本）。
    #[serde(default)]
    pub id: Option<String>,
    pub dataset_id: String,
    pub name: String,
    pub definition: ModelDefinition,
    /// 来源版本；SQL 里的表名顺序就是它的顺序。
    #[serde(default)]
    pub source_version_ids: Vec<String>,
    /// SQL 里要用的表名（可空 = 用默认的 `v1`、`v2`…）。
    #[serde(default)]
    pub source_aliases: Vec<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kind_round_trips_through_its_stored_string() {
        for kind in [ModelKind::Query, ModelKind::Sql] {
            assert_eq!(ModelKind::parse(kind.as_str()), Some(kind));
        }
        assert_eq!(ModelKind::parse("visual"), None);
    }

    #[test]
    fn definition_json_omits_the_unused_arm() {
        // 存库形态要干净：SQL 模型不该在 JSON 里带一个 `plan: null`。
        let sql = serde_json::to_string(&ModelDefinition::sql("SELECT 1")).unwrap();
        assert_eq!(sql, r#"{"kind":"sql","sql":"SELECT 1"}"#);

        let query = ModelDefinition::query(QueryPlan {
                                               calc: Vec::new(),
            version_id: "v1".into(),
            dimensions: vec!["站点".into()],
            measures: vec![],
            filters: vec![],
            order_by: vec![],
            limit: None,
            rank: None,
        });
        let json = serde_json::to_string(&query).unwrap();
        assert!(!json.contains("\"sql\""));
        assert_eq!(
            serde_json::from_str::<ModelDefinition>(&json).unwrap(),
            query
        );
    }

    #[test]
    fn run_status_round_trips() {
        for s in [
            ModelRunStatus::Running,
            ModelRunStatus::Succeeded,
            ModelRunStatus::Failed,
        ] {
            assert_eq!(ModelRunStatus::parse(s.as_str()), Some(s));
        }
        assert_eq!(ModelRunStatus::parse("stuck"), None);
    }
}
