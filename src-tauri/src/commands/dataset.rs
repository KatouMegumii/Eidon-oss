use crate::domain::dataset::{AddProjectDatasetLink, CreateDataset, DatasetUsage};
use crate::domain::dataset_version::DatasetVersion;
use crate::error::{AppError, CommandResult};
use crate::services::dataset::{DatasetService, DatasetSummary};
use crate::commands::db_lock;
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Debug, Deserialize)]
pub struct CreateDatasetArgs {
    pub project_id: String,
    pub name: String,
    pub source_kind: String,
}

/// 建复合数据集的入参。
#[derive(Debug, Deserialize)]
pub struct CreateCompositeDatasetArgs {
    /// 新数据集的名字（也是定义名的默认值）。
    pub name: String,
    /// 定义名（缺省与数据集同名）。
    #[serde(default)]
    pub model_name: Option<String>,
    /// 建完引用到哪个项目（缺省 = 只建工作区数据集）。
    #[serde(default)]
    pub project_id: Option<String>,
    /// 加工 SQL（单条只读 SELECT；表名 = 来源顺序的 v1、v2…）。
    pub sql: String,
    /// 来源版本（顺序 = SQL 里表名的顺序）。
    pub source_version_ids: Vec<String>,
    /// SQL 里要用的表名（可空 = 默认 `v1`、`v2`…）。
    #[serde(default)]
    pub source_aliases: Vec<String>,
    /// 输出字段投影（改名/隐藏列；缺省 = 不投影，SQL 原样执行）。
    #[serde(default)]
    pub output: Option<Vec<crate::domain::model::ModelOutputField>>,
}

/// 复合数据集：新建的数据集 + 它的定义。
#[derive(Debug, Serialize)]
pub struct CompositeDataset {
    pub dataset: DatasetSummary,
    pub model: crate::domain::model::Model,
}

#[derive(Debug, Deserialize)]
pub struct CreateWorkspaceDatasetArgs {
    pub name: String,
    pub source_kind: String,
}

#[derive(Debug, Deserialize)]
pub struct AddLinkArgs {
    pub project_id: String,
    pub dataset_id: String,
    #[serde(default)]
    pub alias: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct RemoveLinkArgs {
    pub project_id: String,
    pub dataset_id: String,
}

fn svc<'a>(conn: &'a rusqlite::Connection, state: &'a AppState) -> DatasetService<'a> {
    DatasetService::new(conn, &state.datasets_dir)
}

/// Create a workspace dataset and link it to the given project.
/// Legacy compatible: `project_id` is still required (frontend passes it) but
/// the dataset itself is workspace-owned — only the link is project-scoped.
#[tauri::command]
pub fn create_dataset(
    args: CreateDatasetArgs,
    state: State<'_, AppState>,
) -> CommandResult<DatasetSummary> {
    // 插件来源没装 → 拒（读已有数据集不受影响，见 `services::datasource`）。
    let source_kind = state.sources.creatable(&args.source_kind)?;
    let conn = db_lock(&state)?;
    let svc = svc(&conn, &state);

    let ds = svc.create_dataset(CreateDataset {
        name: args.name,
        source_kind,
    })?;
    svc.add_link(AddProjectDatasetLink {
        project_id: args.project_id.clone(),
        dataset_id: ds.id.clone(),
        alias: None,
        description: None,
    })?;

    // Return as summary (no version yet).
    //
    // 读不回来**不算失败**：数据集已经建好、链接也建好了，此时报内部错误只会让调用方
    // 重试，于是多建一份（用户 2026-11-20 连试三次就留下三份空数据集）。读路径落后是
    // 另一件要修的事，这里退回裸摘要，界面照常往下走。
    let summary = match svc
        .list_summaries(&args.project_id)?
        .into_iter()
        .find(|s| s.id == ds.id)
    {
        Some(summary) => summary,
        None => {
            tracing::warn!(dataset = %ds.id, "dataset not visible right after create");
            bare_summary(&ds)
        }
    };
    Ok(summary)
}

/// 复合数据集：建一个 `derived` 数据集 + 它的定义（模型）。
///
/// 为什么要一个命令而不是"前端调两次"（先建数据集、再存定义）：中途失败会留下一份
/// **既没有定义也没有版本的空数据集**——用户第二天看到它，既不知道从哪来，也不知道
/// 怎么用。所以这里是一个动作：校验 → 建数据集 → 存定义，存定义失败就把数据集撤掉。
#[tauri::command(rename_all = "snake_case")]
pub fn create_composite_dataset(
    args: CreateCompositeDatasetArgs,
    state: State<'_, AppState>,
) -> CommandResult<CompositeDataset> {
    let conn = db_lock(&state)?;
    let (dataset, model) = crate::services::model::create_composite(
        &conn,
        &state.datasets_dir,
        &crate::services::model::CompositeRequest {
            name: args.name,
            model_name: args.model_name,
            sql: args.sql,
            source_version_ids: args.source_version_ids,
            source_aliases: args.source_aliases,
            output: args.output,
        },
    )?;

    // 有项目就一并引用：从项目里发起复合时，用户期望它出现在这个项目里。
    let project_id = args
        .project_id
        .as_deref()
        .map(str::trim)
        .filter(|p| !p.is_empty());
    let svc = svc(&conn, &state);
    if let Some(project_id) = project_id {
        svc.add_link(AddProjectDatasetLink {
            project_id: project_id.to_string(),
            dataset_id: dataset.id.clone(),
            alias: None,
            description: None,
        })?;
    }

    // 返回口径与"新建数据集"一致：项目内就去项目列表里取那条 summary；
    // 读不回来就退回裸摘要（建是成了的，不报内部错误让调用方重试 —— 见 `create_dataset`）。
    let summary = match project_id {
        None => bare_summary(&dataset),
        Some(project_id) => {
            match svc
                .list_summaries(project_id)?
                .into_iter()
                .find(|s| s.id == dataset.id)
            {
                Some(summary) => summary,
                None => {
                    tracing::warn!(dataset = %dataset.id, "composite dataset not visible right after create");
                    bare_summary(&dataset)
                }
            }
        }
    };

    Ok(CompositeDataset {
        dataset: summary,
        model,
    })
}

/// List datasets linked to a project (legacy compatible — same signature).
#[tauri::command(rename_all = "snake_case")]
pub fn list_datasets(
    project_id: String,
    state: State<'_, AppState>,
) -> CommandResult<Vec<DatasetSummary>> {
    let conn = db_lock(&state)?;
    svc(&conn, &state)
        .list_summaries(&project_id)
        .map_err(Into::into)
}

/// Create a workspace dataset WITHOUT linking it to any project — used by the
/// global datasets entry of the unified create-dataset wizard. Project-scoped
/// imports keep using `create_dataset` (workspace create + link).
#[tauri::command(rename_all = "snake_case")]
pub fn create_workspace_dataset(
    args: CreateWorkspaceDatasetArgs,
    state: State<'_, AppState>,
) -> CommandResult<DatasetSummary> {
    // 插件来源没装 → 拒（读已有数据集不受影响，见 `services::datasource`）。
    let source_kind = state.sources.creatable(&args.source_kind)?;
    let conn = db_lock(&state)?;
    let svc = svc(&conn, &state);

    let ds = svc.create_dataset(CreateDataset {
        name: args.name,
        source_kind,
    })?;

    // No link — return a bare summary (zero references, no version).
    Ok(bare_summary(&ds))
}

/// 一份刚建出来、还没有版本也没有项目引用时的 summary 口径（两个新建入口共用）。
fn bare_summary(ds: &crate::domain::dataset::Dataset) -> DatasetSummary {
    DatasetSummary {
        id: ds.id.clone(),
        name: ds.name.clone(),
        source_kind: ds.source_kind.clone(),
        latest_version_id: None,
        latest_version_num: None,
        latest_status: None,
        import_status: None,
        latest_row_count: None,
        field_count: None,
        updated_at: ds.updated_at.clone(),
        reference_count: 0,
        referenced_by_project_names: Vec::new(),
    }
}

/// Add an existing workspace dataset to a project (only creates the link).
#[tauri::command(rename_all = "snake_case")]
pub fn add_project_dataset_link(
    args: AddLinkArgs,
    state: State<'_, AppState>,
) -> CommandResult<()> {
    let conn = db_lock(&state)?;
    svc(&conn, &state)
        .add_link(AddProjectDatasetLink {
            project_id: args.project_id,
            dataset_id: args.dataset_id,
            alias: args.alias,
            description: args.description,
        })
        .map_err(Into::into)
}

/// Remove a project's reference to a dataset. Returns whether a link existed.
#[tauri::command(rename_all = "snake_case")]
pub fn remove_project_dataset_link(
    args: RemoveLinkArgs,
    state: State<'_, AppState>,
) -> CommandResult<bool> {
    let conn = db_lock(&state)?;
    svc(&conn, &state)
        .remove_link(&args.project_id, &args.dataset_id)
        .map_err(Into::into)
}

/// Workspace-wide dataset list (for the future global dataset page).
#[tauri::command(rename_all = "snake_case")]
pub fn list_all_datasets(
    include_archived: Option<bool>,
    state: State<'_, AppState>,
) -> CommandResult<Vec<DatasetSummary>> {
    let conn = db_lock(&state)?;
    svc(&conn, &state)
        .list_all(include_archived.unwrap_or(false))
        .map_err(Into::into)
}

/// Typed usage/dependency summary for a dataset (before any delete decision).
#[tauri::command(rename_all = "snake_case")]
pub async fn dataset_usage(
    dataset_id: String,
    state: State<'_, AppState>,
) -> CommandResult<DatasetUsage> {
    let conn = db_lock(&state)?;
    svc(&conn, &state)
        .dataset_usage(&dataset_id)
        .map_err(Into::into)
}

/// Soft-delete (archive) a dataset. Safe with references present.
#[tauri::command(rename_all = "snake_case")]
pub fn archive_dataset(dataset_id: String, state: State<'_, AppState>) -> CommandResult<()> {
    let conn = db_lock(&state)?;
    svc(&conn, &state)
        .archive_dataset(&dataset_id)
        .map_err(Into::into)
}

/// Rename a workspace dataset.
#[tauri::command(rename_all = "snake_case")]
pub fn rename_dataset(
    dataset_id: String,
    name: String,
    state: State<'_, AppState>,
) -> CommandResult<crate::domain::dataset::Dataset> {
    let conn = db_lock(&state)?;
    svc(&conn, &state)
        .rename_dataset(&dataset_id, &name)
        .map_err(Into::into)
}

/// Permanently delete a dataset — rejected while any project references it.
/// Returns the usage summary it was checked against.
#[tauri::command(rename_all = "snake_case")]
pub fn delete_dataset(
    dataset_id: String,
    state: State<'_, AppState>,
) -> CommandResult<DatasetUsage> {
    let conn = db_lock(&state)?;
    svc(&conn, &state)
        .delete_dataset(&dataset_id)
        .map_err(Into::into)
}

/// Allocate a new version (legacy compatible — `project_id` ignored, kept
/// so the current frontend keeps working).
#[tauri::command(rename_all = "snake_case")]
pub fn create_dataset_version(
    dataset_id: String,
    project_id: String,
    state: State<'_, AppState>,
) -> CommandResult<DatasetVersion> {
    let conn = db_lock(&state)?;
    let _ = project_id; // dataset is workspace-owned; the version is dataset-scoped
    svc(&conn, &state)
        .create_version(&dataset_id)
        .map_err(Into::into)
}

// 这里原来有两条 `*_dataset_version`（"legacy compatible"）：前端 production 代码
// **一次都没调过**（只有测试在 mock），而且 `FinalizeVersionArgs.file_path` 是裸字符串、
// 落库后由 `datasets_dir.join(file_path)` 直接消费 —— 传 `../..` 就能越出数据集目录，
// 违反「不许任意读写文件」（`docs/ENGINEERING.md` §3）。删除这两条命令（服务层
// `DatasetService::finalize_version / fail_version` 内部还在用，保留）。
//
// 真要恢复：必须先把 `file_path` 校验成 `<dataset_id>/<version_id>/` 下的相对路径。

/// Delete a `creating` dataset version — used by the create-dataset wizard
/// when the user cancels before any import started. `ready`/`failed` versions
/// are rejected (guarded in the repo), so real data is never touched.
#[tauri::command(rename_all = "snake_case")]
pub fn delete_creating_version(
    version_id: String,
    state: State<'_, AppState>,
) -> CommandResult<()> {
    let conn = db_lock(&state)?;
    svc(&conn, &state)
        .delete_creating_version(&version_id)
        .map_err(Into::into)
}

/// Delete a dataset that has no versions yet (wizard cancel before import).
/// Rejected once any version exists; the dataset row and its links are removed.
#[tauri::command(rename_all = "snake_case")]
pub fn delete_dataset_without_versions(
    dataset_id: String,
    state: State<'_, AppState>,
) -> CommandResult<()> {
    let conn = db_lock(&state)?;
    svc(&conn, &state)
        .delete_dataset_without_versions(&dataset_id)
        .map_err(Into::into)
}

/// Fetch a single dataset detail (workspace DTO with latest-version summary).
#[tauri::command(rename_all = "snake_case")]
pub async fn get_dataset(
    dataset_id: String,
    state: State<'_, AppState>,
) -> CommandResult<crate::services::dataset::DatasetDetail> {
    let conn = db_lock(&state)?;
    svc(&conn, &state)
        .get_dataset_detail(&dataset_id)
        .map_err(Into::into)
}

/// Read the import-time source snapshot of a dataset (file path/size/time,
/// paste preview, query + connection) for the lineage graph. 插件来源再由插件补上
/// 自己记的那部分（`origin` / `source_truncated`）；插件没装就只有内核那几列。
#[tauri::command(rename_all = "snake_case")]
pub async fn get_dataset_source_detail(
    dataset_id: String,
    state: State<'_, AppState>,
) -> CommandResult<Option<crate::domain::source_detail::DatasetSourceDetail>> {
    use crate::repo::source_detail::{SourceDetailRepository, SqliteSourceDetailRepo};
    let conn = db_lock(&state)?;
    let Some(mut detail) = SqliteSourceDetailRepo(&conn).get_for_dataset(&dataset_id)? else {
        return Ok(None);
    };
    if let Some(snapshot) = state
        .sources
        .read_origin(&detail.source_kind, &conn, &dataset_id)?
    {
        detail.origin = Some(snapshot.detail);
        detail.source_truncated = snapshot.truncated;
    }
    Ok(Some(detail))
}

/// List all versions of a dataset (newest first) — used by the dataset detail
/// page's version switcher. Returns the persisted version rows (the database
/// keeps every finalized version's history, so switching is a pure read).
#[tauri::command(rename_all = "snake_case")]
pub async fn list_dataset_versions(
    dataset_id: String,
    state: State<'_, AppState>,
) -> CommandResult<Vec<DatasetVersion>> {
    let conn = db_lock(&state)?;
    Ok(DatasetService::new(&conn, &state.datasets_dir).list_versions(&dataset_id))
}

/// List a version's schema fields (with ids/ordinals) — used by the field
/// editor on the dataset detail page.
#[tauri::command(rename_all = "snake_case")]
pub async fn list_version_fields(
    version_id: String,
    state: State<'_, AppState>,
) -> CommandResult<Vec<crate::domain::dataset_field::DatasetField>> {
    let conn = db_lock(&state)?;
    Ok(DatasetService::new(&conn, &state.datasets_dir).list_fields(&version_id))
}

/// Rename a dataset field (schema metadata only — the parquet file is untouched).
#[tauri::command(rename_all = "snake_case")]
pub fn rename_dataset_field(
    field_id: String,
    name: String,
    state: State<'_, AppState>,
) -> CommandResult<crate::domain::dataset_field::DatasetField> {
    use crate::repo::dataset_field::{DatasetFieldRepository, SqliteDatasetFieldRepo};
    let conn = db_lock(&state)?;
    if name.trim().is_empty() {
        return Err(AppError::InvalidInput("field name cannot be empty".into()).into());
    }
    SqliteDatasetFieldRepo(&conn)
        .rename(&field_id, name.trim())
        .map_err(Into::into)
}

/// Change a dataset field's dtype (metadata only).
#[tauri::command(rename_all = "snake_case")]
pub fn set_dataset_field_dtype(
    field_id: String,
    dtype: String,
    state: State<'_, AppState>,
) -> CommandResult<crate::domain::dataset_field::DatasetField> {
    use crate::domain::dataset_field::FieldDtype;
    use crate::repo::dataset_field::{DatasetFieldRepository, SqliteDatasetFieldRepo};
    let conn = db_lock(&state)?;
    let dtype = FieldDtype::try_from(dtype.as_str()).map_err(AppError::InvalidInput)?;
    SqliteDatasetFieldRepo(&conn)
        .set_dtype(&field_id, dtype)
        .map_err(Into::into)
}

/// Show/hide a dataset field (metadata only — the parquet column is untouched).
/// Hiding keeps the schema row so the field can be re-shown; downstream
/// consumers (preview/analytics) stop reading it.
#[tauri::command(rename_all = "snake_case")]
pub fn set_dataset_field_visible(
    field_id: String,
    visible: bool,
    state: State<'_, AppState>,
) -> CommandResult<crate::domain::dataset_field::DatasetField> {
    use crate::repo::dataset_field::{DatasetFieldRepository, SqliteDatasetFieldRepo};
    let conn = db_lock(&state)?;
    SqliteDatasetFieldRepo(&conn)
        .set_visible(&field_id, visible)
        .map_err(Into::into)
}

/// 设字段角色（维度 / 度量 / 自动）—— 只改元数据，物理列不动。
///
/// 为什么不是查询约束：`query_plan::validate` 允许任何非 json/unknown 的字段当分组维度，
/// `count / count_distinct` 也接受任何 dtype。角色只决定**它在选择器里排哪一组**，
/// 以及默认聚合怎么给；设错了的代价是排错位置，不是"选不到"。
#[tauri::command(rename_all = "snake_case")]
pub fn set_dataset_field_semantic_role(
    field_id: String,
    role: String,
    state: State<'_, AppState>,
) -> CommandResult<crate::domain::dataset_field::DatasetField> {
    use crate::domain::dataset_field::SemanticRole;
    use crate::repo::dataset_field::{DatasetFieldRepository, SqliteDatasetFieldRepo};
    let role = SemanticRole::parse(&role).ok_or_else(|| {
        AppError::InvalidInput(format!(
            "角色只能是 auto / dimension / measure，收到 {role}"
        ))
    })?;
    let conn = db_lock(&state)?;
    SqliteDatasetFieldRepo(&conn)
        .set_semantic_role(&field_id, role)
        .map_err(Into::into)
}

/// Update a field's display format (style/decimals/thousands) — metadata only.
#[tauri::command(rename_all = "snake_case")]
pub fn set_dataset_field_display_format(
    field_id: String,
    format: String,
    decimals: i32,
    thousands: bool,
    state: State<'_, AppState>,
) -> CommandResult<crate::domain::dataset_field::DatasetField> {
    use crate::domain::dataset_field::DisplayFormat;
    use crate::repo::dataset_field::{DatasetFieldRepository, SqliteDatasetFieldRepo};
    let conn = db_lock(&state)?;
    let format = DisplayFormat::try_from(format.as_str()).map_err(AppError::InvalidInput)?;
    SqliteDatasetFieldRepo(&conn)
        .set_display_format(&field_id, format, decimals, thousands)
        .map_err(Into::into)
}

/// Update a field's custom NULL placeholder (free text, e.g. "—", "空白", "NULL").
/// "dash"/"blank" remain accepted legacy values for older rows.
#[tauri::command(rename_all = "snake_case")]
pub fn set_dataset_field_null_display(
    field_id: String,
    null_display: String,
    state: State<'_, AppState>,
) -> CommandResult<crate::domain::dataset_field::DatasetField> {
    use crate::repo::dataset_field::{DatasetFieldRepository, SqliteDatasetFieldRepo};
    let conn = db_lock(&state)?;
    let v = null_display.trim().chars().take(32).collect::<String>();
    SqliteDatasetFieldRepo(&conn)
        .set_null_display(&field_id, &v)
        .map_err(Into::into)
}

/// Update a field's display alignment + max display length — metadata only.
/// `align` is one of "auto"/"left"/"center"/"right"; `max_len` is clamped
/// to 0..=200 (0 = no limit).
#[tauri::command(rename_all = "snake_case")]
pub fn set_dataset_field_display_layout(
    field_id: String,
    align: String,
    max_len: i32,
    state: State<'_, AppState>,
) -> CommandResult<crate::domain::dataset_field::DatasetField> {
    use crate::repo::dataset_field::{DatasetFieldRepository, SqliteDatasetFieldRepo};
    let conn = db_lock(&state)?;
    let align = match align.as_str() {
        "left" | "center" | "right" => align,
        _ => "auto".to_string(),
    };
    let max_len = max_len.clamp(0, 200);
    SqliteDatasetFieldRepo(&conn)
        .set_display_layout(&field_id, &align, max_len)
        .map_err(Into::into)
}

/// Update a field's text display metadata (prefix/suffix/wrap) — display
/// layer only. `prefix`/`suffix` are trimmed and capped at 32 chars;
/// `wrap` is normalized to 0 (single line) or 1 (multi-line).
#[tauri::command(rename_all = "snake_case")]
pub fn set_dataset_field_text_display(
    field_id: String,
    prefix: String,
    suffix: String,
    wrap: bool,
    state: State<'_, AppState>,
) -> CommandResult<crate::domain::dataset_field::DatasetField> {
    use crate::repo::dataset_field::{DatasetFieldRepository, SqliteDatasetFieldRepo};
    let conn = db_lock(&state)?;
    let prefix: String = prefix.trim().chars().take(32).collect();
    let suffix: String = suffix.trim().chars().take(32).collect();
    SqliteDatasetFieldRepo(&conn)
        .set_text_display(&field_id, &prefix, &suffix, wrap)
        .map_err(Into::into)
}

/// Update ALL of a field's display metadata in one call — the single entry
/// point used by the unified field editor. Values are normalized by
/// `FieldDisplayConfig::normalized` (format/align whitelists, clamps, caps).
/// The shape is shared with the import wizard's per-field overrides, so new
/// display settings only need to be added in one DTO + one apply site.
#[tauri::command(rename_all = "snake_case")]
pub fn set_dataset_field_display_config(
    field_id: String,
    config: crate::domain::dataset_field::FieldDisplayConfig,
    state: State<'_, AppState>,
) -> CommandResult<crate::domain::dataset_field::DatasetField> {
    use crate::repo::dataset_field::{DatasetFieldRepository, SqliteDatasetFieldRepo};
    let conn = db_lock(&state)?;
    let config = config.normalized();
    SqliteDatasetFieldRepo(&conn)
        .set_display_config(&field_id, &config)
        .map_err(Into::into)
}
