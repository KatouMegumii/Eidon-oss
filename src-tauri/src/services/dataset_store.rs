//! 数据集元数据落盘（P3a）：`dataset.json` / `version.json` 是 DB 的可重建镜像。
//!
//! ```text
//! <workspace>/datasets/<dataset_id>/
//! ├── dataset.json              # datasets 行 + 项目引用 + 来源详情 + 版本清单
//! ├── <version_id>/
//! │   ├── version.json          # dataset_versions 行 + dataset_fields 各行
//! │   └── data_<version>.parquet
//! ```
//!
//! ## 为什么用"行快照"而不是手写结构体
//!
//! `dataset_fields` 有 24 列显示设置，`datasets` / `versions` / `source_details` 也各有十几列，
//! 而且这些列还在长。逐个字段抄一份 DTO，等于每加一列就要在两个地方同步，漏一处就静默丢设置。
//! 这里直接按 `SELECT *` 的**列名 → 值**快照，重建时按列名生成 INSERT —— 列变了也不会漏。
//!
//! ## 为什么不是"文件是唯一真相"
//!
//! P3a 先把文件变成**可重建的镜像**：DB 仍是读路径的索引（数据集列表 / 版本 / 字段的
//! SQL join 全在工作区库里），每次写命令结束由 `DbGuard` 把脏数据集刷回文件；
//! DB 丢了（或换成空库）时 `rebuild_all` 能按文件把五张表恢复出来。
//! 读路径以库为准、文件兜底是 2026-11-20 的修正（P3b 曾把读路径翻到文件，但
//! `DbGuard` 要到命令结束才刷盘，导致"同一条命令里刚建完就查不到"——见 `services::dataset`）。
//!
//! 表范围：`datasets` / `dataset_versions` / `dataset_fields` /
//! `dataset_source_details` / `project_dataset_links`。`import_jobs` 是运行态，留在库里。

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{params_from_iter, Connection};

use crate::error::AppError;

const SCHEMA_VERSION: u32 = 1;
pub const DATASET_FILE: &str = "dataset.json";
pub const VERSION_FILE: &str = "version.json";

/// 会触发"数据集文件需要刷盘"的表。
pub const WATCHED_TABLES: &[&str] = &[
    "datasets",
    "dataset_versions",
    "dataset_fields",
    "dataset_source_details",
    "project_dataset_links",
];

/// 一行快照（列名 → 值）。pub 是因为读侧（`services::dataset`）要按列名取。
pub type Row = BTreeMap<String, serde_json::Value>;

/// 取一列的文本值（读侧不用自己 match `Value`）。
pub fn row_text(row: &Row, key: &str) -> Option<String> {
    row.get(key).and_then(|v| v.as_str()).map(str::to_string)
}

/// 空行（构造只带一两列的合成行时用）。
pub fn empty_row() -> Row {
    Row::new()
}

#[derive(serde::Serialize, serde::Deserialize)]
struct DatasetFile {
    schema_version: u32,
    exported_at: String,
    /// `datasets` 表的一行（列名 → 值）。
    dataset: Row,
    /// `project_dataset_links` 里属于这个数据集的行。
    links: Vec<Row>,
    /// `dataset_source_details` 里属于这个数据集的那一行（没有则 null）。
    source_detail: Option<Row>,
    /// `dataset_versions` 的行（不含字段；字段在每个版本的 version.json 里）。
    versions: Vec<Row>,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct VersionFile {
    schema_version: u32,
    exported_at: String,
    /// `dataset_versions` 的一行。
    version: Row,
    /// `dataset_fields` 的行（按 ordinal 排好）。
    fields: Vec<Row>,
}

fn value_ref_to_json(value: ValueRef<'_>) -> Result<serde_json::Value, AppError> {
    Ok(match value {
        ValueRef::Null => serde_json::Value::Null,
        ValueRef::Integer(i) => serde_json::Value::from(i),
        ValueRef::Real(f) => serde_json::Value::from(f),
        ValueRef::Text(bytes) => {
            serde_json::Value::from(String::from_utf8_lossy(bytes).to_string())
        }
        ValueRef::Blob(_) => {
            return Err(AppError::Internal(
                "数据集元数据里出现了 BLOB 列，暂不支持落盘".into(),
            ))
        }
    })
}

/// 跑一条带一个 `?1` 文本参数的查询，把结果按列名快照成 JSON 行。
fn snapshot(conn: &Connection, sql: &str, id: &str) -> Result<Vec<Row>, AppError> {
    let mut stmt = conn.prepare(sql)?;
    let columns: Vec<String> = stmt
        .column_names()
        .iter()
        .map(|name| name.to_string())
        .collect();
    let mut rows = stmt.query([id])?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        let mut map = Row::new();
        for (index, column) in columns.iter().enumerate() {
            map.insert(column.clone(), value_ref_to_json(row.get_ref(index)?)?);
        }
        out.push(map);
    }
    Ok(out)
}

fn snapshot_one(conn: &Connection, sql: &str, id: &str) -> Result<Option<Row>, AppError> {
    Ok(snapshot(conn, sql, id)?.into_iter().next())
}

fn now_sql(conn: &Connection) -> Result<String, AppError> {
    Ok(conn.query_row("SELECT datetime('now')", [], |r| r.get(0))?)
}

fn dataset_dir(datasets_dir: &Path, dataset_id: &str) -> PathBuf {
    datasets_dir.join(dataset_id)
}

fn version_dir(datasets_dir: &Path, dataset_id: &str, version_id: &str) -> PathBuf {
    datasets_dir.join(dataset_id).join(version_id)
}

fn write_json(path: &Path, value: &impl serde::Serialize) -> Result<(), AppError> {
    let json = serde_json::to_string_pretty(value)
        .map_err(|e| AppError::Internal(format!("数据集元数据序列化失败：{e}")))?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    crate::services::workspace::write_atomic(path, &json)
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, AppError> {
    let raw = fs::read_to_string(path)?;
    serde_json::from_str(&raw).map_err(|e| {
        AppError::Internal(format!(
            "数据集元数据无法解析（{}）：{e}。它可能被手工改坏了。",
            path.display()
        ))
    })
}

/// 把一个数据集的当前状态写进 `<datasets>/<id>/dataset.json` 与各版本的 `version.json`。
/// 数据集已删（行不在）时什么都不做 —— 文件由删除路径负责清掉。
pub fn sync_dataset(
    conn: &Connection,
    datasets_dir: &Path,
    dataset_id: &str,
) -> Result<(), AppError> {
    let Some(dataset) = snapshot_one(conn, "SELECT * FROM datasets WHERE id = ?1;", dataset_id)?
    else {
        return Ok(());
    };
    let exported_at = now_sql(conn)?;
    let links = snapshot(
        conn,
        "SELECT * FROM project_dataset_links WHERE dataset_id = ?1 ORDER BY added_at;",
        dataset_id,
    )?;
    let source_detail = snapshot_one(
        conn,
        "SELECT * FROM dataset_source_details WHERE dataset_id = ?1;",
        dataset_id,
    )?;
    let versions = snapshot(
        conn,
        "SELECT * FROM dataset_versions WHERE dataset_id = ?1 ORDER BY version_num;",
        dataset_id,
    )?;

    let file = DatasetFile {
        schema_version: SCHEMA_VERSION,
        exported_at: exported_at.clone(),
        dataset,
        links,
        source_detail,
        versions: versions.clone(),
    };
    write_json(
        &dataset_dir(datasets_dir, dataset_id).join(DATASET_FILE),
        &file,
    )?;

    for version in &versions {
        let Some(version_id) = version.get("id").and_then(|v| v.as_str()) else {
            continue;
        };
        let fields = snapshot(
            conn,
            "SELECT * FROM dataset_fields WHERE version_id = ?1 ORDER BY ordinal;",
            version_id,
        )?;
        let version_file = VersionFile {
            schema_version: SCHEMA_VERSION,
            exported_at: exported_at.clone(),
            version: version.clone(),
            fields,
        };
        write_json(
            &version_dir(datasets_dir, dataset_id, version_id).join(VERSION_FILE),
            &version_file,
        )?;
    }
    Ok(())
}

/// 把所有数据集刷成文件（启动 / 手动修复用）。
pub fn sync_all(conn: &Connection, datasets_dir: &Path) -> Result<(), AppError> {
    let mut stmt = conn.prepare("SELECT id FROM datasets ORDER BY id;")?;
    let ids = stmt
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);
    for id in ids {
        sync_dataset(conn, datasets_dir, &id)?;
    }
    Ok(())
}

/// 启动时保证文件可用：
/// - DB 里一个数据集都没有、但目录里有 `dataset.json` → 按文件重建索引；
/// - 否则把 DB 当前状态刷到文件（DB 是索引，文件是可重建镜像）。
pub fn ensure_files(conn: &Connection, datasets_dir: &Path) -> Result<(), AppError> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM datasets;", [], |r| r.get(0))?;
    if count == 0 {
        let mut found = false;
        if let Ok(entries) = fs::read_dir(datasets_dir) {
            for entry in entries.flatten() {
                if entry.path().join(DATASET_FILE).exists() {
                    found = true;
                    break;
                }
            }
        }
        if found {
            rebuild_all(conn, datasets_dir)?;
            tracing::info!("dataset index rebuilt from files");
        }
    }
    sync_all(conn, datasets_dir)
}

/// 按 `dataset.json` / `version.json` 把五张表重建出来（用于 DB 丢失 / 换机恢复）。
pub fn rebuild_all(conn: &Connection, datasets_dir: &Path) -> Result<(), AppError> {
    let Ok(entries) = fs::read_dir(datasets_dir) else {
        return Ok(());
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        if path.join(DATASET_FILE).exists() {
            let id = path.file_name().map(|n| n.to_string_lossy().to_string());
            if let Some(id) = id {
                rebuild_one(conn, datasets_dir, &id)?;
            }
        }
    }
    Ok(())
}

/// 只重建一个数据集（项目导入 / 单库修复用）。找不到 `dataset.json` 时返回 `false`。
pub fn rebuild_one(
    conn: &Connection,
    datasets_dir: &Path,
    dataset_id: &str,
) -> Result<bool, AppError> {
    let dataset_file = dataset_dir(datasets_dir, dataset_id).join(DATASET_FILE);
    if !dataset_file.exists() {
        return Ok(false);
    }
    let file: DatasetFile = read_json(&dataset_file)?;
    if file.schema_version > SCHEMA_VERSION {
        return Err(AppError::InvalidInput(format!(
            "数据集文件由更新版本的 Eidon 创建：{}",
            dataset_file.display()
        )));
    }
    let Some(id) = file.dataset.get("id").and_then(|v| v.as_str()) else {
        return Err(AppError::InvalidInput(format!(
            "dataset.json 缺少 id：{}",
            dataset_file.display()
        )));
    };

    // 先清掉这五张表里属于这个数据集的行（显式删，不依赖 FK 级联是否打开）。
    delete_dataset_rows(conn, id)?;
    insert_row(conn, "datasets", &file.dataset)?;
    if let Some(detail) = &file.source_detail {
        insert_row(conn, "dataset_source_details", detail)?;
    }
    for version in &file.versions {
        let Some(version_id) = version.get("id").and_then(|v| v.as_str()) else {
            continue;
        };
        insert_row(conn, "dataset_versions", version)?;
        let version_path = version_dir(datasets_dir, id, version_id).join(VERSION_FILE);
        if version_path.exists() {
            let vf: VersionFile = read_json(&version_path)?;
            for field in &vf.fields {
                insert_row(conn, "dataset_fields", field)?;
            }
        }
    }
    for link in &file.links {
        if let Err(e) = insert_row(conn, "project_dataset_links", link) {
            tracing::warn!(dataset_id = %id, error = %e, "dataset link skipped (project missing?)");
        }
    }
    Ok(true)
}

fn delete_dataset_rows(conn: &Connection, dataset_id: &str) -> Result<(), AppError> {
    conn.execute(
        "DELETE FROM dataset_fields WHERE version_id IN
             (SELECT id FROM dataset_versions WHERE dataset_id = ?1);",
        [dataset_id],
    )?;
    conn.execute(
        "DELETE FROM dataset_versions WHERE dataset_id = ?1;",
        [dataset_id],
    )?;
    conn.execute(
        "DELETE FROM dataset_source_details WHERE dataset_id = ?1;",
        [dataset_id],
    )?;
    conn.execute(
        "DELETE FROM project_dataset_links WHERE dataset_id = ?1;",
        [dataset_id],
    )?;
    conn.execute("DELETE FROM datasets WHERE id = ?1;", [dataset_id])?;
    Ok(())
}

fn json_to_sql(value: &serde_json::Value) -> SqlValue {
    match value {
        serde_json::Value::Null => SqlValue::Null,
        serde_json::Value::Bool(b) => SqlValue::Integer(i64::from(*b)),
        serde_json::Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                SqlValue::Integer(i)
            } else {
                SqlValue::Real(n.as_f64().unwrap_or(0.0))
            }
        }
        serde_json::Value::String(s) => SqlValue::Text(s.clone()),
        other => SqlValue::Text(other.to_string()),
    }
}

/// 按 JSON 里的列名生成 `INSERT OR REPLACE`，避免为五张表各写一份列清单。
fn insert_row(conn: &Connection, table: &str, row: &Row) -> Result<(), AppError> {
    if row.is_empty() {
        return Ok(());
    }
    let columns: Vec<&str> = row.keys().map(|s| s.as_str()).collect();
    let placeholders: Vec<String> = (1..=columns.len()).map(|i| format!("?{i}")).collect();
    let sql = format!(
        "INSERT OR REPLACE INTO {table} ({}) VALUES ({});",
        columns.join(", "),
        placeholders.join(", ")
    );
    let values: Vec<SqlValue> = row.values().map(json_to_sql).collect();
    conn.execute(&sql, params_from_iter(values))?;
    Ok(())
}

// ── 读：文件是恢复来源，库是最新一份 ────────────────────────────────────
//
// 2026-11-20 修正：列表 / 详情 / 版本 / 字段的**正常**读路径回到库里那一份 ——
// `DbGuard` 要到命令结束才刷盘、后台导入落库之后文件也会落后一轮，"文件优先"会让
// 刚建完的数据集当场查不到（用户报的 `dataset vanished after create`）。
// 文件仍然是**可重建来源**：库里一个数据集都没有时（删库 / 换机恢复），
// `DatasetService` 回落到 `read_all` / `read_one`，P3b 那条"删掉 DB 也不丢东西"照样成立。

/// 一个数据集在磁盘上的完整快照。
pub struct Snapshot {
    pub dataset: Row,
    pub links: Vec<Row>,
    pub source_detail: Option<Row>,
    pub versions: Vec<Row>,
    /// 快照所在目录（读字段时用）。
    pub dir: PathBuf,
}

fn row_str(row: &Row, key: &str) -> Option<String> {
    row.get(key).and_then(|v| v.as_str()).map(str::to_string)
}

fn row_i64(row: &Row, key: &str) -> Option<i64> {
    match row.get(key)? {
        serde_json::Value::Number(n) => n.as_i64(),
        serde_json::Value::Bool(b) => Some(i64::from(*b)),
        _ => None,
    }
}

fn row_bool(row: &Row, key: &str) -> bool {
    match row.get(key) {
        Some(serde_json::Value::Bool(b)) => *b,
        Some(serde_json::Value::Number(n)) => n.as_i64().unwrap_or(0) != 0,
        _ => false,
    }
}

fn read_snapshot_from(dir: &Path) -> Result<Option<Snapshot>, AppError> {
    let path = dir.join(DATASET_FILE);
    if !path.exists() {
        return Ok(None);
    }
    let file: DatasetFile = read_json(&path)?;
    if file.schema_version > SCHEMA_VERSION {
        return Err(AppError::InvalidInput(format!(
            "数据集文件由更新版本的 Eidon 创建：{}",
            path.display()
        )));
    }
    Ok(Some(Snapshot {
        dataset: file.dataset,
        links: file.links,
        source_detail: file.source_detail,
        versions: file.versions,
        dir: dir.to_path_buf(),
    }))
}

pub fn read_all(datasets_dir: &Path) -> Vec<Snapshot> {
    let mut out = Vec::new();
    let Ok(entries) = fs::read_dir(datasets_dir) else {
        return out;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        match read_snapshot_from(&path) {
            Ok(Some(snapshot)) => out.push(snapshot),
            Ok(None) => {}
            Err(e) => tracing::warn!(dir = %path.display(), error = %e, "dataset file skipped"),
        }
    }
    out.sort_by(|a, b| {
        row_str(&b.dataset, "created_at")
            .cmp(&row_str(&a.dataset, "created_at"))
            .then(row_str(&a.dataset, "id").cmp(&row_str(&b.dataset, "id")))
    });
    out
}

pub fn read_one(datasets_dir: &Path, dataset_id: &str) -> Result<Option<Snapshot>, AppError> {
    read_snapshot_from(&dataset_dir(datasets_dir, dataset_id))
}

/// 这个版本属于哪个数据集（字段只存在版本的 `version.json` 里）。
pub fn find_version_owner(datasets_dir: &Path, version_id: &str) -> Option<(String, Row)> {
    for snapshot in read_all(datasets_dir) {
        let Some(dataset_id) = row_str(&snapshot.dataset, "id") else {
            continue;
        };
        if let Some(version) = snapshot
            .versions
            .iter()
            .find(|v| row_str(v, "id").as_deref() == Some(version_id))
        {
            return Some((dataset_id, version.clone()));
        }
    }
    None
}

/// 某版本的字段行（按 ordinal）。
pub fn read_fields(datasets_dir: &Path, dataset_id: &str, version_id: &str) -> Vec<Row> {
    let path = version_dir(datasets_dir, dataset_id, version_id).join(VERSION_FILE);
    let Ok(file) = read_json::<VersionFile>(&path) else {
        return Vec::new();
    };
    file.fields
}

pub fn to_dataset(snapshot: &Snapshot) -> Option<crate::domain::dataset::Dataset> {
    let row = &snapshot.dataset;
    Some(crate::domain::dataset::Dataset {
        id: row_str(row, "id")?,
        name: row_str(row, "name")?,
        source_kind: crate::domain::dataset::SourceKind::from(row_str(row, "source_kind")?),
        latest_version_id: row_str(row, "latest_version_id"),
        created_at: row_str(row, "created_at").unwrap_or_default(),
        updated_at: row_str(row, "updated_at").unwrap_or_default(),
        import_config_json: row_str(row, "import_config_json").unwrap_or_else(|| "{}".to_string()),
        archived: row_bool(row, "archived"),
    })
}

pub fn to_version(row: &Row) -> Option<crate::domain::dataset_version::DatasetVersion> {
    Some(crate::domain::dataset_version::DatasetVersion {
        id: row_str(row, "id")?,
        dataset_id: row_str(row, "dataset_id")?,
        version_num: row_i64(row, "version_num")?.max(0) as u32,
        status: crate::domain::dataset_version::VersionStatus::try_from(
            row_str(row, "status")?.as_str(),
        )
        .ok()?,
        row_count: row_i64(row, "row_count"),
        file_path: row_str(row, "file_path"),
        error_message: row_str(row, "error_message"),
        created_at: row_str(row, "created_at").unwrap_or_default(),
        ready_at: row_str(row, "ready_at"),
    })
}

fn to_field(row: &Row) -> Option<crate::domain::dataset_field::DatasetField> {
    use crate::domain::dataset_field::{DatasetField, DisplayFormat, FieldDtype, SemanticRole};
    let dtype = FieldDtype::try_from(row_str(row, "dtype")?.as_str()).ok()?;
    let display_format = row_str(row, "display_format")
        .and_then(|raw| DisplayFormat::try_from(raw.as_str()).ok())
        .unwrap_or(DisplayFormat::Plain);
    Some(DatasetField {
        id: row_str(row, "id")?,
        version_id: row_str(row, "version_id")?,
        name: row_str(row, "name")?,
        dtype,
        nullable: row_bool(row, "nullable"),
        ordinal: row_i64(row, "ordinal").unwrap_or(0).max(0) as u32,
        visible: row
            .get("visible")
            .map(|_| row_bool(row, "visible"))
            .unwrap_or(true),
        display_format,
        display_decimals: row_i64(row, "display_decimals").unwrap_or(-1) as i32,
        display_thousands: row_bool(row, "display_thousands"),
        null_display: row_str(row, "null_display").unwrap_or_else(|| "dash".into()),
        display_align: row_str(row, "display_align").unwrap_or_else(|| "auto".into()),
        display_valign: row_str(row, "display_valign").unwrap_or_else(|| "top".into()),
        display_max_len: row_i64(row, "display_max_len").unwrap_or(0) as i32,
        display_prefix: row_str(row, "display_prefix").unwrap_or_default(),
        display_suffix: row_str(row, "display_suffix").unwrap_or_default(),
        display_wrap: row_bool(row, "display_wrap"),
        display_unit: row_str(row, "display_unit").unwrap_or_else(|| "none".into()),
        display_negative: row_str(row, "display_negative").unwrap_or_else(|| "minus".into()),
        display_date_format: row_str(row, "display_date_format").unwrap_or_else(|| "iso".into()),
        display_boolean_style: row_str(row, "display_boolean_style")
            .unwrap_or_else(|| "yesno".into()),
        display_boolean_true: row_str(row, "display_boolean_true").unwrap_or_default(),
        display_boolean_false: row_str(row, "display_boolean_false").unwrap_or_default(),
        display_as_text: row_bool(row, "display_as_text"),
        // 老快照没有这一列 → 当 `auto`（按 dtype 推断），与迁移的 DEFAULT 一致。
        semantic_role: row_str(row, "semantic_role")
            .and_then(|s| SemanticRole::parse(&s))
            .unwrap_or(SemanticRole::Auto),
    })
}

pub fn to_fields(
    datasets_dir: &Path,
    dataset_id: &str,
    version_id: &str,
) -> Vec<crate::domain::dataset_field::DatasetField> {
    read_fields(datasets_dir, dataset_id, version_id)
        .iter()
        .filter_map(|row| match to_field(row) {
            Some(field) => Some(field),
            None => {
                tracing::warn!(version_id, "unreadable dataset field row — skipped");
                None
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::domain::project::CreateProject;
    use crate::repo::project::{ProjectRepository, SqliteProjectRepo};
    use tempfile::TempDir;

    struct Fixture {
        conn: Connection,
        dir: TempDir,
        project_id: String,
    }

    fn setup() -> Fixture {
        let dir = TempDir::new().unwrap();
        let conn = db::open(&dir.path().join("test.db")).unwrap();
        let project_id = SqliteProjectRepo(&conn)
            .create(CreateProject {
                name: "P".into(),
                description: String::new(),
            })
            .unwrap()
            .id;
        conn.execute_batch(
            "INSERT INTO datasets (id, name, source_kind, latest_version_id, archived)
                 VALUES ('ds1', '订单明细', 'file', 'v1', 0);
             INSERT INTO dataset_versions
                 (id, dataset_id, version_num, status, row_count, file_path, created_at, ready_at)
                 VALUES ('v1', 'ds1', 1, 'ready', 1200, 'ds1/v1/data_v1.parquet', '2026-11-17 00:00:00', '2026-11-17 00:00:00');
             INSERT INTO dataset_fields
                 (id, version_id, name, dtype, nullable, ordinal, visible, display_format, display_decimals)
                 VALUES ('f1', 'v1', '金额', 'decimal', 1, 0, 1, 'decimal', 2),
                        ('f2', 'v1', '订单号', 'string', 0, 1, 1, 'plain', -1);
             INSERT INTO dataset_source_details
                 (id, dataset_id, source_kind, file_name, created_at, updated_at)
                 VALUES ('sd1', 'ds1', 'file', 'orders.xlsx', '2026-11-17 00:00:00', '2026-11-17 00:00:00');",
        )
        .unwrap();
        conn.execute(
            "INSERT INTO project_dataset_links (id, project_id, dataset_id, alias)
             VALUES ('l1', ?1, 'ds1', '订单');",
            [&project_id],
        )
        .unwrap();
        Fixture {
            conn,
            dir,
            project_id,
        }
    }

    #[test]
    fn sync_writes_dataset_and_version_files() {
        let f = setup();
        sync_dataset(&f.conn, f.dir.path(), "ds1").unwrap();

        let dataset_path = f.dir.path().join("ds1").join(DATASET_FILE);
        let version_path = f.dir.path().join("ds1").join("v1").join(VERSION_FILE);
        assert!(dataset_path.exists());
        assert!(version_path.exists());

        let dataset: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(dataset_path).unwrap()).unwrap();
        assert_eq!(dataset["dataset"]["name"], "订单明细");
        assert_eq!(dataset["versions"][0]["row_count"], 1200);
        assert_eq!(dataset["links"][0]["alias"], "订单");
        assert_eq!(dataset["source_detail"]["file_name"], "orders.xlsx");

        let version: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(version_path).unwrap()).unwrap();
        assert_eq!(version["fields"].as_array().unwrap().len(), 2);
        assert_eq!(version["fields"][0]["display_decimals"], 2);
    }

    /// 文件 → DB：空库启动时能按 `dataset.json` / `version.json` 把五张表重建出来。
    #[test]
    fn rebuild_restores_all_five_tables_from_files() {
        let f = setup();
        sync_dataset(&f.conn, f.dir.path(), "ds1").unwrap();

        // 模拟"库丢了"：只清数据行，项目行留着（文件里的 link 指向它）。
        delete_dataset_rows(&f.conn, "ds1").unwrap();
        let datasets: i64 = f
            .conn
            .query_row("SELECT COUNT(*) FROM datasets;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(datasets, 0);

        ensure_files(&f.conn, f.dir.path()).unwrap();

        let count: i64 = f
            .conn
            .query_row("SELECT COUNT(*) FROM datasets;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
        let (name, latest): (String, Option<String>) = f
            .conn
            .query_row(
                "SELECT name, latest_version_id FROM datasets WHERE id = 'ds1';",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(name, "订单明细");
        assert_eq!(latest.as_deref(), Some("v1"));

        let fields: Vec<(String, String)> = {
            let mut stmt = f
                .conn
                .prepare("SELECT name, display_format FROM dataset_fields WHERE version_id = 'v1' ORDER BY ordinal;")
                .unwrap();
            let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
            rows.collect::<Result<Vec<_>, _>>().unwrap()
        };
        assert_eq!(
            fields,
            vec![
                ("金额".to_string(), "decimal".to_string()),
                ("订单号".to_string(), "plain".to_string())
            ]
        );
        let links: i64 = f
            .conn
            .query_row(
                "SELECT COUNT(*) FROM project_dataset_links WHERE dataset_id = 'ds1' AND project_id = ?1;",
                [&f.project_id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(links, 1);
    }

    /// P3b：把库里的数据集行**全删掉**，列表 / 详情 / 版本 / 字段仍然读得出来。
    #[test]
    fn reads_survive_deleting_every_dataset_row() {
        use crate::services::dataset::DatasetService;

        let f = setup();
        sync_dataset(&f.conn, f.dir.path(), "ds1").unwrap();
        delete_dataset_rows(&f.conn, "ds1").unwrap();

        let svc = DatasetService::new(&f.conn, f.dir.path());
        let all = svc.list_all(false).unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].name, "订单明细");
        assert_eq!(all[0].reference_count, 1, "引用来自 dataset.json 的 links");
        assert_eq!(all[0].latest_version_num, Some(1));
        assert_eq!(all[0].latest_row_count, Some(1200));
        assert_eq!(all[0].field_count, Some(2), "字段数来自 version.json");

        let one = svc.get_dataset("ds1").unwrap();
        assert_eq!(one.name, "订单明细");
        assert_eq!(one.latest_version_id.as_deref(), Some("v1"));

        let versions = svc.list_versions("ds1");
        assert_eq!(versions.len(), 1);
        assert_eq!(versions[0].id, "v1");
        assert_eq!(versions[0].status.as_str(), "ready");

        let fields = svc.list_fields("v1");
        assert_eq!(fields.len(), 2);
        assert_eq!(fields[0].name, "金额");
        assert_eq!(fields[0].display_decimals, 2);
        assert_eq!(fields[1].name, "订单号");

        // 项目内列表同样只靠文件
        let scoped = svc.list_summaries(&f.project_id).unwrap();
        assert_eq!(scoped.len(), 1);
        assert_eq!(scoped[0].id, "ds1");
    }

    /// 来源插件没装：文件读路径也不能把数据集丢掉（以前未知来源在这里被 `.ok()?` 吞成"不存在"）。
    #[test]
    fn file_reads_keep_datasets_whose_plugin_is_not_installed() {
        use crate::services::dataset::DatasetService;

        let f = setup();
        f.conn
            .execute(
                "UPDATE datasets SET source_kind = 'not_installed' WHERE id = 'ds1';",
                [],
            )
            .unwrap();
        sync_dataset(&f.conn, f.dir.path(), "ds1").unwrap();
        delete_dataset_rows(&f.conn, "ds1").unwrap();

        let svc = DatasetService::new(&f.conn, f.dir.path());
        let all = svc.list_all(false).unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].source_kind.as_str(), "not_installed");
        assert_eq!(svc.get_dataset("ds1").unwrap().name, "订单明细");
    }

    #[test]
    fn ensure_files_recreates_a_deleted_mirror() {
        let f = setup();
        sync_dataset(&f.conn, f.dir.path(), "ds1").unwrap();
        let path = f.dir.path().join("ds1").join(DATASET_FILE);
        std::fs::remove_file(&path).unwrap();

        ensure_files(&f.conn, f.dir.path()).unwrap();
        assert!(path.exists(), "DB 还在时启动应把镜像补回来");
    }
}
