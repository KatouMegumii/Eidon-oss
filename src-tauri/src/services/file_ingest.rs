use std::path::{Path, PathBuf};

use duckdb::{types::ValueRef, Connection as Duck};
use serde::{Deserialize, Serialize};

use crate::domain::dataset_field::{CreateDatasetField, FieldDtype};
use crate::error::AppError;
use crate::domain::dataset_field::{
    default_display_align, default_display_boolean_style, default_display_date_format,
    default_display_decimals, default_display_format, default_display_max_len,
    default_display_negative, default_display_thousands, default_display_unit,
    default_display_valign, default_null_display, default_semantic_role,
};

// ── Public DTOs ───────────────────────────────────────────────────────────────

/// One inferred column from the source file.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SchemaField {
    // 说明：字段级的默认值走 `Default`（下面 impl），这样"给一行行列推字段"的调用方
    //（`table_ingest::infer_preview_fields`）不用再抄一遍十几个显示默认值。

    pub name: String,
    pub dtype: String, // matches FieldDtype::as_str()
    pub nullable: bool,
    /// Display format (plain/thousands/percent) inferred with the dtype.
    #[serde(default = "default_display_format")]
    pub display_format: String,
    /// Display decimals: >=0 fixed, -1 auto.
    #[serde(default = "default_display_decimals")]
    pub display_decimals: i32,
    /// Thousands separator toggle for display.
    #[serde(default = "default_display_thousands")]
    pub display_thousands: bool,
    /// Custom NULL placeholder (free text; "dash"/"blank" legacy).
    #[serde(default = "default_null_display")]
    pub null_display: String,
    /// Display alignment: "auto"/"left"/"center"/"right".
    #[serde(default = "default_display_align")]
    pub display_align: String,
    /// Display vertical alignment: "top"/"center"/"bottom".
    #[serde(default = "default_display_valign")]
    pub display_valign: String,
    /// Max display length (0 = no limit).
    #[serde(default = "default_display_max_len")]
    pub display_max_len: i32,
    /// Text prefix (display layer only).
    #[serde(default)]
    pub display_prefix: String,
    /// Text suffix (display layer only).
    #[serde(default)]
    pub display_suffix: String,
    /// Text wrap (true = multi-line, false = single line).
    #[serde(default)]
    pub display_wrap: bool,
    /// Numeric unit (none/k/m/b).
    #[serde(default = "default_display_unit")]
    pub display_unit: String,
    /// Negative style (minus/parens).
    #[serde(default = "default_display_negative")]
    pub display_negative: String,
    /// Date display preset (iso/cn/us/short/datetime/time).
    #[serde(default = "default_display_date_format")]
    pub display_date_format: String,
    /// Boolean display style (yesno/check/truefalse/binary/custom).
    #[serde(default = "default_display_boolean_style")]
    pub display_boolean_style: String,
    /// Custom TRUE text (style = custom).
    #[serde(default)]
    pub display_boolean_true: String,
    /// Custom FALSE text (style = custom).
    #[serde(default)]
    pub display_boolean_false: String,
    /// Render the value as plain text regardless of dtype.
    #[serde(default)]
    pub display_as_text: bool,
    /// 角色（auto / dimension / measure）。缺省 `auto` = 由 dtype 推断。
    ///
    /// 在**导入第二步**那一屏就能改（`FormatEditor` 里与 dtype 并排），
    /// 所以它必须在 `SchemaField` 上，否则用户在这一屏设完会被整包丢掉
    /// （`fieldOverridesFromSchema` 只发它认识的键）。
    #[serde(default = "default_semantic_role")]
    pub semantic_role: String,
}

impl Default for SchemaField {
    /// 显示相关的默认值（与导入路径一致：普通格式、小数位自动、顶部对齐、无前后缀…）。
    fn default() -> Self {
        Self {
            name: String::new(),
            dtype: "string".to_string(),
            nullable: true,
            display_format: default_display_format(),
            display_decimals: default_display_decimals(),
            display_thousands: default_display_thousands(),
            null_display: default_null_display(),
            display_align: default_display_align(),
            display_valign: default_display_valign(),
            display_max_len: default_display_max_len(),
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
            semantic_role: default_semantic_role(),
        }
    }
}












/// Result of a preview scan: first N rows + inferred schema.
#[derive(Debug, Clone, Serialize)]
pub struct FilePreview {
    pub file_path: String,
    pub file_name: String,
    pub total_rows: i64,
    pub schema: Vec<SchemaField>,
    /// Up to 100 rows, each row is a JSON object keyed by column name.
    pub rows: Vec<serde_json::Value>,
}

/// A completed import: the absolute Parquet file path and fields to persist.
pub struct ImportResult {
    pub parquet_path: PathBuf,
    pub row_count: i64,
    pub fields: Vec<CreateDatasetField>,
}

// ── DuckDB type mapping ───────────────────────────────────────────────────────

pub fn dtype_of(duckdb_type: &str) -> FieldDtype {
    let s = duckdb_type.to_uppercase();
    // Strip parameter (e.g. "DECIMAL(10,2)" → "DECIMAL")
    let base = s.split('(').next().unwrap_or(&s).trim();
    match base {
        "TINYINT" | "SMALLINT" | "INTEGER" | "BIGINT" | "HUGEINT" | "UTINYINT" | "USMALLINT"
        | "UINTEGER" | "UBIGINT" => FieldDtype::Integer,
        "FLOAT" | "DOUBLE" | "REAL" => FieldDtype::Float,
        "DECIMAL" | "NUMERIC" => FieldDtype::Decimal,
        "BOOLEAN" | "BOOL" => FieldDtype::Boolean,
        "DATE" => FieldDtype::Date,
        "TIME" => FieldDtype::Time,
        "TIMESTAMP" | "TIMESTAMP WITH TIME ZONE" | "TIMESTAMPTZ" | "DATETIME" => {
            FieldDtype::Timestamp
        }
        "JSON" => FieldDtype::Json,
        "VARCHAR" | "TEXT" | "STRING" | "CHAR" | "BLOB" => FieldDtype::String,
        _ => FieldDtype::Unknown,
    }
}

// ── Read SQL builder ──────────────────────────────────────────────────────────

fn read_expr(path: &Path) -> Result<String, AppError> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    let escaped = path
        .to_string_lossy()
        .replace('\\', "/")
        .replace('\'', "''");

    match ext.as_str() {
        "csv" | "tsv" | "txt" => Ok(format!(
            "read_csv('{escaped}', auto_detect=true, sample_size=2000)"
        )),
        "json" => Ok(format!("read_json('{escaped}', auto_detect=true)")),
        other => Err(AppError::InvalidInput(format!(
            "unsupported file type: .{other} (supported: csv, tsv, json)"
        ))),
    }
}

// ── Value → JSON ──────────────────────────────────────────────────────────────

pub(crate) fn value_ref_to_json(v: ValueRef<'_>) -> serde_json::Value {
    match v {
        ValueRef::Null => serde_json::Value::Null,
        ValueRef::Boolean(b) => serde_json::Value::Bool(b),
        ValueRef::TinyInt(n) => serde_json::json!(n),
        ValueRef::SmallInt(n) => serde_json::json!(n),
        ValueRef::Int(n) => serde_json::json!(n),
        ValueRef::BigInt(n) => serde_json::json!(n),
        ValueRef::HugeInt(n) => serde_json::json!(n),
        ValueRef::UTinyInt(n) => serde_json::json!(n),
        ValueRef::USmallInt(n) => serde_json::json!(n),
        ValueRef::UInt(n) => serde_json::json!(n),
        ValueRef::UBigInt(n) => serde_json::json!(n),
        ValueRef::Float(f) => serde_json::json!(f),
        ValueRef::Double(f) => serde_json::json!(f),
        // Decimal: render as string to avoid precision loss and avoid Serialize bound issue
        ValueRef::Decimal(d) => serde_json::Value::String(d.to_string()),
        ValueRef::Text(b) => serde_json::Value::String(String::from_utf8_lossy(b).into_owned()),
        ValueRef::Blob(b) => serde_json::Value::String(format!("<blob {} bytes>", b.len())),
        // DATE/TIME/TIMESTAMP 必须序列化为 ISO 字符串——原始编码（日期=天数、
        // 时间戳=微秒）会让预览显示成 `1787153424000000` 这类数字（历史 bug）。
        ValueRef::Date32(days) => serde_json::Value::String(date32_to_iso(days)),
        ValueRef::Time64(unit, v) => serde_json::Value::String(time64_to_iso(unit, v)),
        ValueRef::Timestamp(unit, v) => serde_json::Value::String(timestamp_to_iso(unit, v)),
        ValueRef::Interval {
            months,
            days,
            nanos,
        } => serde_json::Value::String(format!("{months}m {days}d {nanos}ns")),
        // Enum, List, Struct, Map, Union — fall back to debug string
        other => serde_json::Value::String(format!("{other:?}")),
    }
}

/// DuckDB DATE（自 epoch 起的天数，可为负）→ `YYYY-MM-DD`。
/// 使用 Howard Hinnant 的 civil_from_days 算法（无 chrono 依赖）。
fn date32_to_iso(days: i32) -> String {
    let (y, m, d) = civil_from_days(days as i64);
    format!("{y:04}-{m:02}-{d:02}")
}

/// DuckDB TIMESTAMP 微秒/毫秒/纳秒 → `YYYY-MM-DD HH:MM:SS[.ffffff]`。
fn timestamp_to_iso(unit: duckdb::types::TimeUnit, v: i64) -> String {
    let (secs, sub) = match unit {
        duckdb::types::TimeUnit::Millisecond => (v / 1000, (v % 1000) * 1000),
        duckdb::types::TimeUnit::Nanosecond => (v / 1_000_000_000, (v % 1_000_000_000) / 1000),
        duckdb::types::TimeUnit::Second => (v, 0),
        _ => (v / 1_000_000, v % 1_000_000), // Microsecond（默认）
    };
    let (y, mo, d) = civil_from_days(secs.div_euclid(86_400));
    let tod = secs.rem_euclid(86_400);
    let (hh, mm, ss) = (tod / 3600, (tod % 3600) / 60, tod % 60);
    let base = format!("{y:04}-{mo:02}-{d:02} {hh:02}:{mm:02}:{ss:02}");
    if sub > 0 {
        format!("{base}.{sub:06}")
    } else {
        base
    }
}

/// DuckDB TIME64（unit 纳秒/微秒/毫秒）→ `HH:MM:SS[.ffffff]`。
fn time64_to_iso(unit: duckdb::types::TimeUnit, v: i64) -> String {
    let nanos = match unit {
        duckdb::types::TimeUnit::Microsecond => v * 1000,
        duckdb::types::TimeUnit::Millisecond => v * 1_000_000,
        duckdb::types::TimeUnit::Second => v * 1_000_000_000,
        _ => v, // Nanosecond（默认）
    };
    let (hh, mm, ss) = (
        nanos / 3_600_000_000_000,
        (nanos % 3_600_000_000_000) / 60_000_000_000,
        (nanos % 60_000_000_000) / 1_000_000_000,
    );
    format!("{hh:02}:{mm:02}:{ss:02}")
}

/// 自 epoch（1970-01-01）起的天数 → (年, 月, 日)。
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m as u32, d as u32)
}

// ── Schema via DESCRIBE ───────────────────────────────────────────────────────

pub(crate) fn infer_schema(
    duck: &Duck,
    expr: &str,
) -> Result<Vec<(String, String, bool)>, AppError> {
    let sql = format!("DESCRIBE SELECT * FROM {expr} LIMIT 0");
    let mut stmt = duck
        .prepare(&sql)
        .map_err(|e| AppError::Internal(format!("DESCRIBE failed: {e}")))?;
    // DESCRIBE columns: column_name, column_type, null, key, default, extra
    let rows: Vec<(String, String, bool)> = stmt
        .query_map([], |row| {
            let name: String = row.get(0)?;
            let dtype: String = row.get(1)?;
            let null_str: Option<String> = row.get(2).ok().flatten();
            let nullable = null_str.as_deref() != Some("NO");
            Ok((name, dtype, nullable))
        })
        .map_err(|e| AppError::Internal(format!("DESCRIBE query: {e}")))?
        // **不静默丢行**（原来 `.filter_map(|r| r.ok())`：读一行失败就当没这行）。
        // 与 `query_exec.rs` 里那句注释同一个原则：遇到错误就报出来。
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| AppError::Internal(format!("DESCRIBE row: {e}")))?;
    Ok(rows)
}

// ── Rows → JSON using known column names ──────────────────────────────────────

fn query_rows_json(
    duck: &Duck,
    sql: &str,
    col_names: &[String],
) -> Result<Vec<serde_json::Value>, AppError> {
    let col_count = col_names.len();
    let mut stmt = duck
        .prepare(sql)
        .map_err(|e| AppError::Internal(format!("prepare: {e}")))?;
    // Capture col_names as a cloned vec so the closure owns it.
    let names = col_names.to_vec();
    let rows: Vec<serde_json::Value> = stmt
        .query_map([], move |row| {
            let mut map = serde_json::Map::with_capacity(col_count);
            for (i, name) in names.iter().enumerate() {
                map.insert(name.clone(), value_ref_to_json(row.get_ref(i)?));
            }
            Ok(serde_json::Value::Object(map))
        })
        .map_err(|e| AppError::Internal(format!("query_map: {e}")))?
        // 同 DESCRIBE：读行失败就报出来，不静默丢（丢行 = 预览少报行数还说一切正常）
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| AppError::Internal(format!("query row: {e}")))?;
    Ok(rows)
}

/// 同 `query_rows_json`，但支持 SQL 参数绑定（filter 值/limit/offset 安全传参）。
fn query_rows_json_params(
    duck: &Duck,
    sql: &str,
    col_names: &[String],
    params: &[&dyn duckdb::ToSql],
) -> Result<Vec<serde_json::Value>, AppError> {
    let col_count = col_names.len();
    let mut stmt = duck
        .prepare(sql)
        .map_err(|e| AppError::Internal(format!("prepare: {e}")))?;
    let names = col_names.to_vec();
    let rows: Vec<serde_json::Value> = stmt
        .query_map(params, move |row| {
            let mut map = serde_json::Map::with_capacity(col_count);
            for (i, name) in names.iter().enumerate() {
                map.insert(name.clone(), value_ref_to_json(row.get_ref(i)?));
            }
            Ok(serde_json::Value::Object(map))
        })
        .map_err(|e| AppError::Internal(format!("query_map: {e}")))?
        // 同 DESCRIBE：读行失败就报出来，不静默丢（丢行 = 预览少报行数还说一切正常）
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| AppError::Internal(format!("query row: {e}")))?;
    Ok(rows)
}

// ── Preview ───────────────────────────────────────────────────────────────────

pub fn preview_file(path: &Path, limit: usize) -> Result<FilePreview, AppError> {
    if !path.exists() {
        return Err(AppError::InvalidInput("file not found".into()));
    }

    let expr = read_expr(path)?;
    let duck =
        Duck::open_in_memory().map_err(|e| AppError::Internal(format!("duckdb open: {e}")))?;

    let total_rows: i64 = duck
        .query_row(&format!("SELECT COUNT(*) FROM {expr}"), [], |r| r.get(0))
        .map_err(|e| AppError::InvalidInput(format!("cannot read file: {e}")))?;

    if total_rows == 0 {
        return Err(AppError::InvalidInput("file contains no rows".into()));
    }

    let schema_raw = infer_schema(&duck, &expr)?;
    if schema_raw.is_empty() {
        return Err(AppError::InvalidInput("file has no columns".into()));
    }

    let schema: Vec<SchemaField> = schema_raw
        .iter()
        .map(|(name, dtype_str, nullable)| {
            let dt = dtype_of(dtype_str);
            SchemaField {
                name: name.clone(),
                dtype: dt.as_str().to_string(),
                nullable: *nullable,
                display_format: "plain".to_string(),
                display_decimals: -1,
                display_thousands: true,
                null_display: String::new(),
                display_align: "auto".to_string(),
                display_valign: "top".to_string(),
                display_max_len: 0,
                display_prefix: String::new(),
                display_suffix: String::new(),
                display_wrap: false,
                display_unit: "none".to_string(),
                display_negative: "minus".to_string(),
                // Each temporal dtype gets a matching default display format.
                display_date_format: match dt {
                    FieldDtype::Time => "time",
                    FieldDtype::Timestamp => "datetime",
                    _ => "iso",
                }
                .to_string(),
                display_boolean_style: "yesno".to_string(),
                display_boolean_true: String::new(),
                display_boolean_false: String::new(),
                display_as_text: false,
                semantic_role: default_semantic_role(),
            }
        })
        .collect();

    let col_names: Vec<String> = schema_raw.iter().map(|(n, _, _)| n.clone()).collect();
    let rows = query_rows_json(
        &duck,
        &format!("SELECT * FROM {expr} LIMIT {limit}"),
        &col_names,
    )?;

    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("unknown")
        .to_string();

    Ok(FilePreview {
        file_path: path.to_string_lossy().into_owned(),
        file_name,
        total_rows,
        schema,
        rows,
    })
}

// ── Import ────────────────────────────────────────────────────────────────────

pub fn import_file(
    src_path: &Path,
    version_id: &str,
    version_dir: &Path,
    mut on_progress: impl FnMut(u8, &str, i64),
    mut check_cancel: impl FnMut() -> bool,
) -> Result<ImportResult, AppError> {
    if !src_path.exists() {
        return Err(AppError::InvalidInput(
            "source file no longer exists".into(),
        ));
    }

    let expr = read_expr(src_path)?;
    let duck =
        Duck::open_in_memory().map_err(|e| AppError::Internal(format!("duckdb open: {e}")))?;

    on_progress(5, "读取文件", 0);
    if check_cancel() {
        return Err(AppError::InvalidInput("cancelled".into()));
    }

    let total_rows: i64 = duck
        .query_row(&format!("SELECT COUNT(*) FROM {expr}"), [], |r| r.get(0))
        .map_err(|e| AppError::InvalidInput(format!("cannot read file: {e}")))?;

    if total_rows == 0 {
        return Err(AppError::InvalidInput("file contains no rows".into()));
    }

    on_progress(15, "解析 Schema", 0);
    if check_cancel() {
        return Err(AppError::InvalidInput("cancelled".into()));
    }

    let schema_raw = infer_schema(&duck, &expr)?;
    if schema_raw.is_empty() {
        return Err(AppError::InvalidInput("file has no columns".into()));
    }

    on_progress(30, "写入 Parquet", total_rows / 4);
    if check_cancel() {
        return Err(AppError::InvalidInput("cancelled".into()));
    }

    std::fs::create_dir_all(version_dir)?;
    let tmp_name = crate::services::table_ingest::version_parquet_tmp(version_id);
    let final_name = crate::services::table_ingest::version_parquet(version_id);
    let tmp_path = version_dir.join(&tmp_name);
    let final_path = version_dir.join(&final_name);

    let tmp_escaped = tmp_path
        .to_string_lossy()
        .replace('\\', "/")
        .replace('\'', "''");

    duck.execute_batch(&format!(
        "COPY (SELECT * FROM {expr}) TO '{tmp_escaped}' (FORMAT PARQUET, COMPRESSION SNAPPY);"
    ))
    .map_err(|e| AppError::InvalidInput(format!("write parquet failed: {e}")))?;

    on_progress(80, "校验行数", total_rows);
    if check_cancel() {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(AppError::InvalidInput("cancelled".into()));
    }

    let tmp_escaped2 = tmp_path
        .to_string_lossy()
        .replace('\\', "/")
        .replace('\'', "''");
    let written_rows: i64 = duck
        .query_row(
            &format!("SELECT COUNT(*) FROM read_parquet('{tmp_escaped2}')"),
            [],
            |r| r.get(0),
        )
        .map_err(|e| AppError::Internal(format!("verify parquet: {e}")))?;

    if written_rows != total_rows {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(AppError::Internal(format!(
            "row count mismatch: read {total_rows} but wrote {written_rows}"
        )));
    }

    on_progress(90, "提交", total_rows);
    std::fs::rename(&tmp_path, &final_path)?;
    on_progress(100, "完成", total_rows);

    let fields: Vec<CreateDatasetField> = schema_raw
        .iter()
        .enumerate()
        .map(|(ordinal, (name, dtype_str, nullable))| {
            CreateDatasetField::with_defaults(
                version_id,
                ordinal as u32,
                name,
                dtype_of(dtype_str),
                *nullable,
            )
        })
        .collect();

    Ok(ImportResult {
        parquet_path: final_path,
        row_count: total_rows,
        fields,
    })
}

/// Read up to `limit` rows from a Parquet file for data preview.
///
/// `visible_fields` are `(ordinal, current_name, current_dtype)` triples for
/// the fields that should be exposed. Columns are mapped BY ORDINAL onto the
/// parquet columns (original order) and relabeled with the current names — so
/// a renamed field or a hidden field (its ordinal simply absent from
/// `visible_fields`) renders correctly without touching the parquet file.
///
/// When the field's CURRENT dtype differs from the parquet column type, the
/// column is TRY_CAST to the current type so the preview re-renders per the
/// edited dtype (e.g. text "1" previews as integer 1).
/// 一个组内条件：操作符 + 值 + 组内连接词 + 是否区分大小写。
#[derive(Debug, Clone)]
pub struct FilterCond {
    pub op: String,
    pub value: String,
    pub logic: Option<String>,
    pub case_sensitive: bool,
}

/// 一个「筛选器」组：一个字段(组) + 其条件们（组内 and/or），多组间用组连接词组合。
/// 语义：每组一个括号 `(组内组合)`，组间以该组的组连接词连接（等价格式：G1 ∧/∨ G2 ∧/∨ …）。
#[derive(Debug, Clone)]
pub struct FilterGroup {
    /// 字段名（可见字段）。空字段 = 「选择列」占位 → 忽略。
    pub column: String,
    /// 组间连接词（第 2 个筛选器起）：Some("and") / Some("or")；None = 默认 and。
    pub logic: Option<String>,
    /// 条件们。
    pub conditions: Vec<FilterCond>,
}

/// 构建 WHERE 子句（多筛选器组布尔组合），返回 (where_clause, 参数池)。
/// `keep_matching=false` 时整体取反（移除匹配行）。`field_to_col` 把可见字段名映射为引号原始列。
/// 界面 `FilterGroup`（可嵌套）→ WHERE 片段 + 参数池。
///
/// ⚠️ 与 `query_sql::condition_sql` 是**两套并存的过滤拼装**（见那边的说明）。
/// 2026-10-14 code review 决定不合并（输入 DTO / 分组语义 / 返回形状都不同，
/// 且属查询正确性代码、两边都没有直接测试）。**改过滤语义时两处都要看。**
fn build_filter_where(
    filters: &[FilterGroup],
    keep_matching: bool,
    visible_fields: &[(u32, String, FieldDtype)],
    field_to_col: &dyn Fn(&str) -> Result<String, AppError>,
) -> (String, Vec<String>) {
    let numeric_ops = [
        "greater",
        "greaterorequal",
        "less",
        "lessorequal",
        "between",
    ];
    let mut owned: Vec<String> = Vec::new();
    // 每个有效筛选器组 → (组间连接词, 括号内组合)。第 1 组无连接词，后续按组连接词连接。
    let mut parts: Vec<(Option<String>, String)> = Vec::new();
    for group in filters {
        if group.column.trim().is_empty() {
            continue; // 「选择列」占位 → 忽略
        }
        let col = match field_to_col(&group.column) {
            Ok(c) => c,
            Err(_) => continue, // 未知字段（刚被隐藏/重命名）→ 忽略整组
        };
        let mut conds: Vec<String> = Vec::new();
        let mut first = true; // 组内第一个条件无连接词；后续用其组内连接词
        for c in &group.conditions {
            let op = c.op.as_str();
            // 数值比较操作符只对数值列生效；文本/其它列忽略（避免 TRY_CAST 空串转 DOUBLE 报错）。
            if numeric_ops.contains(&op) {
                let is_numeric = visible_fields
                    .iter()
                    .find(|(_, n, _)| n == &group.column)
                    .map(|(_, _, d)| d.is_numeric())
                    .unwrap_or(false);
                if !is_numeric {
                    continue;
                }
            }
            let str_col = format!("CAST({col} AS VARCHAR)");
            // 默认不区分大小写（ILIKE）；case_sensitive 用 LIKE（区分）。
            let ilike = if c.case_sensitive { "LIKE" } else { "ILIKE" };
            let clause = match op {
                "between" => {
                    let (lo, hi) = match c.value.split_once(',') {
                        Some((a, b)) => (a.trim().to_string(), b.trim().to_string()),
                        None => (c.value.clone(), c.value.clone()),
                    };
                    let base = owned.len();
                    owned.push(lo);
                    owned.push(hi);
                    format!(
                        "TRY_CAST({col} AS DOUBLE) BETWEEN ?{} AND ?{}",
                        base + 1,
                        base + 2
                    )
                }
                "equals" => {
                    let b = owned.len();
                    owned.push(c.value.clone());
                    if c.case_sensitive {
                        format!("{str_col} = ?{}", b + 1)
                    } else {
                        format!("{str_col} ILIKE ?{}", b + 1)
                    }
                }
                "notequals" => {
                    let b = owned.len();
                    owned.push(c.value.clone());
                    if c.case_sensitive {
                        format!("{str_col} <> ?{}", b + 1)
                    } else {
                        format!("{str_col} NOT ILIKE ?{}", b + 1)
                    }
                }
                "greater" => {
                    let b = owned.len();
                    owned.push(c.value.clone());
                    format!("TRY_CAST({col} AS DOUBLE) > ?{}", b + 1)
                }
                "greaterorequal" => {
                    let b = owned.len();
                    owned.push(c.value.clone());
                    format!("TRY_CAST({col} AS DOUBLE) >= ?{}", b + 1)
                }
                "less" => {
                    let b = owned.len();
                    owned.push(c.value.clone());
                    format!("TRY_CAST({col} AS DOUBLE) < ?{}", b + 1)
                }
                "lessorequal" => {
                    let b = owned.len();
                    owned.push(c.value.clone());
                    format!("TRY_CAST({col} AS DOUBLE) <= ?{}", b + 1)
                }
                "contains" => {
                    let b = owned.len();
                    owned.push(c.value.clone());
                    format!("{str_col} {ilike} '%' || ?{} || '%'", b + 1)
                }
                "notcontains" => {
                    let b = owned.len();
                    owned.push(c.value.clone());
                    format!(
                        "({str_col} NOT {ilike} '%' || ?{} || '%' OR {col} IS NULL)",
                        b + 1
                    )
                }
                "startswith" => {
                    let b = owned.len();
                    owned.push(c.value.clone());
                    format!("{str_col} {ilike} ?{} || '%'", b + 1)
                }
                "endswith" => {
                    let b = owned.len();
                    owned.push(c.value.clone());
                    format!("{str_col} {ilike} '%' || ?{}", b + 1)
                }
                "empty" => format!("({col} IS NULL OR TRIM({str_col}) = '')"),
                "nonempty" => format!("({col} IS NOT NULL AND TRIM({str_col}) <> '')"),
                "missing" => format!("({col} IS NULL)"),
                "nonmissing" => format!("({col} IS NOT NULL AND TRIM({str_col}) <> '')"),
                _ => continue, // 未知操作符 → 忽略
            };
            if first {
                conds.push(clause);
                first = false;
            } else {
                let or = c
                    .logic
                    .as_deref()
                    .map(|l| l.eq_ignore_ascii_case("or"))
                    .unwrap_or(false);
                conds.push(format!("{}{}", if or { " OR " } else { " AND " }, clause));
            }
        }
        if conds.is_empty() {
            continue;
        }
        let inner = conds.join(""); // 首条无前缀 + 后条已带前缀（和/或）
        parts.push((group.logic.clone(), format!("({inner})")));
    }
    if parts.is_empty() {
        return (String::new(), owned);
    }
    let mut sql = String::new();
    for (i, (g_logic, expr)) in parts.iter().enumerate() {
        if i > 0 {
            let or = g_logic
                .as_deref()
                .map(|l| l.eq_ignore_ascii_case("or"))
                .unwrap_or(false);
            sql.push_str(if or { " OR " } else { " AND " });
        }
        sql.push_str(expr);
    }
    let where_clause = if keep_matching {
        format!(" WHERE ({sql})")
    } else {
        format!(" WHERE NOT ({sql})")
    };
    (where_clause, owned)
}

/// 读取版本 Parquet 的分页预览（P1：offset/limit + 白名单排序 + 白名单 LIKE 筛选）。
/// `sort` / `filter` 使用**可见字段名**（前端友好），内部映射到原始列；
/// 未知列名直接报错（安全白名单，绝不拼用户输入进 SQL 标识符）。
pub fn read_parquet_preview(
    parquet_path: &Path,
    limit: usize,
    visible_fields: &[(u32, String, FieldDtype)],
    offset: usize,
    sorts: &[(&str, &str, bool)], // (字段名, 排序方向, nulls_first)
    filters: &[FilterGroup],      // 多筛选器组布尔组合
    keep_matching: bool,          // true 保留匹配行，false 取反（移除匹配行）
) -> Result<Vec<serde_json::Value>, AppError> {
    if !parquet_path.exists() {
        return Err(AppError::NotFound("parquet file not found".into()));
    }
    let escaped = parquet_path
        .to_string_lossy()
        .replace('\\', "/")
        .replace('\'', "''");
    let duck =
        Duck::open_in_memory().map_err(|e| AppError::Internal(format!("duckdb open: {e}")))?;
    // Infer schema from the parquet file to get the ORIGINAL column names.
    let parquet_expr = format!("read_parquet('{escaped}')");
    let schema_raw = infer_schema(&duck, &parquet_expr)?;
    let col_names: Vec<String> = schema_raw.iter().map(|(n, _, _)| n.clone()).collect();
    let col_types: Vec<String> = schema_raw.iter().map(|(_, t, _)| t.clone()).collect();

    // Build a projection that maps each visible ordinal → original column,
    // aliased to the current field name. Hidden ordinals are simply omitted.
    // When the edited dtype differs from the parquet type, cast it so the
    // preview reflects the current dtype.
    let mut output_names: Vec<String> = Vec::with_capacity(visible_fields.len());
    let mut projection: Vec<String> = Vec::with_capacity(visible_fields.len());
    for (ordinal, name, dtype) in visible_fields {
        let i = *ordinal as usize;
        if i >= col_names.len() {
            continue;
        }
        output_names.push(name.clone());
        let quoted = format!("\"{}\"", col_names[i].replace('"', "\"\""));
        let original = dtype_of(&col_types[i]);
        let expr = if *dtype != original {
            match preview_cast_target(dtype) {
                Some(target) => format!("TRY_CAST({quoted} AS {target})"),
                None => quoted,
            }
        } else {
            quoted
        };
        projection.push(expr);
    }

    if projection.is_empty() {
        return Ok(Vec::new());
    }

    // 字段名 → 排序/筛选表达式。排序用与投影一致的 cast 表达式（用户改过
    // dtype 时按新类型排序，而不是原始列）；筛选保持原始列的 LIKE 匹配。
    let field_to_sort_expr = |field_name: &str| -> Result<String, AppError> {
        let (ord, dtype) = visible_fields
            .iter()
            .find(|(_, n, _)| n == field_name)
            .map(|(o, _, d)| (*o as usize, d.clone()))
            .ok_or_else(|| AppError::InvalidInput(format!("未知字段：{field_name}")))?;
        let col = col_names
            .get(ord)
            .map(|n| format!("\"{}\"", n.replace('"', "\"\"")))
            .ok_or_else(|| AppError::InvalidInput(format!("字段越界：{field_name}")))?;
        let original = dtype_of(&col_types[ord]);
        if dtype != original {
            match preview_cast_target(&dtype) {
                Some(target) => Ok(format!("TRY_CAST({col} AS {target})")),
                None => Ok(col),
            }
        } else {
            Ok(col)
        }
    };
    let field_to_col = |field_name: &str| -> Result<String, AppError> {
        let ord = visible_fields
            .iter()
            .find(|(_, n, _)| n == field_name)
            .map(|(o, _, _)| *o as usize)
            .ok_or_else(|| AppError::InvalidInput(format!("未知字段：{field_name}")))?;
        col_names
            .get(ord)
            .map(|n| format!("\"{}\"", n.replace('"', "\"\"")))
            .ok_or_else(|| AppError::InvalidInput(format!("字段越界：{field_name}")))
    };

    // ── 构建 WHERE：多个筛选器组布尔组合（每组一个括号、组间以组连接词连接）──
    let (where_clause, owned) =
        build_filter_where(filters, keep_matching, visible_fields, &field_to_col);

    // ── 构建 ORDER BY：多列排序（每列各自 dir + NULLS FIRST/LAST）──
    let mut order_parts: Vec<String> = Vec::new();
    for (scol, sdir, nulls_first) in sorts {
        let dir = if sdir.eq_ignore_ascii_case("desc") {
            "DESC"
        } else {
            "ASC"
        };
        let nf = if *nulls_first {
            "NULLS FIRST"
        } else {
            "NULLS LAST"
        };
        // 未知字段（刚被隐藏/重命名）→ 忽略该排序键。
        if let Ok(expr) = field_to_sort_expr(scol) {
            order_parts.push(format!("{expr} {dir} {nf}"));
        }
    }
    let order_clause = if order_parts.is_empty() {
        String::new()
    } else {
        format!(" ORDER BY {}", order_parts.join(", "))
    };

    let mut owned: Vec<String> = owned; // 复用上面的参数池
    let limit_i = i64::try_from(limit).unwrap_or(i64::MAX);
    let offset_i = i64::try_from(offset).unwrap_or(0);
    let sql = format!(
        "SELECT {} FROM {parquet_expr}{where_clause}{order_clause} LIMIT ?{} OFFSET ?{}",
        projection.join(", "),
        owned.len() + 1,
        owned.len() + 2
    );
    owned.push(limit_i.to_string());
    owned.push(offset_i.to_string());
    let params: Vec<&dyn duckdb::ToSql> = owned.iter().map(|s| s as &dyn duckdb::ToSql).collect();
    let rows = query_rows_json_params(&duck, &sql, &output_names, &params)?;
    Ok(rows)
}

/// Validate that column `ordinal` (by position) can be cast to `target`.
///
/// Returns the number of non-NULL source rows whose `TRY_CAST` yields NULL
/// (i.e. rows that would be lost/corrupted if the dtype were applied). The
/// caller can reject the change when this is non-zero.
pub fn count_invalid_casts(
    parquet_path: &Path,
    ordinal: u32,
    target: &str,
) -> Result<i64, AppError> {
    if !parquet_path.exists() {
        return Err(AppError::NotFound("parquet file not found".into()));
    }
    let escaped = parquet_path
        .to_string_lossy()
        .replace('\\', "/")
        .replace('\'', "''");
    let duck =
        Duck::open_in_memory().map_err(|e| AppError::Internal(format!("duckdb open: {e}")))?;
    let parquet_expr = format!("read_parquet('{escaped}')");
    // Infer the original column names to address the target column by position.
    let schema_raw = infer_schema(&duck, &parquet_expr)?;
    let col_names: Vec<String> = schema_raw.iter().map(|(n, _, _)| n.clone()).collect();
    let col = col_names
        .get(ordinal as usize)
        .ok_or_else(|| AppError::InvalidInput(format!("column ordinal {ordinal} out of range")))?;

    let col_quoted = col.replace('"', "\"\"");
    // 时间/日期目标允许 epoch 数字（10 位秒 / 13 位毫秒）：这类值无法
    // TRY_CAST 成 TIMESTAMP/DATE，但按时间语义有效——放行，显示层负责格式化。
    let sql = if target == "TIMESTAMP" || target == "DATE" {
        format!(
            "SELECT COUNT(*) FROM {parquet_expr} \
             WHERE \"{col_quoted}\" IS NOT NULL \
               AND TRY_CAST(\"{col_quoted}\" AS {target}) IS NULL \
               AND NOT (\"{col_quoted}\" ~ '^[0-9]{{10,16}}$' \
                        AND TRY_CAST(CASE WHEN LENGTH(TRIM(\"{col_quoted}\")) = 10 \
                                          THEN TO_TIMESTAMP(TRY_CAST(\"{col_quoted}\" AS BIGINT)) \
                                          ELSE TO_TIMESTAMP(TRY_CAST(\"{col_quoted}\" AS BIGINT) / 1000.0) \
                                     END AS {target}) IS NOT NULL);"
        )
    } else {
        format!(
            "SELECT COUNT(*) FROM {parquet_expr} \
             WHERE \"{col_quoted}\" IS NOT NULL AND TRY_CAST(\"{col_quoted}\" AS {target}) IS NULL;"
        )
    };
    let n: i64 = duck
        .query_row(&sql, [], |r| r.get(0))
        .map_err(|e| AppError::Internal(format!("validate cast: {e}")))?;
    Ok(n)
}

/// Map a `FieldDtype` to its DuckDB cast target (mirrors table_ingest mapping).
/// Cast target used when re-rendering the preview per the field's CURRENT
/// dtype. Only numeric/boolean types are cast (their JSON serialization is
/// clean and the visual change is meaningful). Date/time/timestamp/json keep
/// the original rendering; Decimal casts to DOUBLE so an edited dtype previews
/// cleanly without artificial trailing zeros.
pub(crate) fn preview_cast_target(dtype: &FieldDtype) -> Option<String> {
    match dtype {
        FieldDtype::Integer => Some("BIGINT".to_string()),
        FieldDtype::Decimal | FieldDtype::Float => Some("DOUBLE".to_string()),
        FieldDtype::Boolean => Some("BOOLEAN".to_string()),
        _ => None,
    }
}

/// Re-export of the single FieldDtype → DuckDB cast mapping (table_ingest).
pub(crate) use crate::services::table_ingest::duckdb_type as duckdb_cast_target;

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::NamedTempFile;

    fn make_csv(content: &str) -> NamedTempFile {
        let mut f = NamedTempFile::with_suffix(".csv").unwrap();
        f.write_all(content.as_bytes()).unwrap();
        f
    }

    fn make_json(content: &str) -> NamedTempFile {
        let mut f = NamedTempFile::with_suffix(".json").unwrap();
        f.write_all(content.as_bytes()).unwrap();
        f
    }

    #[test]
    fn preview_csv_basic() {
        let f = make_csv("id,name,score\n1,Alice,9.5\n2,Bob,8.0\n");
        let preview = preview_file(f.path(), 100).unwrap();
        assert_eq!(preview.total_rows, 2);
        assert_eq!(preview.schema.len(), 3);
        assert_eq!(preview.rows.len(), 2);
        assert_eq!(preview.schema[0].name, "id");
    }

    #[test]
    fn preview_json_array() {
        let f = make_json(r#"[{"id":1,"label":"x"},{"id":2,"label":"y"}]"#);
        let preview = preview_file(f.path(), 100).unwrap();
        assert_eq!(preview.total_rows, 2);
        assert_eq!(preview.rows.len(), 2);
    }

    #[test]
    fn preview_empty_file_errors() {
        let f = make_csv("id,name\n");
        let err = preview_file(f.path(), 100).unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)));
    }

    #[test]
    fn unsupported_extension_errors() {
        let mut f = NamedTempFile::with_suffix(".xlsx").unwrap();
        f.write_all(b"dummy").unwrap();
        let err = preview_file(f.path(), 100).unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)));
    }

    #[test]
    fn import_csv_to_parquet() {
        let src = make_csv("id,name,value\n1,Alice,10\n2,Bob,20\n3,Carol,30\n");
        let dir = tempfile::tempdir().unwrap();
        let ver_id = "test-ver-001";
        let result = import_file(src.path(), ver_id, dir.path(), |_, _, _| {}, || false).unwrap();
        assert_eq!(result.row_count, 3);
        assert!(result.parquet_path.exists());
        assert_eq!(result.fields.len(), 3);
        assert_eq!(result.fields[0].name, "id");
    }

    #[test]
    fn import_cancelled_cleans_up_tmp() {
        let src = make_csv("id,val\n1,a\n2,b\n");
        let dir = tempfile::tempdir().unwrap();
        let ver_id = "test-ver-cancel";
        let mut calls = 0usize;
        let result = import_file(
            src.path(),
            ver_id,
            dir.path(),
            |_, _, _| {},
            || {
                calls += 1;
                calls >= 2
            },
        );
        assert!(result.is_err());
        let tmp = dir.path().join(format!("data_{ver_id}.parquet.tmp"));
        assert!(!tmp.exists(), "temp file must be cleaned up after cancel");
    }

    #[test]
    fn dtype_mapping() {
        assert_eq!(dtype_of("INTEGER"), FieldDtype::Integer);
        assert_eq!(dtype_of("BIGINT"), FieldDtype::Integer);
        assert_eq!(dtype_of("DOUBLE"), FieldDtype::Float);
        assert_eq!(dtype_of("DECIMAL(10,2)"), FieldDtype::Decimal);
        assert_eq!(dtype_of("VARCHAR"), FieldDtype::String);
        assert_eq!(dtype_of("BOOLEAN"), FieldDtype::Boolean);
        assert_eq!(dtype_of("DATE"), FieldDtype::Date);
        assert_eq!(dtype_of("TIME"), FieldDtype::Time);
        assert_eq!(dtype_of("TIMESTAMP"), FieldDtype::Timestamp);
        assert_eq!(dtype_of("JSON"), FieldDtype::Json);
        assert_eq!(dtype_of("STRUCT(x INT)"), FieldDtype::Unknown);
    }

    #[test]
    fn preview_recasts_to_current_dtype() {
        // A VARCHAR parquet column, re-read with an edited INTEGER dtype, must
        // come back as JSON numbers (not the original text).
        let dir = tempfile::tempdir().unwrap();
        let pq = dir.path().join("t.parquet");
        let duck = Duck::open_in_memory().unwrap();
        let sql = format!(
            "COPY (SELECT '1' AS a UNION ALL SELECT '2') TO '{}' (FORMAT PARQUET);",
            pq.to_string_lossy().replace('\'', "''")
        );
        duck.execute_batch(&sql).unwrap();

        let rows = read_parquet_preview(
            &pq,
            10,
            &[(0, "a".to_string(), FieldDtype::Integer)],
            0,
            &[],
            &[],
            true,
        )
        .unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["a"], serde_json::json!(1));
        assert_eq!(rows[1]["a"], serde_json::json!(2));
    }
}

// ── P1: Version Profile ───────────────────────────────────────────────────────

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub struct TopValue {
    pub value: String,
    pub count: i64,
}

/// 直方图单桶：左闭右开区间 [from, to)（最大桶含端点），count 为频数。
/// 区间按 Data Wrangler 动态分桶算法的刻度取整（好读的边界值）。
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub struct HistBin {
    pub from: String,
    pub to: String,
    pub count: i64,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub struct FieldProfile {
    pub name: String,
    pub dtype: String,
    pub null_count: i64,
    pub null_ratio: f64,
    pub unique_count: i64,
    /// Numeric/date range (stored as display strings; None for other types).
    pub min: Option<String>,
    pub max: Option<String>,
    /// Top frequent values for categorical/string columns (≤5).
    pub top_values: Vec<TopValue>,
    /// 文本/JSON：最长字符串长度（字符数）。
    pub max_len: Option<i64>,
    /// 数值：均值 / 中位数 / 总体标准差 / 四分位数 Q1、Q3（真实 DuckDB 聚合）。
    pub mean: Option<f64>,
    pub median: Option<f64>,
    pub stddev: Option<f64>,
    pub q1: Option<f64>,
    pub q3: Option<f64>,
    pub sum: Option<f64>,
    /// 文本/JSON：最短 / 平均字符串长度（字符数）。
    pub min_len: Option<i64>,
    pub avg_len: Option<f64>,
    /// 数值：动态分桶直方图（Data Wrangler 算法；min==max 或不可解析时为 None）。
    pub histogram: Option<Vec<HistBin>>,
    /// 布尔：TRUE / FALSE 计数。
    pub bool_true_count: Option<i64>,
    pub bool_false_count: Option<i64>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub struct VersionProfile {
    pub version_id: String,
    pub row_count: i64,
    pub field_count: usize,
    pub fields: Vec<FieldProfile>,
    /// 一等的"结果不完整"标记（P5 统一形状）：profile 没能覆盖全部字段时非空。
    pub quality: Vec<crate::domain::query_run::QualityNote>,
}

/// Compute a bounded quality profile (row/column counts, null ratios, unique
/// counts, numeric/date ranges, top values) for a ready version's Parquet.
/// All aggregation happens in DuckDB; the result is small and bounded.
/// Per-column profile statistics.
///
/// Deliberately excludes the field NAME (that is a per-request label), so a
/// cached entry stays valid when only the name / display config changes.
#[derive(Clone, Default)]
pub struct ColumnStats {
    pub non_null: i64,
    pub unique_count: i64,
    pub min: Option<String>,
    pub max: Option<String>,
    /// numeric: [avg, median, stddev, q1, q3, sum]
    pub num: [Option<f64>; 6],
    /// text/json: [min_len, max_len, avg_len]
    pub len: [Option<f64>; 3],
    pub bool_true: Option<i64>,
    pub top_values: Vec<TopValue>,
    pub histogram: Option<Vec<HistBin>>,
}

/// In-memory per-column profile cache: `version_id|fingerprint|ordinal|dtype` →
/// stats. Safe because a `ready` DatasetVersion's parquet is immutable and the
/// dtype selects which statistics are computed; the parquet fingerprint
/// (size + mtime) guards against a re-import rewriting the same path.
pub type ProfileCache =
    std::sync::Arc<std::sync::Mutex<std::collections::HashMap<String, ColumnStats>>>;

pub fn new_profile_cache() -> ProfileCache {
    std::sync::Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()))
}

/// Cheap identity of the parquet file (size + mtime nanos).
fn parquet_fingerprint(path: &Path) -> String {
    match std::fs::metadata(path) {
        Ok(m) => {
            let t = m
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            format!("{}-{t}", m.len())
        }
        Err(_) => "none".to_string(),
    }
}

/// Compute the batched per-column statistics for `cols` = (parquet ordinal,
/// dtype). Each statistic is produced by ONE scan per family, regardless of how
/// many columns are requested:
///   Pass 1  plain aggregates (count / distinct / min / max / dtype scalars)
///   Pass 2  top-5 values          — one UNPIVOT + ROW_NUMBER
///   Pass 3  integral-only check   — one UNPIVOT + BOOL_AND
///   Pass 4  histograms            — one UNPIVOT + per-column bin params
/// (The previous implementation issued 3–4 `read_parquet` queries PER COLUMN;
/// fixed per-query overhead dominated the profile on wide tables.)
fn compute_column_stats(
    duck: &Duck,
    parquet_expr: &str,
    col_names: &[String],
    cols: &[(usize, FieldDtype)],
) -> Result<Vec<ColumnStats>, AppError> {
    let n = cols.len();
    let quoted_col = |i: usize| -> String {
        format!(
            "\"{}\"",
            col_names
                .get(i)
                .map(|s| s.replace('"', "\"\""))
                .unwrap_or_default()
        )
    };
    // Each requested column is aliased to a unique `k{j}` in the UNPIVOT passes,
    // so results map back by name without ordinal/duplicate-name ambiguity.
    let alias_expr =
        |j: usize| -> String { format!("CAST({} AS VARCHAR) AS \"k{j}\"", quoted_col(cols[j].0)) };
    let alias_expr_d =
        |j: usize| -> String { format!("CAST({} AS DOUBLE) AS \"k{j}\"", quoted_col(cols[j].0)) };

    let mut out: Vec<ColumnStats> = vec![ColumnStats::default(); n];
    if n == 0 {
        return Ok(out);
    }
    let mut all_int_vals: Vec<bool> = vec![false; n];

    // ── Pass 1: plain per-column aggregates, batched by column chunk ────────
    const CHUNK: usize = 64;
    let mut start = 0usize;
    while start < n {
        let end = (start + CHUNK).min(n);
        let span = end - start;

        // (a) non-null / distinct / min / max
        let mut exprs: Vec<String> = Vec::with_capacity(span * 4);
        for (ci, d) in &cols[start..end] {
            let col = quoted_col(*ci);
            exprs.push(format!("COUNT({col})"));
            exprs.push(format!("COUNT(DISTINCT {col})"));
            if d.is_numeric() {
                // 数值列 min/max：先在 DOUBLE 上做数值比较，再转 VARCHAR——
                // 若先转字符串再 MIN/MAX 会按字典序比较（"9.0" > "10.0"）。
                exprs.push(format!("CAST(MIN(CAST({col} AS DOUBLE)) AS VARCHAR)"));
                exprs.push(format!("CAST(MAX(CAST({col} AS DOUBLE)) AS VARCHAR)"));
            } else if d.is_temporal() {
                exprs.push(format!("MIN(CAST({col} AS VARCHAR))"));
                exprs.push(format!("MAX(CAST({col} AS VARCHAR))"));
            } else {
                exprs.push("NULL".to_string());
                exprs.push("NULL".to_string());
            }
        }
        let sql = format!("SELECT {} FROM {parquet_expr};", exprs.join(", "));
        duck.query_row(&sql, [], |r| {
            for k in 0..span {
                out[start + k].non_null = r.get::<_, i64>(k * 4)?;
                out[start + k].unique_count = r.get::<_, i64>(k * 4 + 1)?;
                out[start + k].min = r.get::<_, Option<String>>(k * 4 + 2)?;
                out[start + k].max = r.get::<_, Option<String>>(k * 4 + 3)?;
            }
            Ok(())
        })
        .map_err(|e| AppError::Internal(format!("profile query: {e}")))?;

        // (b) numeric scalars: avg / median / stddev / q1 / q3 / sum
        let num_idx: Vec<usize> = (start..end)
            .filter(|j| cols[*j].1.is_numeric())
            .collect();
        if !num_idx.is_empty() {
            let mut exprs: Vec<String> = Vec::with_capacity(num_idx.len() * 6);
            for j in &num_idx {
                let d = format!("CAST({} AS DOUBLE)", quoted_col(cols[*j].0));
                exprs.push(format!("AVG({d})"));
                exprs.push(format!("MEDIAN({d})"));
                exprs.push(format!("STDDEV_POP({d})"));
                exprs.push(format!("QUANTILE_CONT({d}, 0.25)"));
                exprs.push(format!("QUANTILE_CONT({d}, 0.75)"));
                exprs.push(format!("SUM({d})"));
            }
            let sql = format!("SELECT {} FROM {parquet_expr};", exprs.join(", "));
            duck.query_row(&sql, [], |r| {
                for (k, j) in num_idx.iter().enumerate() {
                    let mut a: [Option<f64>; 6] = [None; 6];
                    for (m, slot) in a.iter_mut().enumerate() {
                        *slot = r
                            .get::<_, Option<f64>>(k * 6 + m)?
                            .filter(|v| v.is_finite());
                    }
                    out[*j].num = a;
                }
                Ok(())
            })
            .map_err(|e| AppError::Internal(format!("profile query: {e}")))?;
        }

        // (c) text/json lengths (characters)
        let txt_idx: Vec<usize> = (start..end)
            .filter(|j| matches!(cols[*j].1, FieldDtype::String | FieldDtype::Json))
            .collect();
        if !txt_idx.is_empty() {
            let mut exprs: Vec<String> = Vec::with_capacity(txt_idx.len() * 3);
            for j in &txt_idx {
                let s = format!("LENGTH(CAST({} AS VARCHAR))", quoted_col(cols[*j].0));
                exprs.push(format!("MIN({s})"));
                exprs.push(format!("MAX({s})"));
                exprs.push(format!("AVG({s})"));
            }
            let sql = format!("SELECT {} FROM {parquet_expr};", exprs.join(", "));
            duck.query_row(&sql, [], |r| {
                for (k, j) in txt_idx.iter().enumerate() {
                    out[*j].len = [
                        r.get::<_, Option<f64>>(k * 3)?,
                        r.get::<_, Option<f64>>(k * 3 + 1)?,
                        r.get::<_, Option<f64>>(k * 3 + 2)?,
                    ];
                }
                Ok(())
            })
            .map_err(|e| AppError::Internal(format!("profile query: {e}")))?;
        }

        // (d) boolean TRUE counts
        let bool_idx: Vec<usize> = (start..end)
            .filter(|j| matches!(cols[*j].1, FieldDtype::Boolean))
            .collect();
        if !bool_idx.is_empty() {
            let exprs: Vec<String> = bool_idx
                .iter()
                .map(|j| {
                    format!(
                        "SUM(CASE WHEN {} THEN 1 ELSE 0 END)",
                        quoted_col(cols[*j].0)
                    )
                })
                .collect();
            let sql = format!("SELECT {} FROM {parquet_expr};", exprs.join(", "));
            duck.query_row(&sql, [], |r| {
                for (k, j) in bool_idx.iter().enumerate() {
                    out[*j].bool_true = r.get::<_, Option<i64>>(k)?;
                }
                Ok(())
            })
            .map_err(|e| AppError::Internal(format!("profile query: {e}")))?;
        }

        start = end;
    }

    // ── Pass 2: top-5 values for every non-numeric column, in ONE scan ──────
    let top_idx: Vec<usize> = (0..n)
        .filter(|j| !cols[*j].1.is_numeric())
        .collect();
    if !top_idx.is_empty() {
        let sel: Vec<String> = top_idx.iter().map(|j| alias_expr(*j)).collect();
        let on: Vec<String> = top_idx.iter().map(|j| format!("\"k{j}\"")).collect();
        let sql = format!(
            "SELECT col_name, value, n FROM ( \
               SELECT col_name, value, COUNT(*) AS n, \
                      ROW_NUMBER() OVER (PARTITION BY col_name ORDER BY COUNT(*) DESC) AS rn \
               FROM (UNPIVOT (SELECT {sel} FROM {parquet_expr}) ON {on} \
                     INTO NAME col_name VALUE value) \
               WHERE value IS NOT NULL GROUP BY col_name, value \
             ) t WHERE rn <= 5;",
            sel = sel.join(", "),
            on = on.join(", ")
        );
        if let Ok(mut stmt) = duck.prepare(&sql) {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                ))
            }) {
                let mut by_alias: std::collections::HashMap<String, usize> =
                    std::collections::HashMap::new();
                for j in &top_idx {
                    by_alias.insert(format!("k{j}"), *j);
                }
                for row in rows.flatten() {
                    if let Some(&j) = by_alias.get(&row.0) {
                        out[j].top_values.push(TopValue {
                            value: row.1,
                            count: row.2,
                        });
                    }
                }
            }
        }
    }

    // ── Pass 3: integral-only check for float/decimal columns with few uniques ──
    // (drives "one bin per distinct value" instead of range bins)
    let check_idx: Vec<usize> = (0..n)
        .filter(|j| {
            let d = &cols[*j].1;
            d.is_numeric()
                && *d != FieldDtype::Integer
                && (out[*j].unique_count as f64) <= 20.0
        })
        .collect();
    if !check_idx.is_empty() {
        let sel: Vec<String> = check_idx.iter().map(|j| alias_expr_d(*j)).collect();
        let on: Vec<String> = check_idx.iter().map(|j| format!("\"k{j}\"")).collect();
        let sql = format!(
            "SELECT col_name, COALESCE(BOOL_AND(value = FLOOR(value)), FALSE) \
             FROM (UNPIVOT (SELECT {sel} FROM {parquet_expr}) ON {on} \
                   INTO NAME col_name VALUE value) \
             WHERE value IS NOT NULL GROUP BY col_name;",
            sel = sel.join(", "),
            on = on.join(", ")
        );
        if let Ok(mut stmt) = duck.prepare(&sql) {
            if let Ok(rows) =
                stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)))
            {
                let mut by_alias: std::collections::HashMap<String, usize> =
                    std::collections::HashMap::new();
                for j in &check_idx {
                    by_alias.insert(format!("k{j}"), *j);
                }
                for row in rows.flatten() {
                    if let Some(&j) = by_alias.get(&row.0) {
                        all_int_vals[j] = row.1;
                    }
                }
            }
        }
    }

    // ── Pass 4: histograms for all numeric columns, in ONE scan ─────────────
    // Bin geometry is decided in Rust (Data Wrangler style), then injected per
    // column so a single UNPIVOT + GROUP BY produces every bin.
    let mut hist_planned: Vec<(usize, f64, f64, i64, bool)> = Vec::new(); // (j, min_bin, bin_width, num_bins, is_range)
    for j in 0..n {
        if !&cols[j].1.is_numeric() {
            continue;
        }
        let (Some(min_s), Some(max_s)) = (out[j].min.as_deref(), out[j].max.as_deref()) else {
            continue;
        };
        let (Ok(min_v), Ok(max_v)) = (min_s.parse::<f64>(), max_s.parse::<f64>()) else {
            continue;
        };
        if !min_v.is_finite() || !max_v.is_finite() || (max_v - min_v).abs() <= 1e-12 {
            continue;
        }
        const MAX_BINS: f64 = 20.0;
        let bin_span = max_v - min_v + 1.0;
        let integer_like = cols[j].1 == FieldDtype::Integer;
        let all_int = integer_like || all_int_vals[j];
        let is_range = !(bin_span <= MAX_BINS && all_int);
        let (bin_width, num_bins, min_bin) = if !is_range {
            // 每唯一值一桶：bin_width=1，从 min 向下取整。
            (1.0, bin_span.ceil() as i64, min_v.floor())
        } else {
            let log_scale = ((bin_span / MAX_BINS).log10()).floor();
            let scale = 10f64.powf(log_scale);
            let bin_size = ((max_v - min_v) / (scale * MAX_BINS)).ceil();
            let bin_width = scale * bin_size;
            let max_bin = bin_width * (max_v / bin_width).ceil();
            let min_bin = bin_width * (min_v / bin_width).floor();
            let num_bins = ((max_bin - min_bin) / bin_width).round() as i64 + 1;
            (bin_width, num_bins, min_bin)
        };
        if num_bins >= 1 {
            hist_planned.push((j, min_bin, bin_width, num_bins, is_range));
        }
    }
    if !hist_planned.is_empty() {
        let sel: Vec<String> = hist_planned
            .iter()
            .map(|(j, ..)| alias_expr_d(*j))
            .collect();
        let on: Vec<String> = hist_planned
            .iter()
            .map(|(j, ..)| format!("\"k{j}\""))
            .collect();
        let values: Vec<String> = hist_planned
            .iter()
            .map(|(j, min_bin, bw, nb, _)| format!("('k{j}', {min_bin}, {bw}, {nb})"))
            .collect();
        let sql = format!(
            "WITH params(col_name, min_bin, bin_width, num_bins) AS (VALUES {values}), \
             unp AS (SELECT col_name, value AS v FROM (UNPIVOT (SELECT {sel} FROM {parquet_expr}) \
                     ON {on} INTO NAME col_name VALUE value) WHERE value IS NOT NULL) \
             SELECT u.col_name, \
                    LEAST(CAST(FLOOR((u.v - p.min_bin) / p.bin_width) AS BIGINT), p.num_bins - 1) AS b, \
                    COUNT(*) AS n \
             FROM unp u JOIN params p ON u.col_name = p.col_name \
             GROUP BY u.col_name, b;",
            values = values.join(", "),
            sel = sel.join(", "),
            on = on.join(", ")
        );
        let mut plan_by_alias: std::collections::HashMap<String, usize> =
            std::collections::HashMap::new();
        for (pi, (j, ..)) in hist_planned.iter().enumerate() {
            plan_by_alias.insert(format!("k{j}"), pi);
        }
        let mut bins: Vec<Vec<i64>> = hist_planned
            .iter()
            .map(|(_, _, _, nb, _)| vec![0i64; *nb as usize])
            .collect();
        if let Ok(mut stmt) = duck.prepare(&sql) {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(2)?,
                ))
            }) {
                for row in rows.flatten() {
                    if let Some(&pi) = plan_by_alias.get(&row.0) {
                        let nb = hist_planned[pi].3;
                        if (0..nb).contains(&row.1) {
                            bins[pi][row.1 as usize] = row.2;
                        }
                    }
                }
            }
        }
        for (pi, (j, min_bin, bin_width, num_bins, is_range)) in hist_planned.iter().enumerate() {
            let counts = std::mem::take(&mut bins[pi]);
            let fmt = |v: f64| -> String {
                if v.fract().abs() < 1e-9 {
                    format!("{}", v as i64)
                } else {
                    format!("{v:.6}")
                        .trim_end_matches('0')
                        .trim_end_matches('.')
                        .to_string()
                }
            };
            let hist: Vec<HistBin> = counts
                .into_iter()
                .enumerate()
                .map(|(i, c)| {
                    // 每值一桶（id 1-10 → 10 桶）时桶为单值（from = to = 值，
                    // Data Wrangler 同款）；范围分桶保持左闭右开 [from, to)。
                    let from = fmt(*min_bin + *bin_width * i as f64);
                    HistBin {
                        from: from.clone(),
                        to: if !*is_range {
                            from
                        } else {
                            fmt(*min_bin + *bin_width * (i + 1) as f64)
                        },
                        count: c,
                    }
                })
                .collect();
            let _ = num_bins;
            out[*j].histogram = Some(hist);
        }
    }

    Ok(out)
}

/// Compute a bounded quality profile for a ready version (no cross-request
/// cache — used by tests and one-shot callers).
pub fn profile_parquet(
    parquet_path: &Path,
    version_id: &str,
    visible_fields: &[(u32, String, FieldDtype)],
) -> Result<VersionProfile, AppError> {
    profile_parquet_cached(
        parquet_path,
        version_id,
        visible_fields,
        &new_profile_cache(),
    )
}

/// Cache-aware profile: per-column statistics are memoised in `cache` keyed by
/// `version|fingerprint|ordinal|dtype`, so editing ONE field (which bumps the
/// frontend's schemaVersion and re-requests the profile) only recomputes that
/// column instead of the whole table.
pub fn profile_parquet_cached(
    parquet_path: &Path,
    version_id: &str,
    visible_fields: &[(u32, String, FieldDtype)],
    cache: &ProfileCache,
) -> Result<VersionProfile, AppError> {
    if !parquet_path.exists() {
        return Err(AppError::NotFound("parquet file not found".into()));
    }
    let escaped = parquet_path
        .to_string_lossy()
        .replace('\\', "/")
        .replace('\'', "''");
    let duck =
        Duck::open_in_memory().map_err(|e| AppError::Internal(format!("duckdb open: {e}")))?;
    let parquet_expr = format!("read_parquet('{escaped}')");
    let schema_raw = infer_schema(&duck, &parquet_expr)?;
    let col_names: Vec<String> = schema_raw.iter().map(|(n, _, _)| n.clone()).collect();

    // 缺列的字段名先收集，最后统一包成一条 QualityNote（P5 的统一形状）。
    let mut missing_fields: Vec<String> = Vec::new();
    // Fields actually present in the parquet (by ordinal), paired with the
    // CURRENT field name/dtype (which the user may have edited).
    let mut present: Vec<(usize, String, FieldDtype)> = Vec::new();
    for (ordinal, name, dtype) in visible_fields {
        let i = *ordinal as usize;
        if i >= col_names.len() {
            missing_fields.push(name.clone());
            continue;
        }
        present.push((i, name.clone(), dtype.clone()));
    }
    let n = present.len();

    // 1) Split cache hits from misses.
    let fp = parquet_fingerprint(parquet_path);
    let keys: Vec<String> = (0..n)
        .map(|j| {
            format!(
                "{version_id}|{fp}|{}|{}",
                present[j].0,
                present[j].2.as_str()
            )
        })
        .collect();
    let mut stats: Vec<Option<ColumnStats>> = vec![None; n];
    let mut miss_idx: Vec<usize> = Vec::new();
    {
        let guard = cache
            .lock()
            .map_err(|_| AppError::Internal("profile cache poisoned".into()))?;
        for j in 0..n {
            match guard.get(&keys[j]) {
                Some(s) => stats[j] = Some(s.clone()),
                None => miss_idx.push(j),
            }
        }
    }

    // 2) Compute the misses in one batched pass, then memoise them.
    if !miss_idx.is_empty() {
        let miss_cols: Vec<(usize, FieldDtype)> = miss_idx
            .iter()
            .map(|j| (present[*j].0, present[*j].2.clone()))
            .collect();
        let computed = compute_column_stats(&duck, &parquet_expr, &col_names, &miss_cols)?;
        if let Ok(mut guard) = cache.lock() {
            // Bound the cache; entries are per (version, column, dtype).
            if guard.len() > 50_000 {
                guard.clear();
            }
            for (k, j) in miss_idx.iter().enumerate() {
                guard.insert(keys[*j].clone(), computed[k].clone());
            }
        }
        for (k, j) in miss_idx.iter().enumerate() {
            stats[*j] = Some(computed[k].clone());
        }
    }

    // 3) Row count (parquet footer, no scan) + assemble.
    let row_count: i64 = duck
        .query_row(&format!("SELECT COUNT(*) FROM {parquet_expr};"), [], |r| {
            r.get::<_, i64>(0)
        })
        .unwrap_or(0);

    let mut fields: Vec<FieldProfile> = Vec::with_capacity(n);
    for j in 0..n {
        let (_, name, dtype) = &present[j];
        let s = stats[j].take().unwrap_or_default();
        let non_null = s.non_null;
        let null_count = (row_count - non_null).max(0);
        let null_ratio = if row_count > 0 {
            null_count as f64 / row_count as f64
        } else {
            0.0
        };
        let (bool_true_count, bool_false_count) = match s.bool_true {
            Some(t) => (Some(t), Some(non_null.saturating_sub(t))),
            None => (None, None),
        };
        fields.push(FieldProfile {
            name: name.clone(),
            dtype: dtype.as_str().to_string(),
            null_count,
            null_ratio,
            unique_count: s.unique_count,
            min: s.min.filter(|x| !x.is_empty()),
            max: s.max.filter(|x| !x.is_empty()),
            top_values: s.top_values,
            max_len: s.len[1].map(|v| v as i64),
            min_len: s.len[0].map(|v| v as i64),
            avg_len: s.len[2],
            mean: s.num[0],
            median: s.num[1],
            stddev: s.num[2],
            q1: s.num[3],
            q3: s.num[4],
            sum: s.num[5],
            histogram: s.histogram,
            bool_true_count,
            bool_false_count,
        });
    }

    // 缺列 → 一条 quality 说明（不是一堆散落的字符串）。字段齐全时这里是空的。
    let quality = if missing_fields.is_empty() {
        Vec::new()
    } else {
        vec![crate::domain::query_run::QualityNote::profile_incomplete(
            &missing_fields,
        )]
    };

    Ok(VersionProfile {
        version_id: version_id.to_string(),
        row_count,
        field_count: fields.len(),
        fields,
        quality,
    })
}

#[cfg(test)]
mod profile_tests {
    use super::*;
    use crate::services::table_ingest::{import_table, TableSource};
    use std::io::Write;

    /// 导入一个 CSV 并返回可见字段（ordinal/name/dtype）与 parquet 路径。
    fn import_fixture(
        content: &str,
    ) -> (
        Vec<(u32, String, FieldDtype)>,
        std::path::PathBuf,
        tempfile::TempDir,
    ) {
        let mut f = tempfile::NamedTempFile::with_suffix(".csv").unwrap();
        f.write_all(content.as_bytes()).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let result = import_table(
            &TableSource::File(f.path().to_path_buf()),
            &crate::domain::import_config::ImportConfig::default(),
            "pv-1",
            dir.path(),
            |_, _, _| {},
            || false,
        )
        .unwrap();
        let fields: Vec<(u32, String, FieldDtype)> = result
            .fields
            .iter()
            .map(|fd| (fd.ordinal, fd.name.clone(), fd.dtype.clone()))
            .collect();
        let parquet = dir.path().join("data_pv-1.parquet");
        (fields, parquet, dir)
    }

    #[test]
    fn profile_reports_nulls_uniques_ranges_and_top_values() {
        let (fields, parquet, _dir) = import_fixture(
            "id,amount,city,date_col\n\
             1,10.5,北京,2026-01-01\n\
             2,20.0,上海,2026-01-02\n\
             3,,北京,2026-01-03\n\
             4,40.25,广州,\n",
        );
        let prof = profile_parquet(&parquet, "pv-1", &fields).unwrap();

        assert_eq!(prof.row_count, 4);
        assert_eq!(prof.field_count, 4);

        let by_name = |n: &str| prof.fields.iter().find(|f| f.name == n).unwrap();

        // amount：1 空 → null_ratio 0.25；范围 10.5..40.25
        let amount = by_name("amount");
        assert_eq!(amount.null_count, 1);
        assert!((amount.null_ratio - 0.25).abs() < 1e-9);
        assert_eq!(amount.min.as_deref(), Some("10.5"));
        assert_eq!(amount.max.as_deref(), Some("40.25"));
        assert_eq!(amount.unique_count, 3); // NULL 不计入 DISTINCT

        // city：无空、3 唯一、高频值 北京(2)
        let city = by_name("city");
        assert_eq!(city.null_count, 0);
        assert_eq!(city.unique_count, 3);
        assert_eq!(city.top_values.len(), 3);
        assert_eq!(city.top_values[0].value, "北京");
        assert_eq!(city.top_values[0].count, 2);

        // date_col：日期列给字符串范围（ISO 排序正确）
        let date = by_name("date_col");
        assert_eq!(date.null_count, 1);
        assert_eq!(date.min.as_deref(), Some("2026-01-01"));
        assert_eq!(date.max.as_deref(), Some("2026-01-03"));
    }

    #[test]
    fn profile_reports_text_len_numeric_stats_histogram_and_bool_ratio() {
        let (fields, parquet, _dir) = import_fixture(
            "name,score,ok\n\
             华东,10,true\n\
             华北地区,20,false\n\
             华南,30,true\n\
             西南地区,40,true\n\
             东北,50,false\n",
        );
        let prof = profile_parquet(&parquet, "pv-1", &fields).unwrap();
        let by_name = |n: &str| prof.fields.iter().find(|f| f.name == n).unwrap();

        // 文本：最长/最短/平均长度（字符数）
        let name = by_name("name");
        assert_eq!(name.max_len, Some(4)); // "华北地区"/"西南地区" = 4 字符
        assert_eq!(name.min_len, Some(2)); // "华东"/"华南"/"东北" = 2 字符
        assert!(name.avg_len.unwrap() > 2.0 && name.avg_len.unwrap() < 4.0);
        assert_eq!(name.top_values.len(), 5);

        // 数值：均值/中位数/标准差 + 7 桶直方图
        let score = by_name("score");
        let mean = score.mean.expect("mean");
        assert!((mean - 30.0).abs() < 1e-9);
        assert_eq!(score.median, Some(30.0));
        let sd = score.stddev.expect("stddev");
        assert!((sd - 10.0 * 2f64.sqrt()).abs() < 1e-9); // 总体标准差
                                                         // 分位数：[10,20,30,40,50] → Q1=20, Q3=40
        assert_eq!(score.q1, Some(20.0));
        assert_eq!(score.q3, Some(40.0));
        assert_eq!(score.sum, Some(150.0)); // 10+20+30+40+50
                                            // 直方图：Data Wrangler 动态分桶。score 列 [10,20,30,40,50]（decimal，
                                            // 唯一值 5 ≤20 且全为整数，但值域 41 > 20）→ 范围分桶：
                                            // span=41 → log_scale=floor(log10(41/20))=0 → scale=1 → bin_size=ceil(40/20)=2
                                            // → bin_width=2，min_bin=10，max_bin=50 → 21 桶 [10,12)..[48,50),[50,52)
                                            // → 10→桶0, 20→桶5, 30→桶10, 40→桶15, 50→桶20
        let hist = score.histogram.as_ref().expect("histogram");
        assert_eq!(hist.len(), 21);
        assert_eq!(hist.iter().map(|b| b.count).sum::<i64>(), 5);
        assert_eq!(hist[0].from, "10");
        assert_eq!(hist[20].to, "52");
        assert_eq!(hist[0].count, 1);
        assert_eq!(hist[5].count, 1);
        assert_eq!(hist[20].count, 1);
        assert_eq!(score.bool_true_count, None);

        // 布尔：TRUE/FALSE 计数 + top_values（非数值列也产出）
        let ok = by_name("ok");
        assert_eq!(ok.bool_true_count, Some(3));
        assert_eq!(ok.bool_false_count, Some(2));
        assert!(ok.histogram.is_none());
        assert_eq!(ok.max_len, None);
        assert_eq!(ok.top_values.len(), 2); // true / false
    }

    #[test]
    fn profile_integer_id_column_uses_single_value_bins() {
        // Data Wrangler 对齐：整数 id 1-10 → 每值一桶（10 桶、单值标签），
        // 而非 9 段区间 [1,2)..[9,10)。
        let (fields, parquet, _dir) = import_fixture("id\n1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n");
        let prof = profile_parquet(&parquet, "pv-1", &fields).unwrap();
        let id = prof.fields.iter().find(|f| f.name == "id").unwrap();
        let hist = id.histogram.as_ref().expect("histogram");
        assert_eq!(hist.len(), 10);
        assert_eq!(hist.iter().map(|b| b.count).sum::<i64>(), 10);
        for (i, b) in hist.iter().enumerate() {
            // 单值桶：from == to == 值本身
            assert_eq!(b.from, b.to, "桶 {i} 应为单值");
            assert_eq!(b.from, format!("{}", i + 1));
            assert_eq!(b.count, 1);
        }
    }

    #[test]
    fn profile_all_null_column_ratio_is_one() {
        let (fields, parquet, _dir) = import_fixture("a,b\n1,\n2,\n3,\n");
        let prof = profile_parquet(&parquet, "pv-1", &fields).unwrap();
        let b = prof.fields.iter().find(|f| f.name == "b").unwrap();
        assert_eq!(b.null_count, 3);
        assert!((b.null_ratio - 1.0).abs() < 1e-9);
        assert_eq!(b.unique_count, 0);
    }

    #[test]
    fn cached_profile_matches_uncached_and_only_adds_changed_column() {
        let (fields, parquet, _dir) =
            import_fixture("id,name,score\n1,Alice,9.5\n2,Bob,8.0\n3,Carol,7.5\n");
        let cache = new_profile_cache();

        // Cold: 3 columns computed and memoised.
        let cold = profile_parquet_cached(&parquet, "pv-1", &fields, &cache).unwrap();
        assert_eq!(cache.lock().unwrap().len(), 3);
        assert_eq!(cold.fields.len(), 3);

        // Warm (same schema): all hits, identical numbers.
        let warm = profile_parquet_cached(&parquet, "pv-1", &fields, &cache).unwrap();
        assert_eq!(cache.lock().unwrap().len(), 3);
        for (a, b) in cold.fields.iter().zip(warm.fields.iter()) {
            assert_eq!((&a.name, a.unique_count), (&b.name, b.unique_count));
            assert_eq!(
                a.histogram.as_ref().map(|h| h.len()),
                b.histogram.as_ref().map(|h| h.len())
            );
        }

        // Change ONE dtype (numeric → string): only that column is recomputed.
        let mut changed = fields.clone();
        for f in changed.iter_mut() {
            if f.1 == "score" {
                f.2 = FieldDtype::String;
            }
        }
        let after = profile_parquet_cached(&parquet, "pv-1", &changed, &cache).unwrap();
        assert_eq!(cache.lock().unwrap().len(), 4); // +1 key for (score, string)

        // Warm result must equal a fully cold computation of the same schema.
        let ref_cold = profile_parquet(&parquet, "pv-1", &changed).unwrap();
        let got = after.fields.iter().find(|f| f.name == "score").unwrap();
        let want = ref_cold.fields.iter().find(|f| f.name == "score").unwrap();
        assert!(got.histogram.is_none()); // string → no histogram
        assert_eq!(got.unique_count, want.unique_count);
        assert_eq!(got.min_len, want.min_len);
        assert_eq!(got.max_len, want.max_len);
        assert_eq!(got.avg_len, want.avg_len);
        assert_eq!(got.top_values.len(), want.top_values.len());
        // untouched columns still match the original computation
        assert_eq!(
            after
                .fields
                .iter()
                .find(|f| f.name == "id")
                .unwrap()
                .unique_count,
            cold.fields
                .iter()
                .find(|f| f.name == "id")
                .unwrap()
                .unique_count
        );
    }
}
#[cfg(test)]
mod preview_page_tests {
    use super::*;
    use crate::services::table_ingest::{import_table, TableSource};
    use std::io::Write;

    fn fixture() -> (
        std::path::PathBuf,
        Vec<(u32, String, FieldDtype)>,
        tempfile::TempDir,
    ) {
        let mut f = tempfile::NamedTempFile::with_suffix(".csv").unwrap();
        f.write_all(b"id,name,score\n1,Alice,9.5\n2,Bob,8.0\n3,Carol,7.5\n4,Dave,6.0\n")
            .unwrap();
        let dir = tempfile::tempdir().unwrap();
        let result = import_table(
            &TableSource::File(f.path().to_path_buf()),
            &crate::domain::import_config::ImportConfig::default(),
            "pp-1",
            dir.path(),
            |_, _, _| {},
            || false,
        )
        .unwrap();
        let fields: Vec<(u32, String, FieldDtype)> = result
            .fields
            .iter()
            .map(|fd| (fd.ordinal, fd.name.clone(), fd.dtype.clone()))
            .collect();
        (dir.path().join("data_pp-1.parquet"), fields, dir)
    }

    fn col(rows: &[serde_json::Value], name: &str) -> Vec<String> {
        rows.iter()
            .filter_map(|r| r.get(name).and_then(|v| v.as_str()).map(|s| s.to_string()))
            .collect()
    }

    /// 快速构造单条件筛选器组。
    fn fg(col: &str, op: &str, val: &str) -> FilterGroup {
        FilterGroup {
            column: col.to_string(),
            logic: None,
            conditions: vec![fcond(op, val, None)],
        }
    }

    /// 快速构造组内条件。
    fn fcond(op: &str, val: &str, logic: Option<&str>) -> FilterCond {
        FilterCond {
            op: op.to_string(),
            value: val.to_string(),
            logic: logic.map(|s| s.to_string()),
            case_sensitive: false,
        }
    }

    /// 区分大小写的组内条件。
    fn fcond_cs(op: &str, val: &str) -> FilterCond {
        FilterCond {
            op: op.to_string(),
            value: val.to_string(),
            logic: None,
            case_sensitive: true,
        }
    }

    #[test]
    fn pagination_offset_and_limit() {
        let (pq, fields, _d) = fixture();
        let page2 = read_parquet_preview(&pq, 2, &fields, 2, &[], &[], true).unwrap();
        assert_eq!(page2.len(), 2);
        assert_eq!(
            col(&page2, "name"),
            vec!["Carol".to_string(), "Dave".to_string()]
        );
    }

    #[test]
    fn sort_by_field_asc_desc() {
        let (pq, fields, _d) = fixture();
        let asc = read_parquet_preview(&pq, 10, &fields, 0, &[("score", "asc", false)], &[], true)
            .unwrap();
        assert_eq!(col(&asc, "name"), vec!["Dave", "Carol", "Bob", "Alice"]);
        let desc =
            read_parquet_preview(&pq, 10, &fields, 0, &[("score", "desc", false)], &[], true)
                .unwrap();
        assert_eq!(col(&desc, "name"), vec!["Alice", "Bob", "Carol", "Dave"]);
    }

    #[test]
    fn filter_uses_contains_match() {
        let (pq, fields, _d) = fixture();
        let rows = read_parquet_preview(
            &pq,
            10,
            &fields,
            0,
            &[],
            &[fg("name", "contains", "o")],
            true,
        )
        .unwrap();
        assert_eq!(col(&rows, "name"), vec!["Bob", "Carol"]);
    }

    #[test]
    fn filter_ops_notcontains_equals_empty() {
        let (pq, fields, _d) = fixture();
        // notcontains: 排除含 "o" 的
        let rows = read_parquet_preview(
            &pq,
            10,
            &fields,
            0,
            &[],
            &[fg("name", "notcontains", "o")],
            true,
        )
        .unwrap();
        assert_eq!(col(&rows, "name"), vec!["Alice", "Dave"]);
        // equals: 精确匹配
        let rows = read_parquet_preview(
            &pq,
            10,
            &fields,
            0,
            &[],
            &[fg("name", "equals", "Bob")],
            true,
        )
        .unwrap();
        assert_eq!(col(&rows, "name"), vec!["Bob"]);
        // empty: 空/NULL（fixture 无空值 → 0 行）
        let rows = read_parquet_preview(&pq, 10, &fields, 0, &[], &[fg("name", "empty", "")], true)
            .unwrap();
        assert_eq!(rows.len(), 0);
    }

    #[test]
    fn text_ops_on_numeric_columns_work() {
        // 数值列（id: BIGINT）对文本操作符：LIKE/相等需先 CAST 成 VARCHAR，
        // 否则 DuckDB Binder 报 '~~(BIGINT, VARCHAR)' 不匹配。
        let (pq, fields, _d) = fixture();
        let rows =
            read_parquet_preview(&pq, 10, &fields, 0, &[], &[fg("id", "contains", "2")], true)
                .unwrap();
        assert_eq!(col(&rows, "name"), vec!["Bob"]); // id=2 含 "2"
        let rows = read_parquet_preview(&pq, 10, &fields, 0, &[], &[fg("id", "equals", "3")], true)
            .unwrap();
        assert_eq!(col(&rows, "name"), vec!["Carol"]);
        // 小数列同样可用文本操作符（9.5/8.0/7.5/6.0 中不含 "0" 的是 9.5、7.5）
        assert_eq!(
            count_preview_rows(&pq, &fields, &[fg("score", "notcontains", "0")], true).unwrap(),
            2,
        );
    }

    #[test]
    fn unknown_sort_filter_fields_are_ignored_not_rejected() {
        // 字段被隐藏/重命名后，旧排序/筛选条件指向的列可能已不存在——
        // 此时应忽略该条件（返回全部行/未排序），而不是整页报错。
        let (pq, fields, _d) = fixture();
        let rows = read_parquet_preview(&pq, 10, &fields, 0, &[("nope", "asc", false)], &[], true)
            .unwrap();
        assert_eq!(rows.len(), 4, "unknown sort column is ignored");
        let rows = read_parquet_preview(
            &pq,
            10,
            &fields,
            0,
            &[],
            &[fg("nope", "contains", "o")],
            true,
        )
        .unwrap();
        assert_eq!(rows.len(), 4, "unknown filter column is ignored");
        assert_eq!(
            count_preview_rows(&pq, &fields, &[fg("nope", "contains", "o")], true).unwrap(),
            4,
            "unknown filter column in count returns the unfiltered total"
        );
    }
    #[test]
    fn preview_advanced_filter_ops_and_multi_sort() {
        let (pq, fields, _d) = fixture();
        let rows = read_parquet_preview(
            &pq,
            10,
            &fields,
            0,
            &[],
            &[fg("score", "greater", "8")],
            true,
        )
        .unwrap();
        assert_eq!(col(&rows, "name"), vec!["Alice"]);
        let rows = read_parquet_preview(
            &pq,
            10,
            &fields,
            0,
            &[],
            &[fg("name", "startswith", "A")],
            true,
        )
        .unwrap();
        assert_eq!(col(&rows, "name"), vec!["Alice"]);
        let rows = read_parquet_preview(
            &pq,
            10,
            &fields,
            0,
            &[],
            &[fg("name", "endswith", "e")],
            true,
        )
        .unwrap();
        assert_eq!(col(&rows, "name"), vec!["Alice", "Dave"]);
        let rows = read_parquet_preview(
            &pq,
            10,
            &fields,
            0,
            &[],
            &[fg("score", "between", "7,8.5")],
            true,
        )
        .unwrap();
        assert_eq!(col(&rows, "name"), vec!["Bob", "Carol"]);
        let rows = read_parquet_preview(&pq, 10, &fields, 0, &[], &[fg("id", "missing", "")], true)
            .unwrap();
        assert_eq!(rows.len(), 0);
        let rows = read_parquet_preview(&pq, 10, &fields, 0, &[], &[fg("id", "less", "2")], false)
            .unwrap();
        assert_eq!(col(&rows, "name"), vec!["Bob", "Carol", "Dave"]);
        let rows = read_parquet_preview(&pq, 10, &fields, 0, &[("score", "desc", true)], &[], true)
            .unwrap();
        assert_eq!(col(&rows, "name"), vec!["Alice", "Bob", "Carol", "Dave"]);
        // 文本列用数值操作符 → 被忽略（不报 CAST 空串错误），返回全部行
        let rows = read_parquet_preview(
            &pq,
            10,
            &fields,
            0,
            &[],
            &[fg("name", "greater", "x")],
            true,
        )
        .unwrap();
        assert_eq!(rows.len(), 4, "numeric op on text column is ignored");
    }

    #[test]
    fn filter_groups_combine_with_and_or() {
        let (pq, fields, _d) = fixture();
        // 组间 AND：G1(name 以 A 开头) AND G2(name 以 e 结尾) → Alice
        let groups = vec![
            FilterGroup {
                column: "name".into(),
                logic: None,
                conditions: vec![fcond("startswith", "A", None)],
            },
            FilterGroup {
                column: "name".into(),
                logic: None,
                conditions: vec![fcond("endswith", "e", None)],
            },
        ];
        let rows = read_parquet_preview(&pq, 10, &fields, 0, &[], &groups, true).unwrap();
        assert_eq!(col(&rows, "name"), vec!["Alice"]);

        // 组间 OR：G1(name 以 A 开头) OR G2(score < 7) → Alice, Dave
        let groups = vec![
            FilterGroup {
                column: "name".into(),
                logic: None,
                conditions: vec![fcond("startswith", "A", None)],
            },
            FilterGroup {
                column: "score".into(),
                logic: Some("or".into()),
                conditions: vec![fcond("less", "7", None)],
            },
        ];
        let rows = read_parquet_preview(&pq, 10, &fields, 0, &[], &groups, true).unwrap();
        assert_eq!(col(&rows, "name"), vec!["Alice", "Dave"]);

        // 组内 OR：name 包含 o OR name 等于 Dave → Bob, Carol, Dave
        let groups = vec![FilterGroup {
            column: "name".into(),
            logic: None,
            conditions: vec![
                fcond("contains", "o", None),
                fcond("equals", "Dave", Some("or")),
            ],
        }];
        let rows = read_parquet_preview(&pq, 10, &fields, 0, &[], &groups, true).unwrap();
        assert_eq!(col(&rows, "name"), vec!["Bob", "Carol", "Dave"]);
    }

    #[test]
    fn filter_contains_case_sensitivity() {
        let (pq, fields, _d) = fixture();
        // 默认不区分大小写（ILIKE）：contains "A" 匹配任意 a/A → Alice, Carol, Dave
        let groups = vec![FilterGroup {
            column: "name".into(),
            logic: None,
            conditions: vec![fcond("contains", "A", None)],
        }];
        let rows = read_parquet_preview(&pq, 10, &fields, 0, &[], &groups, true).unwrap();
        assert_eq!(col(&rows, "name"), vec!["Alice", "Carol", "Dave"]);

        // 区分大小写（LIKE）：contains "A" 只匹配大写 A → Alice
        let groups = vec![FilterGroup {
            column: "name".into(),
            logic: None,
            conditions: vec![fcond_cs("contains", "A")],
        }];
        let rows = read_parquet_preview(&pq, 10, &fields, 0, &[], &groups, true).unwrap();
        assert_eq!(col(&rows, "name"), vec!["Alice"]);
    }
}

/// 预览同款 filter 条件下的总行数（分页控件显示总数）。
pub fn count_preview_rows(
    parquet_path: &Path,
    visible_fields: &[(u32, String, FieldDtype)],
    filters: &[FilterGroup],
    keep_matching: bool,
) -> Result<i64, AppError> {
    if !parquet_path.exists() {
        return Err(AppError::NotFound("parquet file not found".into()));
    }
    let escaped = parquet_path
        .to_string_lossy()
        .replace('\\', "/")
        .replace('\'', "''");
    let duck =
        Duck::open_in_memory().map_err(|e| AppError::Internal(format!("duckdb open: {e}")))?;
    let parquet_expr = format!("read_parquet('{escaped}')");
    let schema_raw = infer_schema(&duck, &parquet_expr)?;
    let col_names: Vec<String> = schema_raw.iter().map(|(n, _, _)| n.clone()).collect();

    // 可见字段名 → 引号原始列（与 read_parquet_preview 一致）。
    let field_to_col = |field_name: &str| -> Result<String, AppError> {
        let ord = visible_fields
            .iter()
            .find(|(_, n, _)| n == field_name)
            .map(|(o, _, _)| *o as usize)
            .ok_or_else(|| AppError::InvalidInput(format!("未知字段：{field_name}")))?;
        col_names
            .get(ord)
            .map(|n| format!("\"{}\"", n.replace('"', "\"\"")))
            .ok_or_else(|| AppError::InvalidInput(format!("字段越界：{field_name}")))
    };

    let (where_clause, owned) =
        build_filter_where(filters, keep_matching, visible_fields, &field_to_col);
    let sql = format!("SELECT COUNT(*) FROM {parquet_expr}{where_clause};");
    let params: Vec<&dyn duckdb::ToSql> = owned.iter().map(|s| s as &dyn duckdb::ToSql).collect();
    duck.query_row(&sql, params.as_slice(), |r| r.get(0))
        .map_err(|e| AppError::Internal(format!("count rows: {e}")))
}

#[cfg(test)]
mod preview_sort_cast_tests {
    use super::*;
    use crate::services::table_ingest::{import_table, TableSource};
    use std::io::Write;

    #[test]
    fn sort_uses_current_dtype_not_original_parquet_type() {
        // CSV 的 `v` 列是文本（含非数字才推断 string），但按 integer 展示 →
        // 排序必须用 cast 后的数值序（2, 9, 10），而不是原始字符串字典序（10, 2, 9）。
        let mut f = tempfile::NamedTempFile::with_suffix(".csv").unwrap();
        f.write_all(b"v\n9\n10\n2\nx\n").unwrap();
        let dir = tempfile::tempdir().unwrap();
        import_table(
            &TableSource::File(f.path().to_path_buf()),
            &crate::domain::import_config::ImportConfig::default(),
            "sc-1",
            dir.path(),
            |_, _, _| {},
            || false,
        )
        .unwrap();
        let pq = dir.path().join("data_sc-1.parquet");
        // 声明 dtype = Integer（与 parquet 原始 string 不同，触发 cast 路径）。
        let fields = vec![(0u32, "v".to_string(), FieldDtype::Integer)];
        let rows =
            read_parquet_preview(&pq, 10, &fields, 0, &[("v", "asc", false)], &[], true).unwrap();
        // TRY_CAST AS BIGINT → JSON 数字（'x' → NULL 被排除）。
        let vals: Vec<i64> = rows
            .iter()
            .filter_map(|r| r.get("v").and_then(|x| x.as_i64()))
            .collect();
        assert_eq!(vals, vec![2, 9, 10], "sorted numerically after cast");
    }
}

#[cfg(test)]
mod temporal_serialize_tests {
    use super::*;
    use crate::services::table_ingest::{import_table, TableSource};
    use std::io::Write;

    #[test]
    fn preview_serializes_date_time_timestamp_as_iso_strings() {
        // 历史 bug：DuckDB 的 DATE/TIMESTAMP 被序列化成原始数字（天数/微秒），
        // 预览显示 `1787153424000000`。导入本身没问题，是序列化层的问题。
        let mut f = tempfile::NamedTempFile::with_suffix(".csv").unwrap();
        f.write_all(
            "d,t,ts\n2026-08-19,15:30:24,2026-08-19 15:30:24\n2026-08-20,08:05:00,2026-08-20 08:05:00\n"
                .as_bytes(),
        )
        .unwrap();
        let dir = tempfile::tempdir().unwrap();
        let result = import_table(
            &TableSource::File(f.path().to_path_buf()),
            &crate::domain::import_config::ImportConfig::default(),
            "ts-1",
            dir.path(),
            |_, _, _| {},
            || false,
        )
        .unwrap();
        let fields: Vec<(u32, String, FieldDtype)> = result
            .fields
            .iter()
            .map(|fd| (fd.ordinal, fd.name.clone(), fd.dtype.clone()))
            .collect();
        let pq = dir.path().join("data_ts-1.parquet");
        let rows = read_parquet_preview(&pq, 10, &fields, 0, &[], &[], true).unwrap();
        assert_eq!(rows.len(), 2);

        let r0 = &rows[0];
        // 必须是 ISO 字符串，而不是天数/微秒数字。
        assert_eq!(r0.get("d").and_then(|x| x.as_str()), Some("2026-08-19"));
        assert_eq!(r0.get("t").and_then(|x| x.as_str()), Some("15:30:24"));
        let ts = r0.get("ts").and_then(|x| x.as_str()).unwrap();
        assert!(ts.starts_with("2026-08-19 15:30:24"), "got {ts}");
        // 不应再出现数字形态
        assert!(!r0.get("ts").unwrap().is_number());
    }
}

#[cfg(test)]
mod profile_bench {
    use super::*;
    use crate::services::table_ingest::{import_table, TableSource};
    use std::io::Write;

    /// 生成 N 列 × M 行的宽表（列类型混合：数值/文本/日期），导入后计时 profile。
    #[test]
    #[ignore]
    fn bench_wide_profile() {
        let cols = 200usize;
        let rows = 5_000usize;
        let mut header: Vec<String> = Vec::new();
        for i in 0..cols {
            header.push(match i % 3 {
                0 => format!("num_{i}"),
                1 => format!("txt_{i}"),
                _ => format!("ts_{i}"),
            });
        }
        let mut csv = header.join(",");
        csv.push('\n');
        for r in 0..rows {
            let mut line: Vec<String> = Vec::with_capacity(cols);
            for i in 0..cols {
                line.push(match i % 3 {
                    0 => format!("{}", r % 1000),
                    1 => format!("city{}", r % 50),
                    _ => format!("2026-01-{:02}", (r % 28) + 1),
                });
            }
            csv.push_str(&line.join(","));
            csv.push('\n');
        }
        let mut f = tempfile::NamedTempFile::with_suffix(".csv").unwrap();
        f.write_all(csv.as_bytes()).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let t0 = std::time::Instant::now();
        let result = import_table(
            &TableSource::File(f.path().to_path_buf()),
            &crate::domain::import_config::ImportConfig::default(),
            "bench-1",
            dir.path(),
            |_, _, _| {},
            || false,
        )
        .unwrap();
        let import_ms = t0.elapsed().as_millis();
        let fields: Vec<(u32, String, FieldDtype)> = result
            .fields
            .iter()
            .map(|fd| (fd.ordinal, fd.name.clone(), fd.dtype.clone()))
            .collect();
        let parquet = dir.path().join("data_bench-1.parquet");
        let t1 = std::time::Instant::now();
        let prof = profile_parquet(&parquet, "bench-1", &fields).unwrap();
        let profile_ms = t1.elapsed().as_millis();
        // Cache behaviour: cold (fresh cache) / warm (all hits) / one-field edit.
        let cache = new_profile_cache();
        let t2 = std::time::Instant::now();
        let _ = profile_parquet_cached(&parquet, "bench-1", &fields, &cache).unwrap();
        let cold_cached_ms = t2.elapsed().as_millis();
        let t3 = std::time::Instant::now();
        let _ = profile_parquet_cached(&parquet, "bench-1", &fields, &cache).unwrap();
        let warm_ms = t3.elapsed().as_millis();
        let mut edited = fields.clone();
        if let Some(f) = edited.iter_mut().find(|f| f.2 != FieldDtype::String) {
            f.2 = FieldDtype::String;
        }
        let t4 = std::time::Instant::now();
        let _ = profile_parquet_cached(&parquet, "bench-1", &edited, &cache).unwrap();
        let edit_one_ms = t4.elapsed().as_millis();
        println!(
            "BENCH cols={cols} rows={rows} import={import_ms}ms profile={profile_ms}ms fields={}",
            prof.field_count
        );
        println!(
            "BENCH cache cold={cold_cached_ms}ms warm(全部命中)={warm_ms}ms 改1列={edit_one_ms}ms"
        );
    }
}
