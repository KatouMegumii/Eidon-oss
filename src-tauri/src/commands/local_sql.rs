//! 本地只读 SQL —— **取数层的公共命令**。
//!
//! 这个文件原来叫 `commands/analysis.rs`（"分析"那套可视化界面的命令也在这里）。
//! 2026-09-22 分析功能整体停用后，可视化计划那条路（`run_query_plan` 与非 SQL 的图表 CRUD）
//! 已经删掉，留下的是**与界面无关的取数层**：
//!
//! - `run_sql_analysis` —— 跑一段只读 SQL（复合数据集的 SQL 模式预览在用）；
//! - `project_sql` / `compile_query_sql` —— Plan ↔ SQL 互转（P5.5「SQL 是定义，可视化配置是它的
//!   投影」那套架构；界面上暂时没有调用者，保留给重新规划后的分析面）；
//! - `save_sql_analysis_chart` / `update_sql_analysis_chart` —— 存"以 SQL 为定义"的图表
//!   （同一张 `analysis_charts` 表，数据保留）。
//!
//! 归属上它们是**公共件**不是某个界面专有：`commands/model.rs` 与 `domain/model.rs`（query 型模型
//! 就是一个 `QueryPlan`）都在用同一层的类型与服务。IPC 名字里的 "analysis" 是历史线名，保留不改。

//! 图表分析（P5）：把前端提交的 `QueryPlan` 在版本 Parquet 上只读跑一遍。
//!
//! P5.5 增加了第二条路径：**用户手写的只读 SQL**（`run_sql_analysis` /
//! `project_sql` / `save_sql_analysis_chart`）。它是"前端绝不提交 SQL"这条红线的
//! 一个有界例外：单条 SELECT、表名只能是本分析声明的版本（注册成视图）、同样的超时与
//! 行数上限、同样的 quality 标记；**SQL 正文绝不进日志**，只记长度与引用版本数。
//! SQL 是定义，可视化配置是它的投影（`project_sql`），投不出来就置空并说明原因。
//!
//! 边界与预览接口一致：
//! - 查询目标只能来自 `DatasetVersion`（`plan.version_id`），文件路径由后端解析，
//!   前端**不能**传路径或 SQL；
//! - 只有 **visible** 字段可见可查；
//! - 校验失败不是"系统错误"：返回 `issues` 让界面逐项标红（`data` 为 `None`），
//!   执行失败（超时等）才走结构化 `Err`。

use serde::Serialize;
use tauri::State;

use crate::domain::chart_spec::{self, ChartIssue, ChartSpec};
use crate::domain::dataset_version::VersionStatus;
use crate::domain::query_plan::{
    PlanFieldRef, PlanIssue, PlanIssueCode, QueryPlan, DEFAULT_LIMIT, MAX_LIMIT,
};
use crate::domain::query_run::QueryData;
use crate::error::{AppError, CommandResult};
use crate::repo::analysis_chart::{AnalysisChartRepository, SqliteAnalysisChartRepo, StoredChart};
use crate::repo::dataset_field::{DatasetFieldRepository, SqliteDatasetFieldRepo};
use crate::repo::dataset_version::{DatasetVersionRepository, SqliteDatasetVersionRepo};
use crate::services::query_exec::{self, QuerySource};
use crate::services::query_plan::validate;
use crate::services::sql_analysis::{self, SqlSource};
use crate::services::sql_guard;
use crate::services::sql_project::{self, SqlProjection};
use crate::state::AppState;

/// 一次分析运行的返回：要么有结果，要么有计划问题（二选一，不会都空）。
#[derive(Debug, Serialize)]
pub struct AnalysisRun {
    /// 计划有问题时为 `None`。
    pub data: Option<QueryData>,
    /// 校验问题（一次给全）。为空表示计划通过校验。
    pub issues: Vec<PlanIssue>,
}

// ── 手写只读 SQL（P5.5）──────────────────────────────────────────────────────

/// 把只读校验的原因包成前端能逐条显示的问题（**不是**系统错误）。
fn sql_issues(reasons: Vec<String>) -> Vec<PlanIssue> {
    reasons
        .into_iter()
        .map(|message| PlanIssue {
            target: "sql".to_string(),
            code: PlanIssueCode::InvalidSql,
            message,
        })
        .collect()
}

/// 错误信息里回显 SQL 片段时的长度上限（绝不回显整条 SQL）。
const MAX_SQL_ECHO: usize = 200;

/// 把一串原因合成一条面向用户的短消息（超长截断，避免把整条 SQL 写到错误里）。
fn brief_reason(reasons: &[String]) -> String {
    let joined = reasons.join("；");
    if joined.chars().count() <= MAX_SQL_ECHO {
        return joined;
    }
    let cut: String = joined.chars().take(MAX_SQL_ECHO).collect();
    format!("{cut}…")
}

/// 行数上限的归一化与检查（与 `query_plan::validate_limit` 同一套边界）。
fn normalize_sql_limit(limit: Option<usize>) -> Result<usize, PlanIssue> {
    match limit {
        None => Ok(DEFAULT_LIMIT),
        Some(0) => Err(PlanIssue {
            target: "limit".to_string(),
            code: PlanIssueCode::LimitOutOfRange,
            message: "行数上限必须大于 0".to_string(),
        }),
        Some(n) if n > MAX_LIMIT => Err(PlanIssue {
            target: "limit".to_string(),
            code: PlanIssueCode::LimitOutOfRange,
            message: format!("行数上限最多 {MAX_LIMIT}"),
        }),
        Some(n) => Ok(n),
    }
}

/// 解析一组版本 → [`SqlSource`]，别名按顺序给：`v1`、`v2`…（SQL 里引用它们）。
///
/// alias 只由这里生成（`v` + 序号），所以天然满足 `[A-Za-z0-9_]`；`sql_analysis` 仍会
/// 再校验一遍——那是给"将来别名可以由用户命名"留的防线，不是给这里兜底。
pub(crate) fn resolve_sql_sources(
    conn: &rusqlite::Connection,
    state: &AppState,
    version_ids: &[String],
) -> Result<Vec<SqlSource>, AppError> {
    // 没给别名就用默认的 v1、v2…（旧定义与"只有一份来源"的场景）。
    let aliases: Vec<String> = (0..version_ids.len())
        .map(sql_analysis::default_alias)
        .collect();
    resolve_sql_sources_with_aliases(conn, state, version_ids, &aliases)
}

/// 同上，但表名由调用方给（用户命名的别名，§4A）。
///
/// `aliases` 必须与 `version_ids` 一一对应；别名的合法性由 `sql_analysis` 在执行前再挡一次
/// （这里是入口检查，那边是最后一道）。
pub(crate) fn resolve_sql_sources_with_aliases(
    conn: &rusqlite::Connection,
    state: &AppState,
    version_ids: &[String],
    aliases: &[String],
) -> Result<Vec<SqlSource>, AppError> {
    if version_ids.is_empty() {
        return Err(AppError::InvalidInput(
            "手写 SQL 至少要指定一个数据来源版本".into(),
        ));
    }
    if aliases.len() != version_ids.len() {
        return Err(AppError::InvalidInput(format!(
            "来源别名有 {} 个、来源版本有 {} 个：必须一一对应",
            aliases.len(),
            version_ids.len()
        )));
    }
    let mut sources: Vec<SqlSource> = Vec::with_capacity(version_ids.len());
    for (i, version_id) in version_ids.iter().enumerate() {
        let (source, _schema) = resolve_source(conn, state, version_id)?;
        sources.push(SqlSource {
            version_id: version_id.clone(),
            alias: aliases[i].trim().to_string(),
            source,
        });
    }
    Ok(sources)
}

/// 有别名就用别名注册视图，没给就走默认的 `v1`、`v2`…。
fn resolve_sql_sources_for(
    conn: &rusqlite::Connection,
    state: &AppState,
    version_ids: &[String],
    aliases: &[String],
) -> Result<Vec<SqlSource>, AppError> {
    if aliases.is_empty() {
        return resolve_sql_sources(conn, state, version_ids);
    }
    resolve_sql_sources_with_aliases(conn, state, version_ids, aliases)
}

/// 跑一条手写只读 SQL。
///
/// 只读校验失败**不是**系统错误：返回 `issues`（`code = invalid_sql`、`target = sql`）
/// 让界面逐条展示，`data` 为 `None`。
///
/// `source_aliases` 是 SQL 里能引用的表名（与 `source_version_ids` 按下标对齐，空 = 默认
/// `v1`、`v2`…）。**必须与"写这段 SQL 的界面"用同一份别名**：复合向导的预览原来没带别名，
/// 于是用户按别名写好的 SQL 在预览时报「表不存在，Did you mean "v1"?」。
#[tauri::command(rename_all = "snake_case")]
pub async fn run_sql_analysis(
    source_version_ids: Vec<String>,
    sql: String,
    limit: Option<usize>,
    // SQL 里引用的表名（与 source_version_ids 按下标对齐）；缺省/空 = 默认 v1、v2…
    source_aliases: Option<Vec<String>>,
    state: State<'_, AppState>,
) -> CommandResult<AnalysisRun> {
    // SQL 正文绝不进日志：只记长度与引用版本数。
    tracing::info!(
        sql_len = sql.len(),
        sources = source_version_ids.len(),
        "run sql analysis"
    );

    if let Err(reasons) = sql_guard::validate_read_only(&sql) {
        return Ok(AnalysisRun {
            data: None,
            issues: sql_issues(reasons),
        });
    }
    let limit = match normalize_sql_limit(limit) {
        Ok(limit) => limit,
        Err(issue) => {
            return Ok(AnalysisRun {
                data: None,
                issues: vec![issue],
            })
        }
    };

    // 元数据在 DB 锁内解决，随后立刻释放：DuckDB 才是慢的那部分。
    let sources = {
        let conn = state
            .db
            .lock()
            .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;
        resolve_sql_sources_for(
            &conn,
            &state,
            &source_version_ids,
            &source_aliases.unwrap_or_default(),
        )?
    };

    tokio::task::spawn_blocking(move || {
        let data = sql_analysis::execute_sql(&sql, &sources, limit)?;
        Ok::<_, AppError>(AnalysisRun {
            data: Some(data),
            issues: Vec::new(),
        })
    })
    .await
    .map_err(|e| AppError::Internal(format!("sql analysis task join failed: {e}")))?
    .map_err(Into::into)
}

/// 跑一份 `QueryPlan`（图表组件的取数）。
///
/// 与 `run_sql_analysis` 同一条边界，只是入口从"一段 SQL 文本"换成"结构化计划"：
/// 前端**不提交 SQL**，列名在这里对着版本的 schema 校验，SQL 由
/// `query_sql::build_sql` 拼、`query_exec` 跑（只读 / 超时 / 行数上限全都沿用）。
///
/// 校验失败不是系统错误：返回 `issues` 让界面逐项标红，`data` 为 `None`。
#[tauri::command(rename_all = "snake_case")]
pub async fn run_chart_query(
    plan: QueryPlan,
    state: State<'_, AppState>,
) -> CommandResult<AnalysisRun> {
    // 图表每次改通道都会来一发：只记形状，不记内容（没有敏感信息，但日志要短）。
    tracing::info!(
        dims = plan.dimensions.len(),
        measures = plan.measures.len(),
        "run chart query"
    );

    let (source, schema) = {
        let conn = state
            .db
            .lock()
            .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;
        resolve_source(&conn, &state, &plan.version_id)?
    };

    let validated = match validate(&plan, &schema) {
        Ok(v) => v,
        Err(issues) => {
            return Ok(AnalysisRun {
                data: None,
                issues,
            })
        }
    };

    // DuckDB 是慢的那部分，放到阻塞线程池里跑，别占住命令线程。
    tokio::task::spawn_blocking(move || {
        let data = query_exec::execute(&validated, &source)?;
        Ok::<_, AppError>(AnalysisRun {
            data: Some(data),
            issues: Vec::new(),
        })
    })
    .await
    .map_err(|e| AppError::Internal(format!("chart query task join failed: {e}")))?
    .map_err(Into::into)
}

/// 把 SQL 投影成可视化配置（能还原多少算多少）。
///
/// `params` 是 `build_sql` 生成 SQL 时的参数数组（顺序：filters → limit），用来把
/// `?n` 还原成字面量。手写 SQL 没有占位符时传空数组。投影失败不是错误：`plan` 为
/// `None`、`unsupported` 里逐条说明原因，界面据此把配置栏降级为只读。
#[tauri::command(rename_all = "snake_case")]
pub async fn project_sql(
    sql: String,
    source_version_ids: Vec<String>,
    params: Vec<String>,
    state: State<'_, AppState>,
) -> CommandResult<SqlProjection> {
    tracing::info!(
        sql_len = sql.len(),
        sources = source_version_ids.len(),
        "project sql"
    );

    // 投影的前提是这条 SQL 是"能跑的只读 SQL"；不合法就没必要猜它的配置形态。
    if let Err(reasons) = sql_guard::validate_read_only(&sql) {
        return Err(AppError::InvalidInput(brief_reason(&reasons)).into());
    }

    let sources = {
        let conn = state
            .db
            .lock()
            .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;
        resolve_sql_sources(&conn, &state, &source_version_ids)?
    };

    // 纯字符串解析，不碰 DuckDB，也没有 DB 锁，直接在命令线程里做完。
    Ok(sql_project::project(&sql, &sources, &params))
}

/// 保存一条 SQL 分析图表（SQL 定义 + 图表规格）。
///
/// 与 `save_analysis_chart` 的区别：SQL 定义没有"计划"可校验，图表规格走轻量校验
/// （[`chart_spec::validate_dynamic`]：类型/标题/柱状图两个轴），列名对不对得上留到
/// 运行时再报。**不执行查询**：保存不该因为一次超时或一次取数失败而失败。
#[tauri::command(rename_all = "snake_case")]
pub async fn save_sql_analysis_chart(
    sql: String,
    source_version_ids: Vec<String>,
    spec: ChartSpec,
    params: Option<Vec<String>>,
    state: State<'_, AppState>,
) -> CommandResult<SaveChartResult> {
    tracing::info!(
        sql_len = sql.len(),
        sources = source_version_ids.len(),
        "save sql analysis chart"
    );

    if let Err(reasons) = sql_guard::validate_read_only(&sql) {
        return Ok(SaveChartResult {
            chart: None,
            plan_issues: sql_issues(reasons),
            chart_issues: Vec::new(),
        });
    }

    let conn = state
        .db
        .lock()
        .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;
    let sources = resolve_sql_sources(&conn, &state, &source_version_ids)?;

    let kind = match chart_spec::validate_dynamic(&spec) {
        Ok(kind) => kind,
        Err(chart_issues) => {
            return Ok(SaveChartResult {
                chart: None,
                plan_issues: Vec::new(),
                chart_issues,
            })
        }
    };

    // 投影是"尽力而为"：投不出来也照样能存（SQL 才是定义）。存一个占位计划是为了
    // 让 `query_plans` 的形状统一（版本外键、级联删除都靠它）。
    let projection = sql_project::project(&sql, &sources, params.as_deref().unwrap_or(&[]));
    let plan = projection.plan.unwrap_or_else(|| QueryPlan {
        version_id: sources[0].version_id.clone(),
        ..Default::default()
    });

    let stored =
        SqliteAnalysisChartRepo(&conn).save_sql(&plan, &spec, kind, &sql, &source_version_ids)?;
    Ok(SaveChartResult {
        chart: Some(stored.into()),
        plan_issues: Vec::new(),
        chart_issues: Vec::new(),
    })
}

// ── 图表的保存 / 重开 / 列表（P5 · S5）────────────────────────────────────────

/// 一张存下来的图表（IPC 形状）。
#[derive(Debug, Serialize)]
pub struct AnalysisChart {
    pub id: String,
    /// `table` / `bar`（图表类型）。
    pub kind: String,
    pub title: String,
    pub dimension: Option<String>,
    pub measure: Option<String>,
    pub version_policy: String,
    pub version_id: String,
    /// 版本所属数据集（项目级列表要据此深链回数据集详情）。
    pub dataset_id: String,
    /// 查询定义是可视化计划还是手写 SQL（`plan` / `sql`）。
    ///
    /// 字段名刻意不叫 `kind`：上面那个 `kind` 已经是图表类型了，两个 kind 撞在一起
    /// 是这类 DTO 最容易出的错。
    pub query_kind: String,
    /// 手写 SQL 的正文（可视化计划为 `None`）。重开时按它走 SQL 分支。
    pub sql: Option<String>,
    /// 这个定义引用到的版本（血缘）。可视化计划只有一条；SQL 定义可能有多条。
    pub source_version_ids: Vec<String>,
    /// 完整查询计划：可视化配置重开时直接拿去跑，不需要用户重新配一遍；
    /// 手写 SQL 的"计划"是**尽力投影**的产物（投不出来时是占位），以 `sql` 为准。
    pub plan: QueryPlan,
    pub created_at: String,
    pub updated_at: String,
}

impl From<StoredChart> for AnalysisChart {
    fn from(c: StoredChart) -> Self {
        Self {
            id: c.id,
            kind: c.kind.as_str().to_string(),
            title: c.title,
            dimension: c.dimension,
            measure: c.measure,
            version_policy: c.version_policy.as_str().to_string(),
            version_id: c.version_id,
            dataset_id: c.dataset_id,
            query_kind: c.query_kind.as_str().to_string(),
            sql: c.sql,
            source_version_ids: c.source_version_ids,
            plan: c.plan,
            created_at: c.created_at,
            updated_at: c.updated_at,
        }
    }
}

/// 保存结果：要么存下来了，要么给出"为什么不能存"。
#[derive(Debug, Serialize)]
pub struct SaveChartResult {
    pub chart: Option<AnalysisChart>,
    /// 查询计划本身的问题。
    pub plan_issues: Vec<PlanIssue>,
    /// 图表规格与计划不自洽的问题（编码引用了不存在的列等）。
    pub chart_issues: Vec<ChartIssue>,
}

/// 把可视化配置编译成一段**可读、可直接运行**的 SQL（只编译，不执行）。
///
/// 用途：界面上的「SQL」作者面需要展示"这套配置对应什么 SQL"，用户也可以在它上面继续手改。
/// 计划自身不合法时返回 `InvalidInput`（把校验问题拼成一句），因为这里是"编译"而不是"跑查询"，
/// 没有可供逐条展示结果的位置。
#[tauri::command(rename_all = "snake_case")]
pub async fn compile_query_sql(
    plan: QueryPlan,
    state: State<'_, AppState>,
) -> CommandResult<String> {
    let (source, schema) = {
        let conn = state
            .db
            .lock()
            .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;
        resolve_source(&conn, &state, &plan.version_id)?
    };
    let validated = validate(&plan, &schema).map_err(|issues| {
        AppError::InvalidInput(
            issues
                .iter()
                .map(|i| i.message.clone())
                .collect::<Vec<_>>()
                .join("；"),
        )
    })?;
    // 编译产物必须是**能在 SQL 面直接跑**的写法：表名用来源别名（v1），而不是
    // `read_parquet('…')`——后者提交给 SQL 执行侧会被只读守卫按"访问文件"拒掉。
    let alias = sql_analysis::source_alias(0);
    tokio::task::spawn_blocking(move || query_exec::compile_sql(&validated, &source, &alias))
        .await
        .map_err(|e| AppError::Internal(format!("compile task join failed: {e}")))?
        .map_err(Into::into)
}

/// 原地更新一张 **SQL 定义**的分析（不新增记录）。
#[tauri::command(rename_all = "snake_case")]
pub async fn update_sql_analysis_chart(
    chart_id: String,
    sql: String,
    source_version_ids: Vec<String>,
    spec: ChartSpec,
    params: Option<Vec<String>>,
    state: State<'_, AppState>,
) -> CommandResult<SaveChartResult> {
    tracing::info!(
        sql_len = sql.len(),
        sources = source_version_ids.len(),
        "update sql analysis chart"
    );
    if let Err(reasons) = sql_guard::validate_read_only(&sql) {
        return Ok(SaveChartResult {
            chart: None,
            plan_issues: sql_issues(reasons),
            chart_issues: Vec::new(),
        });
    }

    let conn = state
        .db
        .lock()
        .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;
    let sources = resolve_sql_sources(&conn, &state, &source_version_ids)?;
    let kind = match chart_spec::validate_dynamic(&spec) {
        Ok(kind) => kind,
        Err(chart_issues) => {
            return Ok(SaveChartResult {
                chart: None,
                plan_issues: Vec::new(),
                chart_issues,
            })
        }
    };
    let projection = sql_project::project(&sql, &sources, params.as_deref().unwrap_or(&[]));
    // 与保存路径一致：投影不出来时存一个占位计划（`query_plans` 的形状要统一，版本外键与级联删除都靠它）
    let plan = projection.plan.unwrap_or_else(|| QueryPlan {
        version_id: sources[0].version_id.clone(),
        ..Default::default()
    });

    let stored = SqliteAnalysisChartRepo(&conn).update_sql(
        &chart_id,
        &plan,
        &spec,
        kind,
        &sql,
        &source_version_ids,
    )?;
    Ok(SaveChartResult {
        chart: Some(stored.into()),
        plan_issues: Vec::new(),
        chart_issues: Vec::new(),
    })
}

/// 解析版本 → （Parquet 绝对路径 + 可见字段），并给出校验用的 schema。
type Resolved = (QuerySource, Vec<PlanFieldRef>);

pub(crate) fn resolve_source(
    conn: &rusqlite::Connection,
    state: &AppState,
    version_id: &str,
) -> Result<Resolved, AppError> {
    let version = SqliteDatasetVersionRepo(conn)
        .get(version_id)?
        .ok_or_else(|| AppError::NotFound(format!("version {version_id}")))?;
    if version.status != VersionStatus::Ready {
        return Err(AppError::InvalidInput("该版本尚未就绪，无法分析".into()));
    }
    let file_path = version
        .file_path
        .as_deref()
        .ok_or_else(|| AppError::InvalidInput("version has no file yet".into()))?;

    // 与预览一致：兼容新的工作区布局与旧的项目目录布局。
    let candidates = [
        state.datasets_dir.join(file_path),
        state.projects_dir.join(file_path),
        state
            .projects_dir
            .join("data")
            .join("versions")
            .join(&version.id)
            .join(format!("data_{}.parquet", version.id)),
    ];
    let parquet_path = candidates.into_iter().find(|p| p.exists()).ok_or_else(|| {
        AppError::NotFound(format!(
            "parquet file not found for version {} (tried 3 locations)",
            version.id
        ))
    })?;

    let visible = SqliteDatasetFieldRepo(conn).list_for_version(version_id)?;
    let visible: Vec<_> = visible.into_iter().filter(|f| f.visible).collect();
    let schema: Vec<PlanFieldRef> = visible
        .iter()
        .map(|f| PlanFieldRef {
            name: f.name.clone(),
            dtype: f.dtype.clone(),
        })
        .collect();
    let source = QuerySource {
        parquet_path,
        visible: visible
            .iter()
            .map(|f| (f.ordinal, f.name.clone(), f.dtype.clone()))
            .collect(),
    };
    Ok((source, schema))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::query_plan::{Aggregation, Measure};
    use crate::repo::analysis_chart::QueryDefinitionKind;

    fn bar_plan() -> QueryPlan {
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

    #[test]
    fn save_result_serializes_the_no_save_branch() {
        let result = SaveChartResult {
            chart: None,
            plan_issues: Vec::new(),
            chart_issues: vec![ChartIssue {
                target: "kind".into(),
                message: "该图表类型尚未支持（当前支持：二维表、柱状图）".into(),
            }],
        };
        let json = serde_json::to_value(&result).unwrap();
        assert!(json["chart"].is_null());
        assert_eq!(json["chart_issues"][0]["target"], "kind");
        assert!(json["plan_issues"].as_array().unwrap().is_empty());
    }

    #[test]
    fn only_read_sql_guard_failures_become_issues_not_errors() {
        let issues = sql_issues(vec![
            "只允许执行单条查询：检测到 2 条语句（分号后面还有内容）".to_string(),
            "DROP 会删除数据库对象，只读分析不允许".to_string(),
        ]);
        assert_eq!(issues.len(), 2);
        for issue in &issues {
            assert_eq!(issue.target, "sql");
            assert_eq!(
                issue.code,
                crate::domain::query_plan::PlanIssueCode::InvalidSql
            );
        }
        // 序列化给前端时 code 是新值，target 固定 sql。
        let json = serde_json::to_value(AnalysisRun { data: None, issues }).unwrap();
        assert_eq!(json["issues"][0]["code"], "invalid_sql");
        assert_eq!(json["issues"][0]["target"], "sql");
    }

    #[test]
    fn sql_limit_is_normalized_like_the_plan_validator() {
        assert_eq!(
            normalize_sql_limit(None).unwrap(),
            crate::domain::query_plan::DEFAULT_LIMIT
        );
        assert_eq!(normalize_sql_limit(Some(200)).unwrap(), 200);
        assert_eq!(
            normalize_sql_limit(Some(crate::domain::query_plan::MAX_LIMIT)).unwrap(),
            crate::domain::query_plan::MAX_LIMIT
        );
        for bad in [Some(0), Some(crate::domain::query_plan::MAX_LIMIT + 1)] {
            let issue = normalize_sql_limit(bad).unwrap_err();
            assert_eq!(issue.target, "limit");
            assert_eq!(
                issue.code,
                crate::domain::query_plan::PlanIssueCode::LimitOutOfRange
            );
        }
    }

    #[test]
    fn reasons_are_echoed_but_truncated() {
        assert_eq!(brief_reason(&["a".into(), "b".into()]), "a；b");
        let long = brief_reason(&["字".repeat(500)]);
        assert!(
            long.chars().count() <= MAX_SQL_ECHO + 1,
            "{}",
            long.chars().count()
        );
        assert!(long.ends_with('…'));
    }

    #[test]
    fn stored_sql_chart_becomes_the_ipc_shape() {
        let stored = StoredChart {
            id: "c2".into(),
            kind: crate::domain::chart_spec::ChartKind::Table,
            title: "手写 SQL".into(),
            dimension: None,
            measure: None,
            version_policy: crate::domain::chart_spec::VersionPolicy::Pinned,
            created_at: "2026-01-01 00:00:00".into(),
            updated_at: "2026-01-02 00:00:00".into(),
            plan_id: "p2".into(),
            version_id: "v1".into(),
            dataset_id: "ds-1".into(),
            query_kind: QueryDefinitionKind::Sql,
            sql: Some("SELECT 1".into()),
            source_version_ids: vec!["v1".into(), "v2".into()],
            plan: bar_plan(),
        };
        let dto: AnalysisChart = stored.into();
        assert_eq!(dto.query_kind, "sql");
        assert_eq!(dto.sql.as_deref(), Some("SELECT 1"));
        assert_eq!(
            dto.source_version_ids,
            vec!["v1".to_string(), "v2".to_string()]
        );
        let json = serde_json::to_value(&dto).unwrap();
        assert_eq!(json["query_kind"], "sql");
        assert_eq!(json["sql"], "SELECT 1");
        assert_eq!(json["source_version_ids"][1], "v2");
    }

    #[test]
    fn stored_chart_becomes_the_ipc_shape() {
        let stored = StoredChart {
            id: "c1".into(),
            kind: crate::domain::chart_spec::ChartKind::Table,
            title: "明细".into(),
            dimension: None,
            measure: None,
            version_policy: crate::domain::chart_spec::VersionPolicy::Pinned,
            created_at: "2026-01-01 00:00:00".into(),
            updated_at: "2026-01-02 00:00:00".into(),
            plan_id: "p1".into(),
            version_id: "v1".into(),
            dataset_id: "ds-1".into(),
            query_kind: QueryDefinitionKind::Plan,
            sql: None,
            source_version_ids: vec!["v1".into()],
            plan: bar_plan(),
        };
        let dto: AnalysisChart = stored.into();
        assert_eq!(dto.kind, "table");
        assert_eq!(dto.dataset_id, "ds-1");
        // 可视化计划那条路的形状不变：query_kind = plan、没有 SQL 正文。
        assert_eq!(dto.query_kind, "plan");
        assert!(dto.sql.is_none());
        assert_eq!(dto.source_version_ids, vec!["v1".to_string()]);
        assert_eq!(dto.plan.dimensions, vec!["站点".to_string()]);
        let json = serde_json::to_value(&dto).unwrap();
        assert_eq!(json["kind"], "table");
        assert_eq!(json["plan"]["measures"][0]["agg"], "sum");
        assert_eq!(json["plan"]["measures"][0]["alias"], "成交额");
    }

    #[test]
    fn analysis_run_serializes_with_both_branches() {
        let run = AnalysisRun {
            data: None,
            issues: vec![PlanIssue {
                target: "measures[0]".into(),
                code: crate::domain::query_plan::PlanIssueCode::UnknownField,
                message: "字段「ghost」不在该版本中".into(),
            }],
        };
        let json = serde_json::to_value(&run).unwrap();
        assert!(json["data"].is_null());
        assert_eq!(json["issues"][0]["target"], "measures[0]");
        assert_eq!(json["issues"][0]["code"], "unknown_field");
    }

    #[test]
    fn plan_deserializes_from_frontend_shaped_json() {
        let raw = serde_json::json!({
            "version_id": "v1",
            "dimensions": ["站点"],
            "measures": [{ "field": "gmv", "agg": "sum", "alias": "成交额" }],
            "filters": [{
                "field": "站点",
                "op": "in",
                "values": ["APP", "WEB"],
                "case_sensitive": false,
                "logic": "or"
            }],
            "order_by": [{ "field": "成交额", "dir": "desc" }],
            "limit": 200
        });
        let plan: QueryPlan = serde_json::from_value(raw).unwrap();
        assert_eq!(plan.version_id, "v1");
        assert_eq!(plan.dimensions, vec!["站点".to_string()]);
        assert_eq!(
            plan.measures,
            vec![Measure {
                field: "gmv".into(),
                agg: Aggregation::Sum,
                alias: Some("成交额".into()),
            }]
        );
        assert_eq!(plan.filters[0].op, crate::domain::query_plan::FilterOp::In);
        assert_eq!(plan.filters[0].logic, crate::domain::query_plan::Logic::Or);
        assert_eq!(
            plan.order_by[0].dir,
            crate::domain::query_plan::SortDirection::Desc
        );
        assert_eq!(plan.limit, Some(200));
    }

    #[test]
    fn plan_with_explicit_nulls_deserializes() {
        // 真机上报过的错：`invalid args \`plan\` for command \`run_query_plan\`:
        // invalid type: null, expected a sequence` —— 前端把"该操作符不需要取值"
        // 表达成 `values: null`，而 `#[serde(default)]` 只处理字段缺失。
        let plan: QueryPlan = serde_json::from_value(serde_json::json!({
            "version_id": "v1",
            "dimensions": ["站点"],
            "measures": [],
            "filters": [{
                "field": "站点",
                "op": "is_null",
                "value": null,
                "values": null,
                "case_sensitive": false,
                "logic": "and"
            }],
            "order_by": null,
            "limit": null
        }))
        .expect("显式 null 应当按空列表处理");
        assert_eq!(plan.filters.len(), 1);
        assert!(plan.filters[0].values.is_empty());
        assert!(plan.order_by.is_empty());
    }

    #[test]
    fn empty_plan_json_is_accepted_with_defaults() {
        let plan: QueryPlan = serde_json::from_value(serde_json::json!({
            "version_id": "v1"
        }))
        .unwrap();
        assert!(plan.dimensions.is_empty());
        assert!(plan.measures.is_empty());
        assert!(plan.limit.is_none());

        // `version_id` 是必填：缺了应在 IPC 边界就报错，而不是去查一个空版本。
        assert!(serde_json::from_value::<QueryPlan>(serde_json::json!({})).is_err());
    }
}
