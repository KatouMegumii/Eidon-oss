//! QueryRun / QueryData —— 一次分析查询的**运行记录**与结果（P5）。
//!
//! 为什么要单独记一笔：分析结果可能"只对了一半"——行数撞上上限、值被截断、
//! 上游取数本身不全。这些情况如果只表现为"少了几行"，用户会当成事实做决策。
//! 所以：结果里带一个**一等的** `quality` 标记（`QualityNote`），运行记录带
//! `status`，UI 直接把它们渲染成角标 + 说明，而不是默默返回部分数据。
//!
//! P5 之前，导入侧（P1 profile 未跑完、P4 取数上限）各自用 `Vec<String> warnings`
//! 表达同类事实；S4 会把它们收敛到这里的 [`QualityCode`]，让"数据不完整"只有一种说法。

use crate::domain::query_plan::OutputKind;
use serde::{Deserialize, Serialize};

/// 一次运行的结局。`Truncated` 是独立的结局而不是成功：结果可用但**不完整**。
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum QueryStatus {
    /// 正常返回，结果完整。
    Succeeded,
    /// 返回了结果，但被行数上限截断（还有没返回的行）。
    Truncated,
    /// 查询失败（超时 / SQL 执行错误）；此时没有结果行。
    Failed,
}

/// 一次查询的运行记录（耗时 / 行数 / 结局）。持久化后即 `query_runs` 一行。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub struct QueryRun {
    pub status: QueryStatus,
    /// 实际返回给前端的行数。
    pub row_count: usize,
    /// 查询耗时（毫秒，含 DuckDB 引擎内的读取/聚合时间）。
    pub elapsed_ms: u64,
    /// 本次生效的行数上限（plan 里解析后的值）。
    pub limit: usize,
    /// 失败原因；仅 `Failed` 时存在。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl QueryRun {
    pub fn succeeded(row_count: usize, elapsed_ms: u64, limit: usize) -> Self {
        Self {
            status: QueryStatus::Succeeded,
            row_count,
            elapsed_ms,
            limit,
            error: None,
        }
    }

    pub fn truncated(row_count: usize, elapsed_ms: u64, limit: usize) -> Self {
        Self {
            status: QueryStatus::Truncated,
            row_count,
            elapsed_ms,
            limit,
            error: None,
        }
    }

    pub fn failed(error: impl Into<String>, elapsed_ms: u64, limit: usize) -> Self {
        Self {
            status: QueryStatus::Failed,
            row_count: 0,
            elapsed_ms,
            limit,
            error: Some(error.into()),
        }
    }

    /// 这次运行是否没能给出完整结果。
    pub fn is_partial(&self) -> bool {
        self.status != QueryStatus::Succeeded
    }
}

/// 质量标记的代码。UI 可据此决定图标/文案，不需要解析 message。
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum QualityCode {
    /// 结果被行数上限截断。
    RowLimit,
    /// 数据源按自身上限截断（来源快照的 `source_truncated`）：导入那一刻就少了行，
    /// 之后所有分析都建立在这份不完整的数据之上。
    SourceLimit,
    /// Profile 没能覆盖全部字段（如某个 ordinal 在数据文件里不存在）。
    ProfileIncomplete,
}

/// 一条"结果不完整/需要提醒"的说明。有 `quality` 就一定不是完整结果。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub struct QualityNote {
    pub code: QualityCode,
    /// 面向用户的中文说明（可直接显示）。
    pub message: String,
}

impl QualityNote {
    pub fn row_limit(limit: usize) -> Self {
        Self {
            code: QualityCode::RowLimit,
            message: format!("结果达到行数上限 {limit}，仅返回前 {limit} 行"),
        }
    }

    /// 源头就截断了：源端只说"超限"、不给具体行数，所以这里也不编造数字。
    pub fn source_limit() -> Self {
        Self {
            code: QualityCode::SourceLimit,
            message: "数据源按自身上限截断，该数据集不是全量数据".to_string(),
        }
    }

    /// Profile 只覆盖了一部分字段：把缺失的字段名列出来，用户才知道差在哪。
    pub fn profile_incomplete(missing: &[String]) -> Self {
        Self {
            code: QualityCode::ProfileIncomplete,
            message: format!(
                "有 {} 个字段在数据文件中不存在（可能已删除列）：{}",
                missing.len(),
                missing.join("、")
            ),
        }
    }
}

/// 结果集的一列：名字 + 类型 + 是维度还是指标。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub struct QueryColumn {
    pub name: String,
    /// 前端格式化的类型（`string` / `integer` / `decimal` / `date` …）。
    pub dtype: String,
    pub kind: OutputKind,
}

/// 一次分析查询的结果：列定义 + 行（每行是**按列顺序**的数组，紧凑传输）。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub struct QueryData {
    pub version_id: String,
    /// 列顺序 = 维度在前、指标在后，与 plan 的 `output_columns` 一致。
    pub columns: Vec<QueryColumn>,
    pub rows: Vec<Vec<serde_json::Value>>,
    pub run: QueryRun,
    /// 空表示结果完整可信；非空即"部分结果"，UI 必须显示。
    #[serde(default)]
    pub quality: Vec<QualityNote>,
}

impl QueryData {
    /// 结果是否不完整（有任一质量标记）。
    pub fn is_partial(&self) -> bool {
        !self.quality.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn truncated_run_is_partial_and_carries_the_limit() {
        let run = QueryRun::truncated(5000, 42, 5000);
        assert!(run.is_partial());
        assert_eq!(run.row_count, 5000);
        assert_eq!(run.limit, 5000);
        assert!(run.error.is_none());
    }

    #[test]
    fn succeeded_run_is_not_partial() {
        assert!(!QueryRun::succeeded(3, 7, 5000).is_partial());
    }

    #[test]
    fn failed_run_keeps_the_reason() {
        let run = QueryRun::failed("查询超时（30 秒）", 30_000, 5000);
        assert!(run.is_partial());
        assert_eq!(run.row_count, 0);
        assert_eq!(run.error.as_deref(), Some("查询超时（30 秒）"));
    }

    #[test]
    fn source_limit_note_does_not_invent_a_row_count() {
        let note = QualityNote::source_limit();
        assert_eq!(note.code, QualityCode::SourceLimit);
        assert!(note.message.contains("截断"));
        // 源端只回"超限"，被砍掉多少行是未知的 —— 文案里不能出现数字。
        assert!(!note.message.chars().any(|c| c.is_ascii_digit()));
    }

    #[test]
    fn profile_incomplete_note_lists_the_missing_fields() {
        let note = QualityNote::profile_incomplete(&["旧列A".to_string(), "旧列B".to_string()]);
        assert_eq!(note.code, QualityCode::ProfileIncomplete);
        assert!(note.message.contains("2 个字段"));
        assert!(note.message.contains("旧列A、旧列B"));
    }

    #[test]
    fn row_limit_note_mentions_the_limit() {
        let note = QualityNote::row_limit(200);
        assert_eq!(note.code, QualityCode::RowLimit);
        assert!(note.message.contains("200"));

        let data = QueryData {
            version_id: "v1".into(),
            columns: vec![],
            rows: vec![],
            run: QueryRun::truncated(200, 5, 200),
            quality: vec![note],
        };
        assert!(data.is_partial());
    }

    #[test]
    fn complete_result_is_not_partial() {
        let data = QueryData {
            version_id: "v1".into(),
            columns: vec![],
            rows: vec![],
            run: QueryRun::succeeded(0, 5, 5000),
            quality: vec![],
        };
        assert!(!data.is_partial());
    }
}
