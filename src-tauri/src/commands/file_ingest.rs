use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::domain::dataset_field::FieldDtype;
use crate::domain::import_config::ImportConfig;
use crate::domain::import_job::ImportJob;
use crate::error::{AppError, CommandResult};
use crate::repo::dataset_field::{DatasetFieldRepository, SqliteDatasetFieldRepo};
use crate::services::dataset::DatasetService;
use crate::services::file_ingest::{read_parquet_preview, FilterCond, FilterGroup, SchemaField};
use crate::services::import_job::{spawn_file_import, spawn_paste_import, ImportJobTarget};
use crate::services::table_ingest::{self, SheetInfo, TablePreview};
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct StartFileImportArgs {
    pub dataset_id: String,
    pub version_id: String,
    pub file_path: String,
    #[serde(default)]
    pub config: Option<ImportConfig>,
    /// Present only when the file is a temporary export of a plugin source: the
    /// real origin behind it, validated by that plugin. Absent → a plain file import.
    #[serde(default)]
    pub origin: Option<ImportOrigin>,
}

/// 插件来源的来源事实：哪个来源、它自己的那份 JSON（由插件验，内核不解析）。
#[derive(Debug, Deserialize)]
pub struct ImportOrigin {
    pub source_kind: String,
    pub detail: serde_json::Value,
}

#[derive(Debug, Deserialize)]
pub struct StartPasteImportArgs {
    pub dataset_id: String,
    pub version_id: String,
    pub text: String,
    #[serde(default)]
    pub delimiter: Option<String>,
    #[serde(default)]
    pub config: Option<ImportConfig>,
}

#[derive(Debug, Serialize)]
pub struct DataPreview {
    pub fields: Vec<SchemaField>,
    pub rows: Vec<serde_json::Value>,
    /// 匹配当前 filter 的总行数（分页用）。
    pub total_rows: i64,
}
/// Resolve a ready version's Parquet absolute path (new workspace layout +
/// two legacy fallbacks). Returns the stored relative path joined candidates.
fn resolve_version_parquet(
    state: &AppState,
    ver: &crate::domain::dataset_version::DatasetVersion,
) -> Result<std::path::PathBuf, AppError> {
    let file_path = ver
        .file_path
        .as_deref()
        .ok_or_else(|| AppError::InvalidInput("version has no file yet".into()))?;
    let candidates = [
        state.datasets_dir.join(file_path),
        state.projects_dir.join(file_path),
        state
            .projects_dir
            .join("data")
            .join("versions")
            .join(&ver.id)
            .join(format!("data_{}.parquet", ver.id)),
    ];
    candidates
        .into_iter()
        .find(|p| p.exists())
        .ok_or_else(|| AppError::NotFound(format!("parquet file not found for version {}", ver.id)))
}

/// Per-version import directory under the workspace datasets root:
/// `<datasets_dir>/<dataset_id>/<version_id>/`.
fn version_dir(state: &AppState, dataset_id: &str, version_id: &str) -> PathBuf {
    DatasetService::version_dir_at(&state.datasets_dir, dataset_id, version_id)
}

/// Open a system file-picker and return the chosen path (or None if cancelled).
/// The frontend passes this path to `preview_import_file`.
#[tauri::command]
pub async fn pick_import_file(app: tauri::AppHandle) -> CommandResult<Option<String>> {
    use tauri_plugin_dialog::DialogExt;

    let path = app
        .dialog()
        .file()
        .add_filter(
            "Data files",
            &["csv", "tsv", "json", "jsonl", "ndjson", "xlsx"],
        )
        .blocking_pick_file();

    Ok(path.map(|p| p.to_string()))
}

#[derive(Debug, Serialize)]
pub struct ImportFileMetadata {
    pub size_bytes: u64,
    pub modified_secs: Option<i64>,
}

/// Read local file metadata (size, modified time) for the file info card in
/// the import wizard — no parsing, pure filesystem stats.
/// 预览 / 画像这类"跑在阻塞线程里"的操作也必须有上限。
///
/// 原来这两条路直接 `.await`：DuckDB 一旦卡住就**永远不返回**（违反 `docs/ENGINEERING.md` §3
/// 「长任务要有超时/取消」）。30s 与 `services::query_exec::DEFAULT_TIMEOUT` 同一档；
/// 超时**如实报错**（含下一步该改什么），不假装成功。
const PREVIEW_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);

#[tauri::command(rename_all = "snake_case")]
pub fn import_file_metadata(file_path: String) -> CommandResult<Option<ImportFileMetadata>> {
    use std::time::UNIX_EPOCH;

    let Ok(md) = std::fs::metadata(&file_path) else {
        return Ok(None);
    };
    if !md.is_file() {
        return Ok(None);
    }
    let modified_secs = md
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64);
    Ok(Some(ImportFileMetadata {
        size_bytes: md.len(),
        modified_secs,
    }))
}

/// List the sheets of an XLSX workbook with small samples, for the sheet picker.
#[tauri::command(rename_all = "snake_case")]
pub fn xlsx_sheets(file_path: String) -> CommandResult<Vec<SheetInfo>> {
    table_ingest::xlsx_sheets(&PathBuf::from(&file_path)).map_err(Into::into)
}

/// Scan a local file with an optional import config and return the first N rows
/// plus the normalized (post-config) schema. Without a config, defaults apply.
#[tauri::command(rename_all = "snake_case")]
pub fn preview_import_file(
    file_path: String,
    config: Option<ImportConfig>,
) -> CommandResult<TablePreview> {
    let path = PathBuf::from(&file_path);
    let cfg = config.unwrap_or_default();
    table_ingest::preview_table_file(&path, &cfg, 100).map_err(Into::into)
}

/// Preview pasted clipboard text (TSV or CSV) before importing.
#[tauri::command(rename_all = "snake_case")]
pub fn preview_paste_text(
    text: String,
    delimiter: Option<String>,
    config: Option<ImportConfig>,
) -> CommandResult<TablePreview> {
    let delim = parse_delimiter(delimiter.as_deref())?;
    let cfg = config.unwrap_or_default();
    table_ingest::preview_paste_text(&text, delim, &cfg, 100).map_err(Into::into)
}

/// 给一组"还是文本"的行列推字段（dtype + 显示格式），**与导入时同一份推断**。
///
/// 为什么要有这个命令：查询结果与报表导出这类来源的预览行是**文本**，
/// 它们的字段以前是前端自己用一份 JS 推断算的——只推 dtype，显示格式则等到导入时由后端
/// "偷偷"再推一遍。于是第二步看到的和最后存下来的不一致（预览里看不到自动推断的样式）。
/// 现在这些预览改成调这里，与文件/粘贴走 `table_ingest::infer_columns`
/// 的**同一个实现**；前端拿到的字段又会作为 overrides 一起提交，所以"看到的 = 存下的"。
#[tauri::command(rename_all = "snake_case")]
pub fn preview_fields(
    columns: Vec<String>,
    rows: Vec<Vec<String>>,
) -> CommandResult<Vec<crate::services::file_ingest::SchemaField>> {
    Ok(table_ingest::infer_preview_fields(&columns, &rows))
}

fn parse_delimiter(delimiter: Option<&str>) -> Result<u8, AppError> {
    match delimiter.map(|d| d.as_bytes()) {
        None | Some(b",") => Ok(b','),
        Some(b"\t") | Some(b"tab") => Ok(b'\t'),
        Some(other) if other.len() == 1 => Ok(other[0]),
        Some(other) => Err(AppError::InvalidInput(format!(
            "unsupported delimiter: {:?}",
            String::from_utf8_lossy(other)
        ))),
    }
}

/// Start a background file import job and return its initial row.
#[tauri::command]
pub fn start_file_import(
    args: StartFileImportArgs,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> CommandResult<ImportJob> {
    // Validate the plugin origin before anything is written: a malformed origin or a
    // missing plugin rejects the command instead of producing a lineage-less version.
    let origin = args
        .origin
        .map(|o| state.sources.prepare_origin(&o.source_kind, o.detail))
        .transpose()?;

    let src_path = PathBuf::from(&args.file_path);
    let vdir = version_dir(&state, &args.dataset_id, &args.version_id);

    // Persist the config so a refresh can re-import with the same settings.
    let config = args.config.clone();
    if let Some(cfg) = &config {
        save_import_config_inner(&state, &args.dataset_id, cfg);
    }

    spawn_file_import(
        ImportJobTarget {
            db: state.db.clone(),
            app,
            registry: state.job_registry.clone(),
            dataset_id: args.dataset_id,
            version_id: args.version_id,
            version_dir: vdir,
        },
        src_path,
        config,
        origin,
    )
    .map_err(Into::into)
}

/// Start a background import from pasted clipboard text (Excel/TSV/CSV).
#[tauri::command]
pub fn start_paste_import(
    args: StartPasteImportArgs,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> CommandResult<ImportJob> {
    let delim = parse_delimiter(args.delimiter.as_deref())?;
    let vdir = version_dir(&state, &args.dataset_id, &args.version_id);

    let config = args.config.clone();
    if let Some(cfg) = &config {
        save_import_config_inner(&state, &args.dataset_id, cfg);
    }

    let cfg = config.unwrap_or_default();
    spawn_paste_import(
        ImportJobTarget {
            db: state.db.clone(),
            app,
            registry: state.job_registry.clone(),
            dataset_id: args.dataset_id,
            version_id: args.version_id,
            version_dir: vdir,
        },
        args.text,
        delim,
        cfg,
    )
    .map_err(Into::into)
}

/// Persist the import config JSON for a dataset (used by "refresh").
#[tauri::command(rename_all = "snake_case")]
pub fn save_import_config(
    dataset_id: String,
    config: ImportConfig,
    state: State<'_, AppState>,
) -> CommandResult<()> {
    save_import_config_inner(&state, &dataset_id, &config);
    Ok(())
}

fn save_import_config_inner(state: &AppState, dataset_id: &str, config: &ImportConfig) {
    use crate::services::dataset::DatasetService;
    let Ok(conn) = state.db.lock() else {
        return;
    };
    let json = serde_json::to_string(config).unwrap_or_else(|_| "{}".into());
    let _ = DatasetService::new(&conn, &state.datasets_dir).save_import_config(dataset_id, &json);
}

/// Read the persisted import config for a dataset; `None` when not set.
#[tauri::command(rename_all = "snake_case")]
pub async fn get_import_config(
    dataset_id: String,
    state: State<'_, AppState>,
) -> CommandResult<Option<ImportConfig>> {
    use crate::services::dataset::DatasetService;

    let conn = state
        .db
        .lock()
        .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;
    let raw = DatasetService::new(&conn, &state.datasets_dir).get_import_config(&dataset_id)?;
    match raw {
        None => Ok(None),
        Some(json) => serde_json::from_str(&json)
            .map(Some)
            .map_err(|e| AppError::Internal(format!("invalid saved import config: {e}"))),
    }
    .map_err(Into::into)
}

#[derive(Debug, Default, Deserialize)]
pub struct PreviewSort {
    pub column: String,
    #[serde(default)]
    pub dir: Option<String>,
    #[serde(default)]
    pub nulls_first: Option<bool>,
}

/// 组内条件：操作符 + 值，第 2 条起可带组内连接词，可区分大小写。
#[derive(Debug, Default, Deserialize)]
pub struct PreviewFilterCondition {
    #[serde(default)]
    pub op: Option<String>,
    #[serde(default)]
    pub value: Option<String>,
    /// 组内连接词：and（默认）/ or（第 2 条条件起）。
    #[serde(default)]
    pub logic: Option<String>,
    /// 区分大小写（字符串匹配；默认 false = 不区分 / ILIKE）。
    #[serde(default)]
    pub case_sensitive: Option<bool>,
}

/// 一个「筛选器」= 一个字段(组) + 其若干条件（组内 and/or 组合）。
/// 多个筛选器间用组连接词 logic 组合（每组一个括号）。
#[derive(Debug, Default, Deserialize)]
pub struct PreviewFilter {
    pub column: String,
    /// 组间连接词：and（默认）/ or（第 2 个筛选器起）。
    #[serde(default)]
    pub logic: Option<String>,
    #[serde(default)]
    pub conditions: Vec<PreviewFilterCondition>,
}

#[derive(Debug, Default, Deserialize)]
pub struct PreviewQuery {
    pub offset: Option<usize>,
    pub limit: Option<usize>,
    pub sorts: Option<Vec<PreviewSort>>,
    pub filters: Option<Vec<PreviewFilter>>,
    /// true 保留匹配行，false 取反（移除匹配行）。默认 true。
    #[serde(default)]
    pub keep_matching: Option<bool>,
}

/// Return a paginated, optionally sorted/filtered preview (P1) from a ready
/// version's Parquet. `limit` ≤ 5000 (default 500); `sort_column`/`filter_column`
/// must be VISIBLE field names (unknown names are rejected — no SQL injection).
#[tauri::command(rename_all = "snake_case")]
pub async fn preview_version_data(
    version_id: String,
    query: Option<PreviewQuery>,
    state: State<'_, AppState>,
) -> CommandResult<DataPreview> {
    use crate::repo::dataset_version::{DatasetVersionRepository, SqliteDatasetVersionRepo};

    // Everything below the DB lock is cheap metadata; the DuckDB reads run
    // AFTER it is released and off the async runtime (they are the slow part and
    // must not serialise other commands behind a full parquet scan).
    let (abs_path, fields, visible_fields, q) = {
        let conn = state
            .db
            .lock()
            .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;

        let ver = SqliteDatasetVersionRepo(&conn)
            .get(&version_id)?
            .ok_or_else(|| AppError::NotFound(format!("version {version_id}")))?;

        let file_path = ver
            .file_path
            .as_deref()
            .ok_or_else(|| AppError::InvalidInput("version has no file yet".into()))?;

        // Resolve the stored relative path against the datasets root. Support both
        // the new workspace layout and the legacy pre-2A layout (files written
        // before the layout change were never physically moved):
        //   new: <datasets_dir>/<dataset_id>/<version_id>/data_<version_id>.parquet
        //   old: <projects_dir>/data/versions/<version_id>/data_<version_id>.parquet
        let candidates = [
            // 1) New workspace layout (path stored relative to datasets_dir).
            state.datasets_dir.join(file_path),
            // 2) Legacy layout (path stored relative to projects_dir, e.g.
            //    "data/versions/<vid>/data_<vid>.parquet").
            state.projects_dir.join(file_path),
            // 3) Fallback: legacy file written under the old projects dir even if
            //    the stored path is not directly joinable there.
            state
                .projects_dir
                .join("data")
                .join("versions")
                .join(&ver.id)
                .join(format!("data_{}.parquet", ver.id)),
        ];
        let abs_path = candidates.into_iter().find(|p| p.exists()).ok_or_else(|| {
            AppError::NotFound(format!(
                "parquet file not found for version {} (tried {} locations)",
                ver.id, 3
            ))
        })?;

        // Only VISIBLE fields are exposed to the preview / downstream consumers.
        let fields_raw: Vec<_> = SqliteDatasetFieldRepo(&conn)
            .list_for_version(&version_id)?
            .into_iter()
            .filter(|f| f.visible)
            .collect();

        let fields: Vec<SchemaField> = fields_raw
            .iter()
            .map(|f| SchemaField {
                name: f.name.clone(),
                dtype: f.dtype.as_str().to_string(),
                nullable: f.nullable,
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
                semantic_role: f.semantic_role.as_str().to_string(),
            })
            .collect();

        // Map parquet columns (by ordinal) onto the CURRENT visible field names
        // and dtypes, so a renamed/hidden field renders correctly and an edited
        // dtype re-renders the preview per the new type.
        let visible_fields: Vec<(u32, String, FieldDtype)> = fields_raw
            .iter()
            .map(|f| (f.ordinal, f.name.clone(), f.dtype.clone()))
            .collect();

        (abs_path, fields, visible_fields, query.unwrap_or_default())
    };

    let handle = tokio::task::spawn_blocking(move || {
        let limit = q.limit.unwrap_or(500).min(5000);
        let offset = q.offset.unwrap_or(0);
        let keep_matching = q.keep_matching.unwrap_or(true);
        // 多列排序 / 多条件筛选：未知字段在 read_parquet_preview 内被忽略。
        let sort_list = q.sorts.unwrap_or_default();
        let sorts: Vec<(&str, &str, bool)> = sort_list
            .iter()
            .map(|s| {
                (
                    s.column.as_str(),
                    s.dir.as_deref().unwrap_or("asc"),
                    s.nulls_first.unwrap_or(false),
                )
            })
            .collect();
        let filter_list = q.filters.unwrap_or_default();
        let filters: Vec<FilterGroup> = filter_list
            .into_iter()
            .map(|f| FilterGroup {
                column: f.column,
                logic: f.logic,
                conditions: f
                    .conditions
                    .into_iter()
                    .map(|c| FilterCond {
                        op: c.op.unwrap_or_else(|| "contains".to_string()),
                        value: c.value.unwrap_or_default(),
                        logic: c.logic,
                        case_sensitive: c.case_sensitive.unwrap_or(false),
                    })
                    .collect(),
            })
            .collect();

        let rows = read_parquet_preview(
            &abs_path,
            limit,
            &visible_fields,
            offset,
            &sorts,
            &filters,
            keep_matching,
        )?;
        // 匹配 filter 的总行数（分页控件需要）。
        let total_rows = crate::services::file_ingest::count_preview_rows(
            &abs_path,
            &visible_fields,
            &filters,
            keep_matching,
        )?;

        Ok::<_, AppError>(DataPreview {
            fields,
            rows,
            total_rows,
        })
    });
    // 带超时地等它：超时后那个阻塞线程可能还在跑（`spawn_blocking` 没法真的打断 DuckDB），
    // 但**界面不再无限等**，用户看到的是"预览超时"而不是转圈到天荒地老。
    match tokio::time::timeout(PREVIEW_TIMEOUT, handle).await {
        Ok(joined) => joined
            .map_err(|e| AppError::Internal(format!("preview task join failed: {e}")))?
            .map_err(Into::into),
        Err(_) => Err(AppError::Timeout(
            "预览超时（30 秒）：数据量大时先加筛选条件或减少要看的列".into(),
        )
        .into()),
    }
}

/// P1: bounded quality profile for a ready version — row/column counts, null
/// ratios, unique counts, numeric/date ranges and top values, computed in
/// DuckDB (React only ever receives the small aggregate result).
#[tauri::command(rename_all = "snake_case")]
pub async fn profile_version(
    version_id: String,
    state: State<'_, AppState>,
) -> CommandResult<crate::services::file_ingest::VersionProfile> {
    use crate::repo::dataset_field::{DatasetFieldRepository, SqliteDatasetFieldRepo};
    use crate::repo::dataset_version::{DatasetVersionRepository, SqliteDatasetVersionRepo};

    // Metadata under the DB lock, then release it immediately: the DuckDB
    // profile below is the slow part and must not hold the SQLite mutex (it
    // would otherwise serialise every other DB command behind a full scan).
    let (abs_path, visible) = {
        let conn = state
            .db
            .lock()
            .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;
        let ver = SqliteDatasetVersionRepo(&conn)
            .get(&version_id)?
            .ok_or_else(|| AppError::NotFound(format!("version {version_id}")))?;
        let abs_path = resolve_version_parquet(&state, &ver)?;
        let visible: Vec<_> = SqliteDatasetFieldRepo(&conn)
            .list_for_version(&version_id)?
            .into_iter()
            .filter(|f| f.visible)
            .map(|f| (f.ordinal, f.name.clone(), f.dtype.clone()))
            .collect();
        (abs_path, visible)
    };

    // DuckDB work is blocking → run it off the async runtime. The profile cache
    // is shared process-wide so a single-field edit only recomputes that column.
    let vid = version_id.clone();
    let cache = state.profile_cache.clone();
    let handle = tokio::task::spawn_blocking(move || {
        crate::services::file_ingest::profile_parquet_cached(&abs_path, &vid, &visible, &cache)
    });
    match tokio::time::timeout(PREVIEW_TIMEOUT, handle).await {
        Ok(joined) => joined
            .map_err(|e| AppError::Internal(format!("profile task join failed: {e}")))?
            .map_err(Into::into),
        Err(_) => Err(AppError::Timeout(
            "画像超时（30 秒）：列太多或数据量太大时，先看单列".into(),
        )
        .into()),
    }
}

/// Validate that a field (by version + ordinal) can be cast to a target dtype.
/// Returns `{ invalid_rows }` — 0 means the cast is safe.
#[tauri::command(rename_all = "snake_case")]
pub async fn validate_field_dtype(
    version_id: String,
    ordinal: u32,
    dtype: String,
    state: State<'_, AppState>,
) -> CommandResult<serde_json::Value> {
    use crate::domain::dataset_field::FieldDtype;
    use crate::repo::dataset_version::{DatasetVersionRepository, SqliteDatasetVersionRepo};
    use crate::services::file_ingest::{count_invalid_casts, duckdb_cast_target};

    let conn = state
        .db
        .lock()
        .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;
    let ver = SqliteDatasetVersionRepo(&conn)
        .get(&version_id)?
        .ok_or_else(|| AppError::NotFound(format!("version {version_id}")))?;
    let file_path = ver
        .file_path
        .as_deref()
        .ok_or_else(|| AppError::InvalidInput("version has no file yet".into()))?;

    let candidates = [
        state.datasets_dir.join(file_path),
        state.projects_dir.join(file_path),
        state
            .projects_dir
            .join("data")
            .join("versions")
            .join(&ver.id)
            .join(format!("data_{}.parquet", ver.id)),
    ];
    let abs_path = candidates.into_iter().find(|p| p.exists()).ok_or_else(|| {
        AppError::NotFound(format!("parquet file not found for version {}", ver.id))
    })?;

    let fdt = FieldDtype::try_from(dtype.as_str()).map_err(AppError::InvalidInput)?;
    let target = duckdb_cast_target(&fdt, 18).unwrap_or_else(|| "VARCHAR".to_string());
    let invalid_rows = count_invalid_casts(&abs_path, ordinal, &target)?;

    Ok(serde_json::json!({ "invalid_rows": invalid_rows }))
}
