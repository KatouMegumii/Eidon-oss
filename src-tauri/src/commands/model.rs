//! 模型（加工）的命令层（§4A G1）。
//!
//! 边界与其它命令一致：**只做 DTO → 领域对象的搬运 + 校验**，业务逻辑在
//! `services::model`，持久化在 `repo::model`。
//!
//! `run_model` 是这里唯一"重"的命令：它复用**导入任务那套后台任务机制**
//! （`services::import_job::spawn_import_work`）——任务行、进度事件、取消、原子提交、
//! 成功才分配版本号，全都已经在那里，加工没有理由再写一套。
//!
//! 定义里的 SQL 正文**绝不进日志**：日志只记 id、种类、来源数量。

use serde::Serialize;
use tauri::State;

use crate::commands::local_sql::{resolve_source, resolve_sql_sources_with_aliases};
use crate::domain::import_job::ImportJob;
use crate::domain::model::{Model, ModelDefinition, ModelKind, ModelRunStatus, SaveModel};
use crate::error::{AppError, CommandResult};
use crate::repo::model::{ModelRepository, SqliteModelRepo};
use crate::services::import_job::{
    spawn_import_work, CancelToken, ImportOutcome, JobBody, SettleFn,
};
use crate::services::query_exec;
use crate::services::query_plan::validate;
use crate::services::{model, sql_analysis};
use crate::commands::db_lock;
use crate::state::AppState;

/// 某个数据集下的模型列表（最近改动的在前）。
#[tauri::command(rename_all = "snake_case")]
pub async fn list_models(
    dataset_id: String,
    state: State<'_, AppState>,
) -> CommandResult<Vec<Model>> {
    let conn = db_lock(&state)?;
    Ok(SqliteModelRepo(&conn).list_for_dataset(&dataset_id)?)
}

/// 保存（`id` 为空 = 新建，否则更新那一条）。
///
/// 校验**先于**落库：存下来的定义永远合法，读回来时才不必猜哪些能跑。
#[tauri::command(rename_all = "snake_case")]
pub async fn save_model(input: SaveModel, state: State<'_, AppState>) -> CommandResult<Model> {
    let input = model::validate(&input)?;
    tracing::info!(
        kind = input.definition.kind.as_str(),
        sources = input.source_version_ids.len(),
        create = input.id.is_none(),
        "save model"
    );

    let conn = db_lock(&state)?;
    Ok(SqliteModelRepo(&conn).save(&input)?)
}

/// 删除一条模型。**不删它产出的版本**——产物已经是数据集的正式版本，
/// 可能被分析、被下游模型引用；删模型不该悄悄毁掉它们（保留策略是 G5 的事）。
#[tauri::command(rename_all = "snake_case")]
pub async fn delete_model(model_id: String, state: State<'_, AppState>) -> CommandResult<bool> {
    let conn = db_lock(&state)?;
    Ok(SqliteModelRepo(&conn).delete(&model_id)?)
}

/// 内层 SQL 的输出列**来源**（界面「来源」列用）。
///
/// 纯文本扫描，**不执行 SQL、不碰数据库**，所以没有校验与超时问题：判得出来就给
/// `别名.列`，判不出来这一列就不出现在结果里（界面显示「—」，而不是猜一个）。
#[tauri::command(rename_all = "snake_case")]
pub async fn model_output_origins(
    sql: String,
    source_aliases: Option<Vec<String>>,
) -> CommandResult<Vec<crate::services::model_output::OutputOrigin>> {
    Ok(crate::services::model_output::scan_origins(
        &sql,
        &source_aliases.unwrap_or_default(),
    ))
}

/// 一次加工运行的入参（`version_id` 由后端分配并返回，前端不参与）。
#[derive(Debug, Serialize)]
pub struct ModelRun {
    /// 后台任务行（进度/取消/终态都挂在它上面）。
    pub job: ImportJob,
    /// 这次运行要物化成的版本 id（`creating` 状态，成功后才编号变 ready）。
    pub version_id: String,
}

/// 运行一个模型：编译定义 → 物化新版本（后台任务，可取消、有进度）。
///
/// 生命周期与导入**逐条对齐**：
/// 1. 先建 `creating` 版本（失败/取消不会占用版本号——编号只在 finalize 时分配）；
/// 2. 后台任务里执行编译好的 SELECT 并写成 parquet（临时文件 + 原子改名）；
/// 3. 成功后写字段、finalize（分配版本号 + 提升 latest）、记下产物版本；
/// 4. 失败则把版本标成 `failed` 并把原因写回模型——不留"孤儿 creating 版本"。
/// 复合数据集第二步要用的「这些列能继承到什么显示格式」。
///
/// 为什么不把解析放在前端：继承要看**来源版本已经落库的 dataset_fields**（哪一列的千分位、
/// 单位、日期格式…），那是数据库里的事实。这里复用物化时同一份 `resolve_display_configs`，
/// 于是"第二步看到的"与"落库的"又是同一份口径；用户自己配过的那部分由前端覆盖在上层。
#[tauri::command(rename_all = "snake_case")]
pub fn resolve_output_displays(
    sql: String,
    source_version_ids: Vec<String>,
    source_aliases: Vec<String>,
    state: State<'_, AppState>,
) -> CommandResult<std::collections::HashMap<String, crate::domain::model::FieldDisplayConfig>> {
    let conn = db_lock(&state)?;
    let aliases = crate::domain::model::effective_aliases(&source_aliases, source_version_ids.len());
    crate::services::model::resolve_display_configs(
        &conn,
        &sql,
        &aliases,
        &source_version_ids,
        None,
    )
    .map_err(Into::into)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn run_model(
    model_id: String,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> CommandResult<ModelRun> {
    // 元数据在 DB 锁内解决，随后立刻释放（DuckDB 才是慢的那部分）。
    let (model, sql, sources, limit_guard, display) = {
        let conn = db_lock(&state)?;
        let model = SqliteModelRepo(&conn)
            .get(&model_id)?
            .ok_or_else(|| AppError::NotFound(format!("模型不存在：{model_id}")))?;
        // SQL 里的表名 = 定义里存的别名（旧定义没存别名 → 默认 v1、v2…）。
        let sources = resolve_sql_sources_with_aliases(
            &conn,
            &state,
            &model.source_version_ids,
            &model.effective_aliases(),
        )?;
        let (sql, limit_guard) = compile(&conn, &state, &model.definition)?;
        // 产物每一列的显示格式：用户配过的 > 继承来源列 > dtype 默认（见该函数的说明）。
        // 在 DB 锁内解析（要读来源版本的 dataset_fields），解析结果随任务带走。
        let display = crate::services::model::resolve_display_configs(
            &conn,
            model.definition.sql.as_deref().unwrap_or(""),
            &model.effective_aliases(),
            &model.source_version_ids,
            model.definition.output.as_deref(),
        )?;
        (model, sql, sources, limit_guard, display)
    };

    tracing::info!(
        model = %model.id,
        kind = model.definition.kind.as_str(),
        sources = sources.len(),
        "run model"
    );

    // 产物版本：先按 creating 落库（与导入同一条纪律）。
    let version = {
        let conn = db_lock(&state)?;
        crate::services::dataset::DatasetService::new(&conn, &state.datasets_dir)
            .create_version(&model.dataset_id)?
    };
    let version_id = version.id.clone();

    // 「正在跑」在起任务**之前**就写上：任务可能几毫秒就结束，后写会把终态覆盖成 running。
    {
        let conn = db_lock(&state)?;
        SqliteModelRepo(&conn).record_run(&model.id, ModelRunStatus::Running, None, None)?;
    }

    let version_dir = state.datasets_dir.join(&model.dataset_id).join(&version_id);
    let out_path = version_dir.join(format!("data_{version_id}.parquet"));

    let model_id_work = model.id.clone();
    let version_id_work = version_id.clone();
    let display_work = display;
    let db_work = state.db.clone();
    let out_work = out_path.clone();

    let datasets_dir_work = state.datasets_dir.clone();
    // 收尾回写：**成功要记产物版本**（否则模型会永远停在"运行中"），失败要记原因。
    let model_id_settle = model.id.clone();
    let version_id_settle = version_id.clone();
    let settle: SettleFn = Box::new(move |conn, outcome| {
        let repo = SqliteModelRepo(conn);
        let result = match outcome {
            Ok(()) => repo.record_run(
                &model_id_settle,
                ModelRunStatus::Succeeded,
                None,
                Some(&version_id_settle),
            ),
            Err(message) => repo.record_run(
                &model_id_settle,
                ModelRunStatus::Failed,
                Some(&message),
                None,
            ),
        };
        if let Err(e) = result {
            tracing::warn!(error = %e, "record model run outcome");
        }
    });
    let work = {
        move |on_progress: &mut dyn FnMut(u8, &str, i64), cancel: CancelToken| {
            on_progress(5, "准备加工", 0);
            if cancel.is_cancelled() {
                mark_failed(
                    &db_work,
                    &datasets_dir_work,
                    &model_id_work,
                    &version_id_work,
                    "运行被取消",
                );
                return Err(query_exec::cancelled_error());
            }

            let result = match model::materialize(
                &sql,
                &sources,
                &out_work,
                model::MATERIALIZE_TIMEOUT,
                cancel.probe(),
            ) {
                Ok(r) => r,
                Err(e) => {
                    mark_failed(
                        &db_work,
                        &datasets_dir_work,
                        &model_id_work,
                        &version_id_work,
                        &e.to_string(),
                    );
                    return Err(e);
                }
            };

            // 行数上限：加工产物**绝不静默截断**（见 services::model::materialize 的说明）。
            if let Some(limit) = limit_guard {
                if result.row_count > i64::try_from(limit).unwrap_or(i64::MAX) {
                    // 产物文件已经写出来了，但这批数据是不完整的：删掉它，别留一个残缺的产物。
                    let _ = std::fs::remove_file(&out_work);
                    let msg = format!(
                        "结果超过行数上限 {limit} 行：加工产物不能静默截断，请调高上限或改用 SQL 模型"
                    );
                    mark_failed(
                        &db_work,
                        &datasets_dir_work,
                        &model_id_work,
                        &version_id_work,
                        &msg,
                    );
                    return Err(AppError::InvalidInput(msg));
                }
            }

            on_progress(80, "写入字段", result.row_count);
            Ok(ImportOutcome {
                row_count: result.row_count,
                fields: model::fields_for_output(&version_id_work, &result.columns, &display_work),
                warnings: Vec::new(),
            })
        }
    };

    let job = spawn_import_work(
        state.db.clone(),
        app,
        state.job_registry.clone(),
        model.dataset_id.clone(),
        version_id.clone(),
        "model".to_string(),
        JobBody::new(work).settling(settle),
    )
    .inspect_err(|e| {
        // 任务都没起来（例如 job 行写不进去）：把刚建的 creating 版本与"正在跑"一起收干净。
        mark_failed(
            &state.db,
            &state.datasets_dir,
            &model.id,
            &version_id,
            &e.to_string(),
        );
    })?;

    Ok(ModelRun { job, version_id })
}

/// 记录一次失败：**版本标 failed + 模型记原因**，两件事一起做，不留孤儿版本。
fn mark_failed(
    db: &std::sync::Arc<std::sync::Mutex<rusqlite::Connection>>,
    datasets_dir: &std::path::Path,
    model_id: &str,
    version_id: &str,
    message: &str,
) {
    let Ok(conn) = db.lock() else {
        tracing::error!("cannot record model failure: db lock poisoned");
        return;
    };
    if let Err(e) = crate::services::dataset::DatasetService::new(&conn, datasets_dir).fail_version(
        crate::domain::dataset_version::FailVersion {
            id: version_id.to_string(),
            error_message: message.to_string(),
        },
    ) {
        tracing::warn!(error = %e, "mark model version failed");
    }
    if let Err(e) =
        SqliteModelRepo(&conn).record_run(model_id, ModelRunStatus::Failed, Some(message), None)
    {
        tracing::warn!(error = %e, "record model failure");
    }
}

/// 编译定义 → 会被执行的 SQL（+ 需要校验的行数上限）。
///
/// 可视化配置走 P5 那条同一份编译路径（`query_exec::compile_sql`，表名用来源别名 `v1`）；
/// 手写 SQL 只做只读校验后原样使用。
fn compile(
    conn: &rusqlite::Connection,
    state: &AppState,
    definition: &ModelDefinition,
) -> Result<(String, Option<usize>), AppError> {
    match definition.kind {
        ModelKind::Sql => Ok((model::compile_sql_model(definition)?, None)),
        ModelKind::Query => {
            let plan = definition
                .plan
                .as_ref()
                .ok_or_else(|| AppError::InvalidInput("可视化模型缺少配置".into()))?;
            let (source, schema) = resolve_source(conn, state, &plan.version_id)?;
            let validated = validate(plan, &schema).map_err(|issues| {
                AppError::InvalidInput(
                    issues
                        .iter()
                        .map(|i| i.message.clone())
                        .collect::<Vec<_>>()
                        .join("；"),
                )
            })?;
            let limit = validated.limit;
            // 多取一行：物化后要能分辨"正好 limit 行"和"被截断了"。
            let sql = query_exec::compile_sql_with_limit(
                &validated,
                &source,
                &sql_analysis::source_alias(0),
                limit.saturating_add(1),
            )?;
            Ok((sql, Some(limit)))
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::domain::model::ModelDefinition;
    use crate::domain::query_plan::QueryPlan;
    use crate::services::model::validate;

    /// 命令层只做搬运，所以这里测的是"它调用的那一层"契约不会被改坏：
    /// 命令签名上的 DTO 与校验入口能对上，前端按 JSON 送进来的东西读得出来。
    #[test]
    fn save_model_input_round_trips_through_json_as_the_frontend_sends_it() {
        let json = r#"{"dataset_id":"d1","name":"订单清洗",
            "definition":{"kind":"sql","sql":"SELECT 1"},"source_version_ids":["v1"]}"#;
        let input: crate::domain::model::SaveModel = serde_json::from_str(json).unwrap();
        assert_eq!(input.id, None, "id 缺省 = 新建");
        let ok = validate(&input).unwrap();
        assert_eq!(ok.name, "订单清洗");
    }

    #[test]
    fn query_models_accept_a_plan_payload() {
        let plan = QueryPlan {
                       calc: Vec::new(),
            version_id: "v1".into(),
            dimensions: vec!["站点".into()],
            measures: vec![],
            filters: vec![],
            order_by: vec![],
            limit: Some(100),
            rank: None,
        };
        let input = crate::domain::model::SaveModel {
            id: Some("m1".into()),
            dataset_id: "d1".into(),
            name: "站点汇总".into(),
            definition: ModelDefinition::query(plan),
            source_version_ids: vec!["v1".into()],
            source_aliases: Vec::new(),
        };
        assert!(validate(&input).is_ok());
    }
}
