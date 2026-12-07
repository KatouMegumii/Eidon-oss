//! Tabular source normalization: XLSX / CSV / TSV / pasted text → standardized
//! "headers + string rows" that the DuckDB importer turns into Parquet.
//!
//! Everything funnels through `NormalizedTable` so a refresh re-imports the
//! exact same source with the exact same settings, and pasted data follows the
//! same pipeline as files.

use std::io::Write;
use std::path::{Path, PathBuf};

use calamine::Reader;
use serde::{Deserialize, Serialize};

use crate::domain::dataset_field::{CreateDatasetField, DisplayFormat, FieldDtype};
use crate::domain::import_config::ImportConfig;
use crate::error::AppError;
use crate::services::file_ingest::SchemaField;
use crate::services::query_sql::quote_ident;

/// A file-backed or in-memory table source.
#[derive(Debug, Clone)]
pub enum TableSource {
    /// Path to a .csv / .tsv / .txt / .xlsx / .json / .jsonl file.
    File(PathBuf),
    /// Pasted clipboard text; `delimiter` is the cell separator (e.g. b'\t').
    Paste { text: String, delimiter: u8 },
}

/// A sheet description returned by `xlsx_sheets` for the sheet picker UI.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SheetInfo {
    pub name: String,
    /// Number of rows in the used range (approximate; includes header rows).
    pub row_count: u32,
    pub col_count: u32,
    /// First rows of the sheet (raw cell strings), for header-row selection.
    pub sample: Vec<Vec<String>>,
    /// Number of merged regions in this sheet.
    pub merged_cells: usize,
}

/// Preview of a normalized table: schema + sample rows + warnings.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TablePreview {
    pub source_name: String,
    pub sheet: Option<String>,
    pub total_rows: i64,
    pub schema: Vec<crate::services::file_ingest::SchemaField>,
    /// Up to `limit` rows, each a JSON object keyed by final column name.
    pub rows: Vec<serde_json::Value>,
    /// Non-fatal findings (empty headers, duplicate names, merged regions).
    pub warnings: Vec<String>,
}

/// Fully normalized table: final headers, dtypes and data rows (strings).
#[derive(Debug, Clone)]
pub struct NormalizedTable {
    pub headers: Vec<String>,
    pub dtypes: Vec<FieldDtype>,
    /// Per-column decimal scale (0 for non-decimal columns).
    pub decimal_scales: Vec<u8>,
    /// Per-column display format inferred with the dtype.
    pub display_formats: Vec<DisplayFormat>,
    /// Per-column display decimals inferred (>=0 fixed, -1 auto).
    pub display_decimals: Vec<i32>,
    /// Per-column thousands separator toggle inferred.
    pub display_thousands: Vec<bool>,
    /// Per-column NULL placeholder (free text; empty = truly blank default).
    pub null_displays: Vec<String>,
    /// Per-column display alignment ("auto"/"left"/"center"/"right").
    pub display_aligns: Vec<String>,
    /// Per-column display vertical alignment ("top"/"center"/"bottom").
    pub display_valigns: Vec<String>,
    /// Per-column max display length (0 = no limit).
    pub display_max_lens: Vec<i32>,
    /// Per-column text prefix (display layer only).
    pub display_prefixes: Vec<String>,
    /// Per-column text suffix (display layer only).
    pub display_suffixes: Vec<String>,
    /// Per-column text wrap (true = multi-line, false = single line).
    pub display_wraps: Vec<bool>,
    /// Per-column numeric unit (none/k/m/b).
    pub display_units: Vec<String>,
    pub semantic_roles: Vec<String>,
    /// Per-column negative style (minus/parens).
    pub display_negatives: Vec<String>,
    /// Per-column date display preset (iso/cn/us/short/datetime/time).
    pub display_date_formats: Vec<String>,
    /// Per-column boolean display style (yesno/check/truefalse/binary/custom).
    pub display_boolean_styles: Vec<String>,
    /// Per-column custom TRUE text (style = custom).
    pub display_boolean_trues: Vec<String>,
    /// Per-column custom FALSE text (style = custom).
    pub display_boolean_falses: Vec<String>,
    /// Per-column display-as-text flag.
    pub display_as_texts: Vec<bool>,
    pub rows: Vec<Vec<String>>,
    pub total_rows: i64,
    pub warnings: Vec<String>,
}

const SAMPLE_ROWS: usize = 10;

// ── Public API ────────────────────────────────────────────────────────────────

/// List all sheets of an XLSX workbook with small samples and merged-region info.
pub fn xlsx_sheets(path: &Path) -> Result<Vec<SheetInfo>, AppError> {
    let mut sheets = open_xlsx(path)?;

    let names = sheets.sheet_names();
    if names.is_empty() {
        return Err(AppError::InvalidInput("workbook has no sheets".into()));
    }

    let mut out = Vec::with_capacity(names.len());
    for name in names {
        let range = sheets
            .worksheet_range(&name)
            .map_err(|e| AppError::InvalidInput(format!("cannot read sheet {name}: {e}")))?;
        let merged = merged_cells_count(&mut sheets, &name)?;

        let mut sample: Vec<Vec<String>> = Vec::new();
        for (i, row) in range.rows().enumerate() {
            if i >= SAMPLE_ROWS {
                break;
            }
            sample.push(row.iter().map(cell_to_string).collect());
        }

        out.push(SheetInfo {
            name,
            row_count: range.height() as u32,
            col_count: range.width() as u32,
            sample,
            merged_cells: merged,
        });
    }
    Ok(out)
}

/// Number of merged regions in a named sheet (XLSX only; other formats → 0).
fn merged_cells_count(
    sheets: &mut calamine::Sheets<std::io::BufReader<std::fs::File>>,
    name: &str,
) -> Result<usize, AppError> {
    match sheets {
        calamine::Sheets::Xlsx(wb) => wb
            .merge_cells_by_sheet_name(name)
            .map(|v| v.len())
            .map_err(|e| AppError::InvalidInput(format!("cannot read merged cells: {e}"))),
        _ => Ok(0),
    }
}

/// Preview a file source (csv/tsv/xlsx) with the given config.
pub fn preview_table_file(
    path: &Path,
    config: &ImportConfig,
    limit: usize,
) -> Result<TablePreview, AppError> {
    let table = read_normalized(&TableSource::File(path.to_path_buf()), config)?;
    Ok(build_preview(path, table, limit, config.sheet_name.clone()))
}

/// Preview pasted text (TSV/CSV) with the given config.
pub fn preview_paste_text(
    text: &str,
    delimiter: u8,
    config: &ImportConfig,
    limit: usize,
) -> Result<TablePreview, AppError> {
    let table = read_normalized(
        &TableSource::Paste {
            text: text.to_string(),
            delimiter,
        },
        config,
    )?;
    Ok(build_preview(
        Path::new("粘贴数据"),
        table,
        limit,
        config.sheet_name.clone(),
    ))
}

/// Import any table source into a Parquet version, reusing the same pipeline.
pub fn import_table(
    source: &TableSource,
    config: &ImportConfig,
    version_id: &str,
    version_dir: &Path,
    mut on_progress: impl FnMut(u8, &str, i64),
    mut check_cancel: impl FnMut() -> bool,
) -> Result<ImportResult, AppError> {
    on_progress(5, "读取源数据", 0);
    let table = read_normalized(source, config)?;

    if check_cancel() {
        return Err(AppError::InvalidInput("cancelled".into()));
    }
    on_progress(30, "写入临时文件", table.total_rows / 2);

    std::fs::create_dir_all(version_dir)?;
    let csv_tmp = version_dir.join(format!("normalized_{version_id}.csv.tmp"));
    let parquet_tmp = version_dir.join(version_parquet_tmp(version_id));
    let final_path = version_dir.join(version_parquet(version_id));

    write_normalized_csv(&table, &csv_tmp)?;

    if check_cancel() {
        let _ = std::fs::remove_file(&csv_tmp);
        return Err(AppError::InvalidInput("cancelled".into()));
    }
    on_progress(60, "转换数据类型", table.total_rows);

    let duck = duckdb::Connection::open_in_memory()
        .map_err(|e| AppError::Internal(format!("duckdb open: {e}")))?;
    copy_csv_to_parquet(&duck, &table, &csv_tmp, &parquet_tmp)?;

    if check_cancel() {
        let _ = std::fs::remove_file(&csv_tmp);
        let _ = std::fs::remove_file(&parquet_tmp);
        return Err(AppError::InvalidInput("cancelled".into()));
    }
    on_progress(85, "校验行数", table.total_rows);

    let written_rows: i64 = duck
        .query_row(
            &format!(
                "SELECT COUNT(*) FROM read_parquet('{}');",
                escape_sql(&parquet_tmp.to_string_lossy())
            ),
            [],
            |r| r.get(0),
        )
        .map_err(|e| AppError::Internal(format!("verify parquet: {e}")))?;

    if written_rows != table.total_rows {
        let _ = std::fs::remove_file(&csv_tmp);
        let _ = std::fs::remove_file(&parquet_tmp);
        return Err(AppError::Internal(format!(
            "row count mismatch: read {} but wrote {written_rows}",
            table.total_rows
        )));
    }

    // Atomic commit: rename the verified parquet into place, then drop the temp CSV.
    std::fs::rename(&parquet_tmp, &final_path)?;
    let _ = std::fs::remove_file(&csv_tmp);
    on_progress(95, "提交", table.total_rows);

    let fields: Vec<CreateDatasetField> = table
        .headers
        .iter()
        .zip(table.dtypes.iter())
        .zip(table.display_formats.iter())
        .enumerate()
        .map(|(ordinal, ((name, dtype), fmt))| CreateDatasetField {
            version_id: version_id.to_string(),
            name: name.clone(),
            dtype: dtype.clone(),
            nullable: true,
            ordinal: ordinal as u32,
            display_format: fmt.as_str().to_string(),
            display_decimals: table.display_decimals[ordinal],
            display_thousands: table.display_thousands[ordinal],
            null_display: table.null_displays[ordinal].clone(),
            display_align: table.display_aligns[ordinal].clone(),
            display_valign: table.display_valigns[ordinal].clone(),
            display_max_len: table.display_max_lens[ordinal],
            display_prefix: table.display_prefixes[ordinal].clone(),
            display_suffix: table.display_suffixes[ordinal].clone(),
            display_wrap: table.display_wraps[ordinal],
            display_unit: table.display_units[ordinal].clone(),
            display_negative: table.display_negatives[ordinal].clone(),
            display_date_format: table.display_date_formats[ordinal].clone(),
            display_boolean_style: table.display_boolean_styles[ordinal].clone(),
            display_boolean_true: table.display_boolean_trues[ordinal].clone(),
            display_boolean_false: table.display_boolean_falses[ordinal].clone(),
            display_as_text: table.display_as_texts[ordinal],
            semantic_role: table.semantic_roles[ordinal].clone(),
        })
        .collect();

    on_progress(100, "完成", table.total_rows);
    Ok(ImportResult {
        parquet_path: final_path,
        row_count: table.total_rows,
        fields,
        warnings: table.warnings,
    })
}

// ── ImportResult ──────────────────────────────────────────────────────────────

pub struct ImportResult {
    pub parquet_path: PathBuf,
    pub row_count: i64,
    pub fields: Vec<CreateDatasetField>,
    pub warnings: Vec<String>,
}

// ── Normalization core ────────────────────────────────────────────────────────

fn read_normalized(
    source: &TableSource,
    config: &ImportConfig,
) -> Result<NormalizedTable, AppError> {
    let (rows, mut warnings) = read_source_rows(source, config)?;

    // Header row is 1-based inside the sheet. Rows before it are skipped.
    let header_row_idx = config.header_row.saturating_sub(1) as usize;
    if rows.is_empty() {
        return Err(AppError::InvalidInput("source contains no rows".into()));
    }
    if header_row_idx >= rows.len() {
        return Err(AppError::InvalidInput(format!(
            "表头行 {} 超出范围（共 {} 行）",
            config.header_row,
            rows.len()
        )));
    }

    // Data starts at data_start_row (1-based); anything between header and that
    // row is skipped (e.g. subtitle rows).
    let data_start_idx = config.data_start_row.saturating_sub(1) as usize;
    if data_start_idx < header_row_idx {
        return Err(AppError::InvalidInput("数据起始行不能早于表头行".into()));
    }

    let header_raw = &rows[header_row_idx];
    let mut headers = header_raw.clone();
    // If data rows are wider than the header row, pad headers.
    let max_cols = rows
        .iter()
        .skip(data_start_idx)
        .map(|r| r.len())
        .max()
        .unwrap_or(headers.len())
        .max(headers.len());
    while headers.len() < max_cols {
        headers.push(String::new());
    }

    normalize_headers(&mut headers, &mut warnings);

    let mut data_rows: Vec<Vec<String>> =
        Vec::with_capacity(rows.len().saturating_sub(data_start_idx));
    for row in rows.iter().skip(data_start_idx) {
        let mut cells = row.clone();
        cells.resize(headers.len(), String::new());
        data_rows.push(cells);
    }
    // Drop fully-empty trailing rows from the count (but keep in-place blanks).
    while let Some(last) = data_rows.last() {
        if last.iter().all(|c| c.trim().is_empty()) {
            data_rows.pop();
        } else {
            break;
        }
    }
    let data_count = data_rows.len() as i64;

    // Infer dtypes from a bounded sample（这一份推断是**五条来源共用的**，见 `infer_columns`）。
    let sample: Vec<&Vec<String>> = data_rows.iter().take(1000).collect();
    let inferred = infer_columns(headers.len(), &sample);
    let mut dtypes = inferred.dtypes;
    let decimal_scales = inferred.decimal_scales;
    let mut display_formats = inferred.display_formats;
    let mut display_decimals = inferred.display_decimals;
    let mut display_thousands = inferred.display_thousands;
    let mut display_date_formats = inferred.display_date_formats;
    let mut null_displays: Vec<String> = vec![String::new(); headers.len()];
    let mut display_aligns: Vec<String> = vec!["auto".to_string(); headers.len()];
    let mut display_valigns: Vec<String> = vec!["top".to_string(); headers.len()];
    let mut display_max_lens: Vec<i32> = vec![0; headers.len()];
    let mut display_prefixes: Vec<String> = vec![String::new(); headers.len()];
    let mut display_suffixes: Vec<String> = vec![String::new(); headers.len()];
    let mut display_wraps: Vec<bool> = vec![false; headers.len()];
    let mut display_units: Vec<String> = vec!["none".to_string(); headers.len()];
    let mut display_negatives: Vec<String> = vec!["minus".to_string(); headers.len()];
    let mut display_boolean_styles: Vec<String> = vec!["yesno".to_string(); headers.len()];
    let mut display_boolean_trues: Vec<String> = vec![String::new(); headers.len()];
    let mut display_boolean_falses: Vec<String> = vec![String::new(); headers.len()];
    let mut display_as_texts: Vec<bool> = vec![false; headers.len()];
    // 角色缺省 `auto`：推断留给 `DatasetField::effective_role`，**不在这里物化** ——
    // 物化了就等于把当时的推断规则刻进数据，以后改规则老数据吃不到。
    let mut semantic_roles: Vec<String> = vec!["auto".to_string(); headers.len()];

    // Apply field overrides (rename + dtype).
    for ov in &config.fields {
        let idx = ov.ordinal as usize;
        if idx >= headers.len() {
            continue;
        }
        if let Some(name) = ov.name.as_ref() {
            if !name.trim().is_empty() {
                headers[idx] = name.trim().to_string();
            }
        }
        if let Some(dtype) = ov.dtype.as_deref() {
            dtypes[idx] = FieldDtype::try_from(dtype).unwrap_or(FieldDtype::Unknown);
        }
        if let Some(fmt) = ov.display_format.as_deref() {
            display_formats[idx] = DisplayFormat::try_from(fmt).unwrap_or(DisplayFormat::Plain);
        }
        if let Some(dec) = ov.display_decimals {
            display_decimals[idx] = dec;
        }
        if let Some(th) = ov.display_thousands {
            display_thousands[idx] = th;
        }
        if let Some(nd) = ov.null_display.as_deref() {
            null_displays[idx] = nd.to_string();
        }
        if let Some(a) = ov.display_align.as_deref() {
            display_aligns[idx] = a.to_string();
        }
        if let Some(v) = ov.display_valign.as_deref() {
            display_valigns[idx] = v.to_string();
        }
        if let Some(l) = ov.display_max_len {
            display_max_lens[idx] = l.max(0);
        }
        if let Some(p) = ov.display_prefix.as_deref() {
            display_prefixes[idx] = p.chars().take(32).collect();
        }
        if let Some(s) = ov.display_suffix.as_deref() {
            display_suffixes[idx] = s.chars().take(32).collect();
        }
        if let Some(w) = ov.display_wrap {
            display_wraps[idx] = w;
        }
        if let Some(u) = ov.display_unit.as_deref() {
            display_units[idx] = u.to_string();
        }
        if let Some(n) = ov.display_negative.as_deref() {
            display_negatives[idx] = n.to_string();
        }
        if let Some(d) = ov.display_date_format.as_deref() {
            display_date_formats[idx] = d.to_string();
        }
        if let Some(b) = ov.display_boolean_style.as_deref() {
            display_boolean_styles[idx] = b.to_string();
        }
        if let Some(t) = ov.display_boolean_true.as_deref() {
            display_boolean_trues[idx] = t.chars().take(16).collect();
        }
        if let Some(f) = ov.display_boolean_false.as_deref() {
            display_boolean_falses[idx] = f.chars().take(16).collect();
        }
        if let Some(t) = ov.display_as_text {
            display_as_texts[idx] = t;
        }
        if let Some(r) = ov.semantic_role.as_deref() {
            // 只收认识的三态；写错的值不往库里落。
            if let Some(role) = crate::domain::dataset_field::SemanticRole::parse(r) {
                semantic_roles[idx] = role.as_str().to_string();
            }
        }
    }

    Ok(NormalizedTable {
        headers,
        dtypes,
        decimal_scales,
        display_formats,
        display_decimals,
        display_thousands,
        null_displays,
        display_aligns,
        display_valigns,
        display_max_lens,
        display_prefixes,
        display_suffixes,
        display_wraps,
        display_units,
        semantic_roles,
        display_negatives,
        display_date_formats,
        display_boolean_styles,
        display_boolean_trues,
        display_boolean_falses,
        display_as_texts,
        rows: data_rows,
        total_rows: data_count,
        warnings,
    })
}

/// Read raw rows (strings) for a source, applying sheet selection for xlsx.
/// Returns (rows, warnings). Header/data-row slicing happens in `read_normalized`.
fn read_source_rows(
    source: &TableSource,
    config: &ImportConfig,
) -> Result<(Vec<Vec<String>>, Vec<String>), AppError> {
    match source {
        TableSource::File(path) => {
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            match ext.as_str() {
                "csv" | "tsv" | "txt" => {
                    // CSV/TXT auto-detect the delimiter; TSV is fixed to tab.
                    let delim = if ext == "tsv" { Some(b'\t') } else { None };
                    let encoding = config.encoding.as_deref().unwrap_or("utf-8");
                    read_delimited_file(path, delim, encoding)
                }
                "xlsx" | "xlsm" => read_xlsx_sheet(path, config),
                "json" | "jsonl" | "ndjson" => read_json_file(path),
                other => Err(AppError::InvalidInput(format!(
                    "unsupported file type: .{other} (supported: csv, tsv, xlsx, json, jsonl)"
                ))),
            }
        }
        TableSource::Paste { text, delimiter } => {
            let mut rdr = csv::ReaderBuilder::new()
                .has_headers(false)
                .delimiter(*delimiter)
                .from_reader(text.as_bytes());
            let mut rows = Vec::new();
            for rec in rdr.records() {
                let rec =
                    rec.map_err(|e| AppError::InvalidInput(format!("粘贴内容解析失败: {e}")))?;
                rows.push(rec.iter().map(String::from).collect());
            }
            Ok((rows, Vec::new()))
        }
    }
}

/// JSON / JSON Lines → 表头 + 字符串行。
///
/// 认三种形状：对象数组（含嵌套值，嵌套对象/数组按 JSON 文本保留）、
/// 单个对象（一行）、以及 `{ "data": [...] }` 这种只有一个数组字段的包装。
/// `.jsonl` / `.ndjson` 按「一行一个对象」读；整份 JSON 解析失败时才回退到逐行。
fn read_json_file(path: &Path) -> Result<(Vec<Vec<String>>, Vec<String>), AppError> {
    if !path.exists() {
        return Err(AppError::InvalidInput("file not found".into()));
    }
    let bytes =
        std::fs::read(path).map_err(|e| AppError::InvalidInput(format!("cannot read file: {e}")))?;
    let text = String::from_utf8(bytes)
        .map_err(|_| AppError::InvalidInput("JSON 文件不是 UTF-8 编码".into()))?;
    let text = text.trim_start_matches('\u{feff}');

    let value: serde_json::Value = match serde_json::from_str(text) {
        Ok(value) => value,
        Err(whole) => {
            // JSON Lines：一行一个对象。
            let mut objects = Vec::new();
            for (index, line) in text.lines().enumerate() {
                let line = line.trim();
                if line.is_empty() {
                    continue;
                }
                let value: serde_json::Value = serde_json::from_str(line).map_err(|e| {
                    AppError::InvalidInput(format!("JSON 第 {} 行解析失败: {e}", index + 1))
                })?;
                if !value.is_object() {
                    return Err(AppError::InvalidInput(format!(
                        "JSON 第 {} 行不是对象（JSON Lines 要求一行一个对象）",
                        index + 1
                    )));
                }
                objects.push(value);
            }
            if objects.is_empty() {
                return Err(AppError::InvalidInput(format!("JSON 解析失败: {whole}")));
            }
            return json_objects_to_rows(&objects);
        }
    };

    let rows = match value {
        serde_json::Value::Array(rows) => rows,
        serde_json::Value::Object(map) => {
            let wrapped = {
                let mut values = map.values();
                match (map.len(), values.next()) {
                    (1, Some(serde_json::Value::Array(rows))) => Some(rows.clone()),
                    _ => None,
                }
            };
            wrapped.unwrap_or_else(|| vec![serde_json::Value::Object(map)])
        }
        _ => {
            return Err(AppError::InvalidInput(
                "JSON 顶层需要是对象或数组".into(),
            ))
        }
    };
    if rows.is_empty() {
        return Err(AppError::InvalidInput("JSON 数组为空".into()));
    }
    if rows.iter().all(serde_json::Value::is_object) {
        return json_objects_to_rows(&rows);
    }
    if rows.iter().all(serde_json::Value::is_array) {
        return json_arrays_to_rows(&rows);
    }
    Err(AppError::InvalidInput(
        "JSON 数组的元素需要全部是对象或全部是数组".into(),
    ))
}

fn json_cell(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::Null => String::new(),
        serde_json::Value::String(text) => text.clone(),
        serde_json::Value::Bool(_) | serde_json::Value::Number(_) => value.to_string(),
        serde_json::Value::Array(_) | serde_json::Value::Object(_) => value.to_string(),
    }
}

fn json_objects_to_rows(
    objects: &[serde_json::Value],
) -> Result<(Vec<Vec<String>>, Vec<String>), AppError> {
    let mut headers: Vec<String> = Vec::new();
    for object in objects {
        let Some(map) = object.as_object() else {
            return Err(AppError::InvalidInput("JSON 数组里混入了非对象".into()));
        };
        for key in map.keys() {
            if !headers.iter().any(|h| h == key) {
                headers.push(key.clone());
            }
        }
    }
    if headers.is_empty() {
        return Err(AppError::InvalidInput("JSON 对象没有字段".into()));
    }
    let mut rows = Vec::with_capacity(objects.len() + 1);
    rows.push(headers.clone());
    for object in objects {
        let map = object.as_object().expect("checked above");
        rows.push(
            headers
                .iter()
                .map(|key| map.get(key).map(json_cell).unwrap_or_default())
                .collect(),
        );
    }
    Ok((rows, Vec::new()))
}

fn json_arrays_to_rows(
    rows: &[serde_json::Value],
) -> Result<(Vec<Vec<String>>, Vec<String>), AppError> {
    let mut out = Vec::with_capacity(rows.len());
    let mut width = 0;
    for row in rows {
        let cells: Vec<String> = row
            .as_array()
            .expect("checked above")
            .iter()
            .map(json_cell)
            .collect();
        width = width.max(cells.len());
        out.push(cells);
    }
    for row in &mut out {
        row.resize(width, String::new());
    }
    if out[0].iter().all(|cell| cell.is_empty()) {
        return Err(AppError::InvalidInput("JSON 第一行没有表头".into()));
    }
    Ok((out, Vec::new()))
}

fn read_delimited_file(
    path: &Path,
    delimiter: Option<u8>,
    encoding: &str,
) -> Result<(Vec<Vec<String>>, Vec<String>), AppError> {
    if !path.exists() {
        return Err(AppError::InvalidInput("file not found".into()));
    }
    let bytes = std::fs::read(path)
        .map_err(|e| AppError::InvalidInput(format!("cannot read file: {e}")))?;
    let text = decode_text(&bytes, encoding)?;
    // CSV/TXT sources auto-detect the delimiter (comma / semicolon / tab) so
    // the user never picks one; TSV is fixed to tab.
    let delimiter = delimiter.unwrap_or_else(|| detect_delimiter(&text));
    let mut rdr = csv::ReaderBuilder::new()
        .has_headers(false)
        .delimiter(delimiter)
        .flexible(true)
        .from_reader(std::io::Cursor::new(text.as_bytes()));

    let mut rows = Vec::new();
    for rec in rdr.records() {
        let rec = rec.map_err(|e| AppError::InvalidInput(format!("cannot parse file: {e}")))?;
        rows.push(rec.iter().map(String::from).collect());
    }
    Ok((rows, Vec::new()))
}

/// Decode file bytes per the requested encoding (default UTF-8). GBK/GB18030
/// go through encoding_rs (lossy — invalid bytes become U+FFFD, importable).
fn decode_text(bytes: &[u8], encoding: &str) -> Result<String, AppError> {
    match encoding.to_ascii_lowercase().as_str() {
        "gbk" | "gb18030" => {
            let (cow, _, _) = encoding_rs::GBK.decode(bytes);
            Ok(cow.into_owned())
        }
        _ => Ok(String::from_utf8_lossy(bytes).into_owned()),
    }
}

/// Pick the most frequent delimiter among , ; \t on the first few non-empty
/// lines (defaults to comma). Good enough for common Excel-exported CSVs.
fn detect_delimiter(text: &str) -> u8 {
    let candidates = *b",;\t";
    let mut counts = [0usize; 3];
    for line in text.lines().take(5) {
        if line.trim().is_empty() {
            continue;
        }
        for (i, c) in candidates.iter().enumerate() {
            counts[i] += line.bytes().filter(|b| b == c).count();
        }
    }
    let best = counts
        .iter()
        .enumerate()
        .max_by_key(|(_, n)| **n)
        .map(|(i, n)| (candidates[i], *n))
        .unwrap_or((b',', 0));
    if best.1 == 0 {
        b','
    } else {
        best.0
    }
}

fn open_xlsx(path: &Path) -> Result<calamine::Sheets<std::io::BufReader<std::fs::File>>, AppError> {
    if !path.exists() {
        return Err(AppError::InvalidInput("file not found".into()));
    }
    calamine::open_workbook_auto(path)
        .map_err(|e| AppError::InvalidInput(format!("cannot open xlsx: {e}")))
}

/// Read one sheet of an XLSX workbook as raw string rows.
/// Returns (rows, warnings about merged regions).
fn read_xlsx_sheet(
    path: &Path,
    config: &ImportConfig,
) -> Result<(Vec<Vec<String>>, Vec<String>), AppError> {
    let mut sheets = open_xlsx(path)?;
    let names = sheets.sheet_names();
    if names.is_empty() {
        return Err(AppError::InvalidInput("workbook has no sheets".into()));
    }

    let sheet_name = match &config.sheet_name {
        Some(name) if names.contains(name) => name.clone(),
        Some(name) => {
            return Err(AppError::InvalidInput(format!(
                "sheet '{name}' not found (available: {})",
                names.join(", ")
            )))
        }
        None => names[0].clone(),
    };

    let range = sheets
        .worksheet_range(&sheet_name)
        .map_err(|e| AppError::InvalidInput(format!("cannot read sheet {sheet_name}: {e}")))?;

    let merged_count = merged_cells_count(&mut sheets, &sheet_name)?;
    let mut warnings = Vec::new();
    if merged_count > 0 {
        warnings.push(format!(
            "工作表「{sheet_name}」包含 {merged_count} 个合并单元格区域，合并区域内非左上角单元格将按空值处理"
        ));
    }

    let rows: Vec<Vec<String>> = range
        .rows()
        .map(|row| row.iter().map(cell_to_string).collect())
        .collect();

    Ok((rows, warnings))
}

fn cell_to_string(cell: &calamine::Data) -> String {
    match cell {
        calamine::Data::Empty => String::new(),
        calamine::Data::Int(v) => v.to_string(),
        calamine::Data::Float(v) => {
            if v.fract() == 0.0 && v.abs() < 1e15 {
                format!("{}", *v as i64)
            } else {
                format!("{v}")
            }
        }
        calamine::Data::String(s) => s.clone(),
        calamine::Data::Bool(b) => b.to_string(),
        calamine::Data::DateTime(dt) => dt.to_string(),
        calamine::Data::DateTimeIso(s) => s.clone(),
        calamine::Data::DurationIso(s) => s.clone(),
        calamine::Data::Error(e) => format!("{e}"),
    }
}

/// Fix empty and duplicate headers in place, adding human-readable warnings.
fn normalize_headers(headers: &mut [String], warnings: &mut Vec<String>) {
    // First pass: fill empty cells with a stable default name.
    for (i, h) in headers.iter_mut().enumerate() {
        if h.trim().is_empty() {
            h.push_str(&format!("column_{}", i + 1));
            warnings.push(format!(
                "第 {} 列表头为空，已自动命名为 column_{}",
                i + 1,
                i + 1
            ));
        }
    }

    // Second pass: deduplicate.
    let mut seen: std::collections::HashMap<String, u32> = std::collections::HashMap::new();
    for h in headers.iter_mut() {
        let count = seen.entry(h.clone()).or_insert(0);
        *count += 1;
        if *count > 1 {
            let new_name = format!("{}_{}", h.trim(), count);
            warnings.push(format!("字段名「{h}」重复，已重命名为 {new_name}"));
            *h = new_name;
        }
    }
}

// ── Type inference ────────────────────────────────────────────────────────────

/// Inference result: dtype, decimal scale, display format, display decimals.
/// 从**文本样本**推出来的每列信息：dtype + 显示格式 / 小数位 / 千分位 / 日期预设。
///
/// 抽出来是为了让"预览时看到的"与"导入时落库的"用的是**同一份推断**：文件/粘贴走 `normalize`，
/// 查询 / 插件来源的预览走 `infer_preview_fields`，两边都调这里。
pub struct InferredColumns {
    pub dtypes: Vec<FieldDtype>,
    pub decimal_scales: Vec<u8>,
    pub display_formats: Vec<DisplayFormat>,
    pub display_decimals: Vec<i32>,
    pub display_thousands: Vec<bool>,
    pub display_date_formats: Vec<String>,
}

/// 对每一列跑一次 `infer_column_dtype`，并补上"跟类型配套的默认日期显示格式"。
///
/// 推断的输入是**文本字面量**（千分位来自 `1,234`、百分比来自 `12.5%`），所以调用方必须先把值
/// 渲染成与导入时一模一样的那串文本（查询结果落的 TSV / 报表导出的 CSV 都是这么来的）。
pub fn infer_columns(column_count: usize, sample: &[&Vec<String>]) -> InferredColumns {
    let mut out = InferredColumns {
        dtypes: Vec::with_capacity(column_count),
        decimal_scales: Vec::with_capacity(column_count),
        display_formats: Vec::with_capacity(column_count),
        display_decimals: Vec::with_capacity(column_count),
        display_thousands: Vec::with_capacity(column_count),
        display_date_formats: Vec::with_capacity(column_count),
    };
    for col in 0..column_count {
        let (dtype, scale, fmt, dec) = infer_column_dtype(sample, col);
        // 每种时间类型配一个默认显示格式：date → iso(2026-08-19)、time → time(15:30:24)、
        // timestamp → datetime(2026-08-19 15:30)；用户 override 仍然盖得住。
        let default_date_fmt = match dtype {
            FieldDtype::Time => "time",
            FieldDtype::Timestamp => "datetime",
            _ => "iso",
        };
        out.dtypes.push(dtype);
        out.decimal_scales.push(scale);
        out.display_formats.push(fmt);
        out.display_decimals.push(dec);
        out.display_thousands.push(fmt == DisplayFormat::Thousands);
        out.display_date_formats.push(default_date_fmt.to_string());
    }
    out
}

/// 给一组"还是文本"的行列推字段（**五条来源共用这一份推断**）。
///
/// 文件/粘贴走 `normalize`（同一份 `infer_columns`），查询 / 插件来源的**预览**调它——这样
/// "第二步看到的格式"与"导入后落库的格式"不会再各推一套（以前前端还有一份 JS 推断：只推 dtype，
/// 格式全靠后端在导入时偷偷推，于是用户看到的和存下来的不一致）。
pub fn infer_preview_fields(headers: &[String], rows: &[Vec<String>]) -> Vec<SchemaField> {
    let sample: Vec<&Vec<String>> = rows.iter().take(1000).collect();
    let inferred = infer_columns(headers.len(), &sample);
    headers
        .iter()
        .enumerate()
        .map(|(i, name)| SchemaField {
            name: name.clone(),
            dtype: inferred.dtypes[i].as_str().to_string(),
            nullable: true,
            display_format: inferred.display_formats[i].as_str().to_string(),
            display_decimals: inferred.display_decimals[i],
            display_thousands: inferred.display_thousands[i],
            display_date_format: inferred.display_date_formats[i].clone(),
            ..Default::default()
        })
        .collect()
}

fn infer_column_dtype(sample: &[&Vec<String>], col: usize) -> (FieldDtype, u8, DisplayFormat, i32) {
    let values: Vec<&str> = sample
        .iter()
        .filter_map(|r| r.get(col))
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();

    if values.is_empty() {
        return (FieldDtype::String, 0, DisplayFormat::Plain, -1);
    }

    // ── Boolean first ── 1/0, true/false, yes/no, y/n, 是/否, 对/错.
    // Checked BEFORE the numeric pass so "1"/"0" columns become booleans
    // instead of being eaten by integer inference; mixed non-boolean values
    // (e.g. an id column 1,2,3) fall through.
    if values.iter().all(|s| looks_like_boolean(s)) {
        return (FieldDtype::Boolean, 0, DisplayFormat::Plain, -1);
    }

    // ── Cleaned numeric literals (thousands separators / percent signs) ──
    // Normalize every non-empty value; if ALL normalize successfully and at
    // least one carried a format (comma or %), infer from the cleaned
    // literals so 12,812,979 / 100.0% become real numbers.
    let cleaned: Vec<(String, DisplayFormat)> = values
        .iter()
        .map(|s| normalize_number_literal(s).unwrap_or(((*s).to_string(), DisplayFormat::Plain)))
        .collect();
    let has_format = cleaned.iter().any(|(_, f)| *f != DisplayFormat::Plain);
    let all_cleaned_integer = cleaned.iter().all(|(s, _)| s.parse::<i64>().is_ok());
    let all_cleaned_decimal = cleaned.iter().all(|(s, _)| looks_like_decimal(s));

    if has_format && all_cleaned_integer {
        return (FieldDtype::Integer, 0, DisplayFormat::Thousands, 0);
    }
    if has_format && all_cleaned_decimal {
        // Percent wins when both comma and % appear in the column.
        let fmt = if cleaned.iter().any(|(_, f)| *f == DisplayFormat::Percent) {
            DisplayFormat::Percent
        } else {
            DisplayFormat::Thousands
        };
        // Stored scale follows the CLEANED literal. For percent columns the
        // cleaned value is already the ratio (normalize_number_literal shifts
        // the decimal point two places left, "12.5%" → "0.125"), so its
        // fractional length is exactly what DECIMAL needs — no extra shift.
        let scale = cleaned
            .iter()
            .map(|(s, _)| {
                let frac = s.split('.').nth(1).unwrap_or("");
                frac.len() as u8
            })
            .max()
            .unwrap_or(0)
            .min(18);
        // Display decimals follow the SOURCE literal, not the stored ratio:
        // "12.5%" stores 0.125 (3 ratio digits) but should display 12.5%
        // (1 digit); "0.01%" stores 0.0001 but displays 0.01% (2 digits).
        let decimals = if fmt == DisplayFormat::Percent {
            values
                .iter()
                .map(|s| {
                    let pct = s.trim().trim_end_matches('%');
                    match pct.split_once('.') {
                        Some((_, f)) => f.len() as i32,
                        None => 0,
                    }
                })
                .max()
                .unwrap_or(0)
                .min(18)
        } else {
            scale.min(18) as i32
        };
        return (FieldDtype::Decimal, scale, fmt, decimals);
    }

    // ── Plain numeric fallback (unchanged behavior) ──
    // Integer first (no decimal point, no exponent, no sign issues).
    if values.iter().all(|s| s.parse::<i64>().is_ok()) {
        return (FieldDtype::Integer, 0, DisplayFormat::Plain, -1);
    }
    // Pure fixed-point decimal: optional sign, digits, dot, digits. NOT
    // scientific notation (that's float). Track the max fractional scale.
    if values.iter().all(|s| looks_like_decimal(s)) {
        let scale = values
            .iter()
            .map(|s| {
                let frac = s.split('.').nth(1).unwrap_or("");
                frac.len() as u8
            })
            .max()
            .unwrap_or(0)
            .min(18);
        return (FieldDtype::Decimal, scale, DisplayFormat::Plain, -1);
    }
    // Scientific notation / out-of-range → float.
    if values.iter().all(|s| s.parse::<f64>().is_ok()) {
        return (FieldDtype::Float, 0, DisplayFormat::Plain, -1);
    }
    if values.iter().all(|s| looks_like_datetime(s)) {
        return (FieldDtype::Timestamp, 0, DisplayFormat::Plain, -1);
    }
    if values.iter().all(|s| looks_like_date(s)) {
        return (FieldDtype::Date, 0, DisplayFormat::Plain, -1);
    }
    if values.iter().all(|s| looks_like_time(s)) {
        return (FieldDtype::Time, 0, DisplayFormat::Plain, -1);
    }
    (FieldDtype::String, 0, DisplayFormat::Plain, -1)
}

/// Boolean literals accepted at import: 1/0, true/false, yes/no, y/n, 是/否, 对/错.
fn looks_like_boolean(s: &str) -> bool {
    matches!(
        s.trim().to_ascii_lowercase().as_str(),
        "1" | "0" | "true" | "false" | "yes" | "no" | "y" | "n" | "是" | "否" | "对" | "错"
    )
}

/// Normalize a number literal that carries a display format:
///   "12,812,979" → ("12812979", Thousands)  (comma groups validated)
///   "100.0%"     → ("1.0", Percent)         (percent stored as a ratio)
///   "1,234.56%"  → ("12.3456", Percent)     (comma + percent together)
/// Anything else → None (caller keeps the raw value).
fn normalize_number_literal(s: &str) -> Option<(String, DisplayFormat)> {
    let mut fmt = DisplayFormat::Plain;
    let mut body = s.trim();
    if body.ends_with('%') {
        fmt = DisplayFormat::Percent;
        body = &body[..body.len() - 1];
    }
    let sign = if body.starts_with('-') {
        "-".to_string()
    } else {
        String::new()
    };
    let digits = body.strip_prefix('-').unwrap_or(body);
    let cleaned = if digits.contains(',') {
        if fmt == DisplayFormat::Plain {
            fmt = DisplayFormat::Thousands;
        }
        // Validate grouping: integer part must be groups of exactly 3 digits
        // (first group 1–3), and the fractional part (if any) must have no comma.
        let (int_part, frac_part) = match digits.split_once('.') {
            Some((i, f)) => (i, Some(f)),
            None => (digits, None),
        };
        if frac_part.is_some_and(|f| f.contains(',')) {
            return None;
        }
        let groups: Vec<&str> = int_part.split(',').collect();
        if groups.is_empty() || groups.iter().any(|g| g.is_empty()) {
            return None;
        }
        for (i, g) in groups.iter().enumerate() {
            let ok_len = if i == 0 { g.len() <= 3 } else { g.len() == 3 };
            if !ok_len || !g.chars().all(|c| c.is_ascii_digit()) {
                return None;
            }
        }
        Some(format!("{}{}", sign, digits.replace(',', "")))
    } else if fmt != DisplayFormat::Plain {
        Some(format!("{}{}", sign, digits))
    } else {
        None
    };
    let raw = cleaned?;

    if fmt == DisplayFormat::Percent {
        // Store the ratio (value / 100) so switching to float/decimal keeps
        // the same magnitude semantics — the display layer re-multiplies.
        // String shifting keeps the exact decimal form (no float rounding).
        Some((percent_to_ratio(&raw), fmt))
    } else {
        Some((raw, fmt))
    }
}

/// Convert a cleaned percent literal (no % sign, no commas) into its ratio
/// string by moving the decimal point two places left, e.g. "100.0" → "1.0",
/// "39.7" → "0.397". The result always keeps at least one fractional digit so
/// it stays a valid decimal literal.
fn percent_to_ratio(digits: &str) -> String {
    let neg = digits.starts_with('-');
    let body = digits.strip_prefix('-').unwrap_or(digits);
    let (int_part, frac_part) = match body.split_once('.') {
        Some((i, f)) => (i, Some(f)),
        None => (body, None),
    };
    let int = if int_part.is_empty() { "0" } else { int_part };
    let frac = frac_part.unwrap_or("");
    let int_len = int.len();

    let full = if int_len >= 2 {
        let cut = int_len - 2;
        let new_int = &int[..cut];
        let new_frac = format!("{}{}", &int[cut..], frac);
        if new_int.is_empty() {
            format!("0.{}", new_frac)
        } else {
            format!("{}.{}", new_int, new_frac)
        }
    } else {
        let zeros = 2 - int_len;
        format!("0.{}{}{}", "0".repeat(zeros), int, frac)
    };

    // Trim trailing zeros but keep at least one fractional digit.
    let mut out = full;
    while let Some(dot) = out.find('.') {
        let frac_len = out.len() - dot - 1;
        if frac_len <= 1 || !out.ends_with('0') {
            break;
        }
        out.pop();
    }
    if neg {
        format!("-{}", out)
    } else {
        out
    }
}

/// A pure fixed-point decimal: `-?digits(.digits)?`, no exponent, and not a
/// bare integer (integers are caught earlier).
fn looks_like_decimal(s: &str) -> bool {
    if s.contains(['e', 'E']) {
        return false;
    }
    let s = s.strip_prefix('-').unwrap_or(s);
    let mut parts = s.split('.');
    let int = parts.next().unwrap_or("");
    let frac = parts.next();
    if parts.next().is_some() {
        return false; // more than one dot
    }
    let int_ok = !int.is_empty() && int.chars().all(|c| c.is_ascii_digit());
    let frac_ok = match frac {
        Some(f) => !f.is_empty() && f.chars().all(|c| c.is_ascii_digit()),
        None => false, // no dot → not a decimal (would be integer)
    };
    int_ok && frac_ok
}

fn looks_like_date(s: &str) -> bool {
    // Accept YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD. Calendar-valid only:
    // 2026-02-31 previews as a date but DuckDB can't cast it, so invalid
    // day/month combinations fall back to string (import then succeeds).
    let parts: Vec<&str> = s.split(['-', '/', '.']).collect();
    if parts.len() != 3 {
        return false;
    }
    let (y, m, d) = (parts[0], parts[1], parts[2]);
    if y.len() != 4 || m.len() != 2 || d.len() != 2 {
        return false;
    }
    let (ym, mm, dm) = (
        y.parse::<u32>().ok(),
        m.parse::<u32>().ok(),
        d.parse::<u32>().ok(),
    );
    match (ym, mm, dm) {
        (Some(yv), Some(mv), Some(dv)) => {
            (1900..=2200).contains(&yv) && (1..=12).contains(&mv) && day_in_month(yv, mv, dv)
        }
        _ => false,
    }
}

/// Days in a month (leap-year aware); `d == 0` and overflow both fail.
fn day_in_month(y: u32, m: u32, d: u32) -> bool {
    let leap = (y.is_multiple_of(4) && !y.is_multiple_of(100)) || y.is_multiple_of(400);
    let days = match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if leap {
                29
            } else {
                28
            }
        }
        _ => 0,
    };
    d != 0 && d <= days
}

fn looks_like_datetime(s: &str) -> bool {
    // Date followed by a time part, e.g. "2024-01-02 03:04:05" or "2024/1/2 3:4".
    let parts: Vec<&str> = s.split_whitespace().collect();
    parts.len() == 2 && looks_like_date(parts[0]) && looks_like_time(parts[1])
}

fn looks_like_time(s: &str) -> bool {
    // HH:MM or HH:MM:SS with real ranges (24:00 is not accepted — DuckDB
    // accepts it but the preview treats it as plain text, keeping preview
    // and import consistent; 99:99 must NOT become a time).
    let seg: Vec<&str> = s.split(':').collect();
    if !(2..=3).contains(&seg.len()) {
        return false;
    }
    let nums: Vec<u32> = match seg
        .iter()
        .map(|p| p.parse::<u32>())
        .collect::<Result<_, _>>()
    {
        Ok(n) => n,
        Err(_) => return false,
    };
    let h = nums[0];
    let m = nums[1];
    if h > 23 || m > 59 {
        return false;
    }
    match nums.get(2) {
        Some(s) => *s < 60,
        None => true,
    }
}

// ── Preview builder ───────────────────────────────────────────────────────────

fn build_preview(
    path: &Path,
    table: NormalizedTable,
    limit: usize,
    sheet: Option<String>,
) -> TablePreview {
    let schema: Vec<SchemaField> = (0..table.headers.len())
        .map(|i| SchemaField {
            name: table.headers[i].clone(),
            dtype: table.dtypes[i].as_str().to_string(),
            nullable: true,
            display_format: table.display_formats[i].as_str().to_string(),
            display_decimals: table.display_decimals[i],
            display_thousands: table.display_thousands[i],
            null_display: table.null_displays[i].clone(),
            display_align: table.display_aligns[i].clone(),
            display_valign: table.display_valigns[i].clone(),
            display_max_len: table.display_max_lens[i],
            display_prefix: table.display_prefixes[i].clone(),
            display_suffix: table.display_suffixes[i].clone(),
            display_wrap: table.display_wraps[i],
            display_unit: table.display_units[i].clone(),
            display_negative: table.display_negatives[i].clone(),
            display_date_format: table.display_date_formats[i].clone(),
            display_boolean_style: table.display_boolean_styles[i].clone(),
            display_boolean_true: table.display_boolean_trues[i].clone(),
            display_boolean_false: table.display_boolean_falses[i].clone(),
            display_as_text: table.display_as_texts[i],
            semantic_role: table.semantic_roles[i].clone(),
        })
        .collect();

    let rows: Vec<serde_json::Value> = table
        .rows
        .iter()
        .take(limit)
        .map(|row| {
            let mut map = serde_json::Map::with_capacity(row.len());
            for (i, name) in table.headers.iter().enumerate() {
                let v = row.get(i).map(|s| s.as_str()).unwrap_or("");
                // Empty cells become JSON null so the preview treats them as
                // NULL — matching the persisted Parquet (DuckDB reads an empty
                // CSV field as NULL) and enabling the null-display setting.
                map.insert(
                    name.clone(),
                    if v.is_empty() {
                        serde_json::Value::Null
                    } else {
                        serde_json::Value::String(v.to_string())
                    },
                );
            }
            serde_json::Value::Object(map)
        })
        .collect();

    TablePreview {
        source_name: path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(path.to_string_lossy().as_ref())
            .to_string(),
        sheet,
        total_rows: table.total_rows,
        schema,
        rows,
        warnings: table.warnings,
    }
}

// ── CSV temp writer + DuckDB → Parquet ────────────────────────────────────────

fn write_normalized_csv(table: &NormalizedTable, path: &Path) -> Result<(), AppError> {
    let mut wtr = csv::WriterBuilder::new()
        .has_headers(false)
        .from_writer(std::io::BufWriter::new(std::fs::File::create(path)?));
    for row in &table.rows {
        let cleaned: Vec<String> = row
            .iter()
            .enumerate()
            .map(|(i, cell)| {
                let fmt = table
                    .display_formats
                    .get(i)
                    .copied()
                    .unwrap_or(DisplayFormat::Plain);
                let dtype = table.dtypes.get(i).unwrap_or(&FieldDtype::String);
                let c = clean_cell_for_import(cell, fmt);
                normalize_cell_for_import(dtype, &c)
            })
            .collect();
        wtr.write_record(&cleaned)
            .map_err(|e| AppError::Internal(format!("write temp csv: {e}")))?;
    }
    wtr.flush()
        .map_err(|e| AppError::Internal(format!("flush temp csv: {e}")))?;
    Ok(())
}

/// Normalize typed cells to the literal forms DuckDB's TRY_CAST accepts.
/// The preview parser is deliberately more permissive than DuckDB: it
/// accepts `-`/`/`/`.` date separators and Chinese booleans (是/否/对/错),
/// while DuckDB only casts ISO dates and ASCII booleans. Writing the
/// normalized form into the temp CSV keeps import semantics identical to
/// the preview; truly invalid values are left untouched so the cast guard
/// still rejects them.
fn normalize_cell_for_import(dtype: &FieldDtype, cell: &str) -> String {
    let trimmed = cell.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    match dtype {
        FieldDtype::Date => normalize_date_part(trimmed),
        FieldDtype::Timestamp => {
            let mut parts = trimmed.split_whitespace();
            match (parts.next(), parts.next()) {
                (Some(d), Some(t)) => format!("{} {}", normalize_date_part(d), t),
                (Some(d), None) => normalize_date_part(d),
                _ => trimmed.to_string(),
            }
        }
        FieldDtype::Boolean => normalize_boolean_part(trimmed),
        // TIME and everything else are passed through: DuckDB accepts both
        // `15:30:24` and `08:05` forms natively.
        _ => trimmed.to_string(),
    }
}

/// Map any recognized boolean spelling to `true`/`false`.
fn normalize_boolean_part(s: &str) -> String {
    match s.to_ascii_lowercase().as_str() {
        "1" | "true" | "yes" | "y" | "是" | "对" => "true".to_string(),
        "0" | "false" | "no" | "n" | "否" | "错" => "false".to_string(),
        _ => s.to_string(),
    }
}

/// Rewrite YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD as YYYY-MM-DD.
fn normalize_date_part(s: &str) -> String {
    let parts: Vec<&str> = s.split(['-', '/', '.']).collect();
    if parts.len() == 3 && parts[0].len() == 4 && parts[1].len() == 2 && parts[2].len() == 2 {
        format!("{}-{}-{}", parts[0], parts[1], parts[2])
    } else {
        s.to_string()
    }
}

/// Clean a cell for import. Thousands separators are stripped; percent
/// values are converted to ratios (value / 100) so the stored number keeps
/// the same magnitude semantics as float/decimal columns.
fn clean_cell_for_import(cell: &str, fmt: DisplayFormat) -> String {
    let trimmed = cell.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    match fmt {
        DisplayFormat::Thousands => trimmed.replace(',', ""),
        DisplayFormat::Percent => match trimmed.strip_suffix('%') {
            Some(num) => percent_to_ratio(&num.replace(',', "")),
            None => trimmed.to_string(),
        },
        DisplayFormat::Scientific | DisplayFormat::Plain => trimmed.to_string(),
    }
}

fn copy_csv_to_parquet(
    duck: &duckdb::Connection,
    table: &NormalizedTable,
    csv_path: &Path,
    parquet_path: &Path,
) -> Result<(), AppError> {
    // Read the temp CSV as explicit all-VARCHAR columns. We supply the column
    // names ourselves because DuckDB's auto-generated names zero-pad by width
    // (column00.. when >=10 columns), which broke positional references.
    let col_count = table.headers.len();
    let names_sql: Vec<String> = (0..col_count).map(|i| format!("'column_{i}'")).collect();
    let read_expr = format!(
        "read_csv('{}', header=false, all_varchar=true, names=[{}])",
        escape_sql(&csv_path.to_string_lossy()),
        names_sql.join(", ")
    );

    // Build SELECT with TRY_CAST per column and final header aliases.
    let cols: Vec<String> = table
        .headers
        .iter()
        .zip(table.dtypes.iter())
        .zip(table.decimal_scales.iter())
        .enumerate()
        .map(|(i, ((name, dtype), scale))| {
            let src = format!("column_{i}");
            let cast = duckdb_type(dtype, *scale)
                .map(|t| format!("TRY_CAST({src} AS {t})"))
                .unwrap_or(src);
            format!("{cast} AS {}", quote_ident(name))
        })
        .collect();

    // Guard against silent data loss: before writing, count non-empty rows
    // whose TRY_CAST would fail. Any failure must reject the import instead of
    // writing NULLs (TRY_CAST swallows errors otherwise).
    //
    // All columns are checked in ONE scan (`COUNT(*) FILTER (...)` per column).
    // The previous per-column loop re-read the whole temp CSV once per column
    // (`FROM {read_expr}` inside each query), i.e. O(columns) full re-parses —
    // that dominated import time on wide files (~58s for 60 columns).
    let mut guarded: Vec<(usize, String)> = Vec::new();
    let mut guard_exprs: Vec<String> = Vec::new();
    for (i, dtype) in table.dtypes.iter().enumerate() {
        if let Some(target) = duckdb_type(dtype, 18) {
            guard_exprs.push(format!(
                "COUNT(*) FILTER (WHERE column_{i} IS NOT NULL \
                   AND TRIM(column_{i}) <> '' \
                   AND TRY_CAST(column_{i} AS {target}) IS NULL)"
            ));
            guarded.push((i, target));
        }
    }
    if !guard_exprs.is_empty() {
        let guard_sql = format!("SELECT {} FROM {read_expr};", guard_exprs.join(", "));
        let n = guarded.len();
        let counts: Vec<i64> = duck
            .query_row(&guard_sql, [], |r| {
                let mut v = Vec::with_capacity(n);
                for i in 0..n {
                    v.push(r.get::<_, i64>(i)?);
                }
                Ok(v)
            })
            .map_err(|e| AppError::Internal(format!("cast guard: {e}")))?;
        for (k, (i, target)) in guarded.iter().enumerate() {
            if counts[k] > 0 {
                return Err(AppError::InvalidInput(format!(
                    "第 {} 列（{}）有 {} 行无法转换为 {}，导入已取消（不会写入空白值）",
                    i + 1,
                    table.headers[*i],
                    counts[k],
                    target
                )));
            }
        }
    }

    let sql = format!(
        "COPY (SELECT {} FROM {read_expr}) TO '{}' (FORMAT PARQUET, COMPRESSION SNAPPY);",
        cols.join(", "),
        escape_sql(&parquet_path.to_string_lossy())
    );

    duck.execute_batch(&sql)
        .map_err(|e| AppError::InvalidInput(format!("write parquet failed: {e}")))?;

    let _ = std::io::stdout().flush();
    Ok(())
}

/// The parquet filename for a version (workspace layout).
pub(crate) fn version_parquet(version_id: &str) -> String {
    format!("data_{version_id}.parquet")
}

/// The temporary parquet filename written before the atomic rename.
pub(crate) fn version_parquet_tmp(version_id: &str) -> String {
    format!("data_{version_id}.parquet.tmp")
}

/// Map a `FieldDtype` to a DuckDB cast target. `None` = keep VARCHAR.
pub(crate) fn duckdb_type(dtype: &FieldDtype, scale: u8) -> Option<String> {
    match dtype {
        FieldDtype::Integer => Some("BIGINT".to_string()),
        FieldDtype::Decimal => Some(format!("DECIMAL(38,{})", scale.max(1))),
        FieldDtype::Float => Some("DOUBLE".to_string()),
        FieldDtype::Boolean => Some("BOOLEAN".to_string()),
        FieldDtype::Date => Some("DATE".to_string()),
        FieldDtype::Time => Some("TIME".to_string()),
        FieldDtype::Timestamp => Some("TIMESTAMP".to_string()),
        FieldDtype::Json => Some("JSON".to_string()),
        FieldDtype::String | FieldDtype::Unknown => None,
    }
}

fn escape_sql(s: &str) -> String {
    s.replace('\\', "/").replace('\'', "''")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::dataset_field::FieldDtype;
    use std::io::Write;

    fn make_json(content: &str, suffix: &str) -> tempfile::NamedTempFile {
        let mut f = tempfile::NamedTempFile::with_suffix(suffix).unwrap();
        f.write_all(content.as_bytes()).unwrap();
        f
    }

    fn make_csv(content: &str) -> tempfile::NamedTempFile {
        let mut f = tempfile::NamedTempFile::with_suffix(".csv").unwrap();
        f.write_all(content.as_bytes()).unwrap();
        f
    }

    fn paste_source(text: &str, delimiter: u8) -> TableSource {
        TableSource::Paste {
            text: text.to_string(),
            delimiter,
        }
    }

    #[test]
    fn preview_csv_default_config() {
        let f = make_csv("id,name,score\n1,Alice,9.5\n2,Bob,8.0\n");
        let preview = preview_table_file(f.path(), &ImportConfig::default(), 100).unwrap();
        assert_eq!(preview.total_rows, 2);
        assert_eq!(preview.schema.len(), 3);
        assert_eq!(preview.schema[0].name, "id");
        assert_eq!(preview.schema[2].dtype, "decimal");
        assert_eq!(preview.rows.len(), 2);
    }

    #[test]
    fn preview_json_objects_and_nested_values() {
        let f = make_json(
            r#"[{"id":1,"name":"Alice","tags":["a","b"],"meta":{"x":true}},{"id":2,"name":"Bob","extra":null}]"#,
            ".json",
        );
        let preview = preview_table_file(f.path(), &ImportConfig::default(), 100).unwrap();
        assert_eq!(preview.total_rows, 2);
        let names: Vec<&str> = preview.schema.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, ["id", "meta", "name", "tags", "extra"]);
        assert_eq!(preview.rows[0]["tags"].as_str(), Some(r#"["a","b"]"#));
        assert_eq!(preview.rows[0]["meta"].as_str(), Some(r#"{"x":true}"#));
        assert!(preview.rows[1]["extra"].is_null());
    }

    #[test]
    fn preview_json_lines_and_wrapped_array() {
        let lines = make_json("{\"id\":1}\n{\"id\":2,\"name\":\"B\"}\n", ".jsonl");
        let preview = preview_table_file(lines.path(), &ImportConfig::default(), 100).unwrap();
        assert_eq!(preview.total_rows, 2);
        let names: Vec<&str> = preview.schema.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, ["id", "name"]);

        let wrapped = make_json(r#"{"data":[{"a":1},{"a":2}]}"#, ".json");
        let preview = preview_table_file(wrapped.path(), &ImportConfig::default(), 100).unwrap();
        assert_eq!(preview.total_rows, 2);
        assert_eq!(preview.schema[0].name, "a");
    }

    #[test]
    fn preview_json_array_of_arrays_uses_first_row_as_header() {
        let f = make_json(r#"[["id","name"],[1,"A"],[2,"B"]]"#, ".json");
        let preview = preview_table_file(f.path(), &ImportConfig::default(), 100).unwrap();
        assert_eq!(preview.total_rows, 2);
        let names: Vec<&str> = preview.schema.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, ["id", "name"]);
    }

    #[test]
    fn preview_skips_rows_before_header_and_between() {
        // Row 1 is a title, row 2 the header, row 3 a subtitle, data from row 4.
        let f = make_csv("月度报表\nid,amount\n单位:元\n1,10\n2,20\n");
        let cfg = ImportConfig {
            header_row: 2,
            data_start_row: 4,
            ..Default::default()
        };
        let preview = preview_table_file(f.path(), &cfg, 100).unwrap();
        assert_eq!(preview.total_rows, 2);
        assert_eq!(preview.schema[0].name, "id");
        assert_eq!(preview.rows.len(), 2);
        assert_eq!(preview.rows[0]["amount"], "10");
    }

    #[test]
    fn empty_headers_are_auto_named_and_warned() {
        let f = make_csv("id,,score\n1,x,5\n");
        let preview = preview_table_file(f.path(), &ImportConfig::default(), 100).unwrap();
        assert_eq!(preview.schema[1].name, "column_2");
        assert!(
            preview.warnings.iter().any(|w| w.contains("column_2")),
            "expected warning about auto-named column, got {:#?}",
            preview.warnings
        );
    }

    #[test]
    fn duplicate_headers_are_deduplicated() {
        let f = make_csv("a,a,a\n1,2,3\n");
        let preview = preview_table_file(f.path(), &ImportConfig::default(), 100).unwrap();
        let names: Vec<&str> = preview.schema.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, vec!["a", "a_2", "a_3"]);
        assert!(
            preview.warnings.iter().any(|w| w.contains("重复")),
            "expected duplicate warning, got {:#?}",
            preview.warnings
        );
    }

    /// 「预览时看到的」与「导入时落库的」必须是同一份推断（五条来源共用一个入口）。
    ///
    /// 这里钉住 `infer_preview_fields`（查询 / 插件来源的预览调它）在几种最容易漂的输入上给出的
    /// dtype + 显示格式 + 小数位 + 日期预设。
    #[test]
    fn preview_fields_share_the_same_inference() {
        let headers: Vec<String> = ["金额", "占比", "日期", "时刻", "是否有效", "站点"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        let rows: Vec<Vec<String>> = [
            ["1,234", "12.5%", "2026-08-19", "15:30:24", "是", "上海"],
            ["2,000", "0.5%", "2026-08-20", "16:00:00", "否", "北京"],
        ]
        .iter()
        .map(|r| r.iter().map(|s| s.to_string()).collect())
        .collect();

        let fields = infer_preview_fields(&headers, &rows);
        let got: Vec<(&str, &str, i32, &str)> = fields
            .iter()
            .map(|f| {
                (
                    f.dtype.as_str(),
                    f.display_format.as_str(),
                    f.display_decimals,
                    f.display_date_format.as_str(),
                )
            })
            .collect();
        assert_eq!(
            got,
            vec![
                // 千分位：字面量带逗号 → 整数 + thousands
                ("integer", "thousands", 0, "iso"),
                // 百分比：字面量带 % → 小数 + percent，小数位跟着**源字面量**（12.5% → 1 位）
                ("decimal", "percent", 1, "iso"),
                // 日期/时刻：类型对了就给配套的默认显示格式
                ("date", "plain", -1, "iso"),
                ("time", "plain", -1, "time"),
                // 是/否 → 布尔（默认 yesno）
                ("boolean", "plain", -1, "iso"),
                ("string", "plain", -1, "iso"),
            ],
            "got {fields:?}"
        );
        assert!(fields.iter().all(|f| f.display_boolean_style == "yesno"));
        assert!(fields.iter().all(|f| f.display_align == "auto"));
        assert!(fields.iter().all(|f| f.nullable));
    }

    /// 空表不 panic，也不凭空造格式（查询的空结果、空报表都会走到这里）。
    #[test]
    fn preview_fields_handle_empty_rows() {
        let fields = infer_preview_fields(&["a".to_string(), "b".to_string()], &[]);
        assert_eq!(fields.len(), 2);
        assert!(fields.iter().all(|f| f.dtype == "string"));
        assert!(fields.iter().all(|f| f.display_format == "plain"));
    }

    #[test]
    fn infers_thousands_and_percent_formats() {
        // 12,812,979 (thousands) + 100.0% (percent) both normalize.
        let rows = [
            vec!["12,812,979".to_string(), "100.0%".to_string()],
            vec!["1,234".to_string(), "39.7%".to_string()],
        ];
        let sample: Vec<&Vec<String>> = rows.iter().collect();
        let (dtype, _scale, fmt, _dec) = infer_column_dtype(&sample, 0);
        assert_eq!(dtype, FieldDtype::Integer);
        assert_eq!(fmt, DisplayFormat::Thousands);
        let (dtype2, _scale2, fmt2, _dec2) = infer_column_dtype(&sample, 1);
        assert_eq!(dtype2, FieldDtype::Decimal);
        assert_eq!(fmt2, DisplayFormat::Percent);
    }

    #[test]
    fn infers_boolean_literals() {
        // 1/0, 是/否, true/false, yes/no all become Boolean.
        let cases: [(&[&str], &[&str]); 4] = [
            (&["1", "0", "1", "0"], &["1", "0"]),
            (&["是", "否", "是"], &["是", "否"]),
            (&["true", "false", "TRUE"], &["true", "false"]),
            (&["yes", "no", "y", "n"], &["yes", "no"]),
        ];
        for (all, two) in cases {
            let rows: Vec<Vec<String>> = all.iter().map(|v| vec![v.to_string()]).collect();
            let sample: Vec<&Vec<String>> = rows.iter().collect();
            let (dtype, _, _, _) = infer_column_dtype(&sample, 0);
            assert_eq!(dtype, FieldDtype::Boolean, "for {all:?}");
            let rows2: Vec<Vec<String>> = two.iter().map(|v| vec![v.to_string()]).collect();
            let sample2: Vec<&Vec<String>> = rows2.iter().collect();
            assert_eq!(infer_column_dtype(&sample2, 0).0, FieldDtype::Boolean);
        }
        // A mixed numeric column (id 1,2,3) must NOT become boolean.
        let rows = [
            vec!["1".to_string()],
            vec!["2".to_string()],
            vec!["3".to_string()],
        ];
        let sample: Vec<&Vec<String>> = rows.iter().collect();
        assert_eq!(infer_column_dtype(&sample, 0).0, FieldDtype::Integer);
    }

    #[test]
    fn temporal_default_display_formats_match_dtype() {
        // time → 'time', timestamp → 'datetime', date → 'iso' in the preview schema.
        let rows = [vec![
            "15:30:24".to_string(),
            "2026-08-19 15:30:24".to_string(),
            "2026-08-19".to_string(),
        ]];
        let sample: Vec<&Vec<String>> = rows.iter().collect();
        assert_eq!(infer_column_dtype(&sample, 0).0, FieldDtype::Time);
        assert_eq!(infer_column_dtype(&sample, 1).0, FieldDtype::Timestamp);
        assert_eq!(infer_column_dtype(&sample, 2).0, FieldDtype::Date);
    }

    #[test]
    fn detects_semicolon_delimited_csv() {
        let f = make_csv("a;b;c\n1;2;3\n4;5;6\n");
        let preview = preview_table_file(f.path(), &ImportConfig::default(), 100).unwrap();
        assert_eq!(
            preview.schema.len(),
            3,
            "should split on ; — schema: {:?}",
            preview
                .schema
                .iter()
                .map(|s| s.name.clone())
                .collect::<Vec<_>>()
        );
        assert_eq!(preview.rows.len(), 2);
    }

    #[test]
    fn reads_gbk_encoded_csv() {
        // "名称,数值\n华东,12.5" encoded as GBK bytes.
        let header = "名称,数值\n华东,12.5\n";
        let gbk = encoding_rs::GBK.encode(header).0.into_owned();
        let f = tempfile::Builder::new().suffix(".csv").tempfile().unwrap();
        std::fs::write(f.path(), &gbk).unwrap();
        let cfg = ImportConfig {
            encoding: Some("gbk".into()),
            ..Default::default()
        };
        let preview = preview_table_file(f.path(), &cfg, 100).unwrap();
        assert_eq!(preview.schema[0].name, "名称");
        assert_eq!(preview.rows[0].get("名称").unwrap(), "华东");
    }

    #[test]
    fn preview_empty_cells_become_null() {
        let f = make_csv("a,b\n1,\n,2\n");
        let preview = preview_table_file(f.path(), &ImportConfig::default(), 100).unwrap();
        let rows = preview.rows;
        assert!(
            rows[0].get("b").unwrap().is_null(),
            "row0.b should be null: {:?}",
            rows[0]
        );
        assert!(
            rows[1].get("a").unwrap().is_null(),
            "row1.a should be null: {:?}",
            rows[1]
        );
        assert_eq!(rows[0].get("a").unwrap(), "1");
        assert_eq!(rows[1].get("b").unwrap(), "2");
    }

    #[test]
    fn infers_pure_time_column() {
        let rows = [
            vec!["15:30:24".to_string()],
            vec!["08:05".to_string()],
            vec!["23:59:59".to_string()],
        ];
        let sample: Vec<&Vec<String>> = rows.iter().collect();
        assert_eq!(infer_column_dtype(&sample, 0).0, FieldDtype::Time);
    }

    #[test]
    fn percent_decimals_follow_the_source_literal() {
        // Display decimals come from the % literal, not the stored ratio:
        // 12.5% stores 0.125 (3 digits) but displays with 1 decimal.
        let rows = [vec!["12.5%".to_string()], vec!["39.7%".to_string()]];
        let sample: Vec<&Vec<String>> = rows.iter().collect();
        let (dtype, _scale, fmt, dec) = infer_column_dtype(&sample, 0);
        assert_eq!(dtype, FieldDtype::Decimal);
        assert_eq!(fmt, DisplayFormat::Percent);
        assert_eq!(dec, 1);

        // 0.01% → 2 display decimals (even though the ratio has 4 digits).
        let rows2 = [vec!["0.01%".to_string()], vec!["0.05%".to_string()]];
        let sample2: Vec<&Vec<String>> = rows2.iter().collect();
        let (_, _, _, dec2) = infer_column_dtype(&sample2, 0);
        assert_eq!(dec2, 2);

        // Integer percents → 0 display decimals.
        let rows3 = [vec!["12%".to_string()], vec!["100%".to_string()]];
        let sample3: Vec<&Vec<String>> = rows3.iter().collect();
        let (_, _, _, dec3) = infer_column_dtype(&sample3, 0);
        assert_eq!(dec3, 0);
    }

    #[test]
    fn invalid_thousands_grouping_stays_string() {
        // "1,23" is not valid grouping -> column stays String.
        let rows = [vec!["1,23".to_string()], vec!["4,56".to_string()]];
        let sample: Vec<&Vec<String>> = rows.iter().collect();
        let (dtype, _scale, _fmt, _dec) = infer_column_dtype(&sample, 0);
        assert_eq!(dtype, FieldDtype::String);
    }

    #[test]
    fn percent_scale_covers_the_stored_ratio() {
        // The stored ratio moves the decimal point two places left, so the
        // DECIMAL scale must be frac_len + 2 — otherwise DuckDB rounds the
        // stored value silently (0.105 → 0.1 in DECIMAL(38,1)).
        let rows = [vec!["12.5%".to_string()], vec!["39.7%".to_string()]];
        let sample: Vec<&Vec<String>> = rows.iter().collect();
        let (_, scale, fmt, _) = infer_column_dtype(&sample, 0);
        assert_eq!(fmt, DisplayFormat::Percent);
        assert_eq!(scale, 3); // 1 fraction digit + 2 shift digits

        let rows2 = [vec!["0.01%".to_string()], vec!["0.05%".to_string()]];
        let sample2: Vec<&Vec<String>> = rows2.iter().collect();
        assert_eq!(infer_column_dtype(&sample2, 0).1, 4);

        let rows3 = [vec!["12%".to_string()], vec!["100%".to_string()]];
        let sample3: Vec<&Vec<String>> = rows3.iter().collect();
        assert_eq!(infer_column_dtype(&sample3, 0).1, 2);
    }

    #[test]
    fn invalid_calendar_dates_stay_string() {
        // 2026-02-31 previews as a date under the old (1..=31) check but
        // DuckDB can't cast it → the import guard would abort. Calendar
        // validation makes such columns plain strings instead.
        let bad = [vec!["2026-02-31".to_string()]];
        let sample_bad: Vec<&Vec<String>> = bad.iter().collect();
        assert_eq!(infer_column_dtype(&sample_bad, 0).0, FieldDtype::String);

        // 2026 is not a leap year → Feb 29 is invalid there…
        let not_leap = [vec!["2026-02-29".to_string()]];
        let sample_nl: Vec<&Vec<String>> = not_leap.iter().collect();
        assert_eq!(infer_column_dtype(&sample_nl, 0).0, FieldDtype::String);

        // …but 2024 is → still a real date.
        let leap = [vec!["2024-02-29".to_string()]];
        let sample_l: Vec<&Vec<String>> = leap.iter().collect();
        assert_eq!(infer_column_dtype(&sample_l, 0).0, FieldDtype::Date);
    }

    #[test]
    fn out_of_range_times_stay_string() {
        let good = [vec!["15:30:24".to_string()], vec!["08:05".to_string()]];
        let sample_g: Vec<&Vec<String>> = good.iter().collect();
        assert_eq!(infer_column_dtype(&sample_g, 0).0, FieldDtype::Time);

        let bad = [vec!["99:99".to_string()], vec!["12:60".to_string()]];
        let sample_b: Vec<&Vec<String>> = bad.iter().collect();
        assert_eq!(infer_column_dtype(&sample_b, 0).0, FieldDtype::String);

        let midnight = [vec!["24:00:00".to_string()]];
        let sample_m: Vec<&Vec<String>> = midnight.iter().collect();
        assert_eq!(infer_column_dtype(&sample_m, 0).0, FieldDtype::String);
    }

    #[test]
    fn invalid_temporal_values_fall_back_to_string_and_percent_keeps_precision() {
        // 2026-02-31 and 99:99 would previously preview as date/time yet
        // abort the import at the DuckDB cast guard. Calendar/range
        // validation now infers string for those columns; the percent
        // column keeps its exact ratio (no DECIMAL rounding).
        let f = make_csv(
            "id,pct_col,date_col,time_col\n\
             1,12.5%,2026-08-19,15:30:24\n\
             2,99.7%,2026-02-31,99:99\n",
        );
        let dir = tempfile::tempdir().unwrap();
        let result = import_table(
            &TableSource::File(f.path().to_path_buf()),
            &ImportConfig::default(),
            "csv-ver-1",
            dir.path(),
            |_, _, _| {},
            || false,
        )
        .expect("import must succeed with invalid temporal values falling back to string");
        assert_eq!(result.row_count, 2);
        assert_eq!(result.fields[1].dtype, FieldDtype::Decimal);
        assert_eq!(result.fields[2].dtype, FieldDtype::String);
        assert_eq!(result.fields[3].dtype, FieldDtype::String);

        let duck = duckdb::Connection::open_in_memory().unwrap();
        let path = dir.path().join("data_csv-ver-1.parquet");
        let mut stmt = duck
            .prepare(
                "SELECT CAST(pct_col AS DOUBLE), date_col, time_col \
                 FROM read_parquet(?1) ORDER BY id",
            )
            .unwrap();
        let rows: Vec<(f64, String, String)> = stmt
            .query_map([path.to_string_lossy().to_string()], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(
            rows[0],
            (0.125, "2026-08-19".to_string(), "15:30:24".to_string())
        );
        assert_eq!(
            rows[1],
            (0.997, "2026-02-31".to_string(), "99:99".to_string())
        );
    }

    #[test]
    fn normalize_number_literal_cases() {
        assert_eq!(
            normalize_number_literal("12,812,979"),
            Some(("12812979".to_string(), DisplayFormat::Thousands))
        );
        assert_eq!(
            normalize_number_literal("100.0%"),
            Some(("1.0".to_string(), DisplayFormat::Percent))
        );
        assert_eq!(
            normalize_number_literal("1,234.56%"),
            Some(("12.3456".to_string(), DisplayFormat::Percent))
        );
        assert_eq!(normalize_number_literal("plain"), None);
        assert_eq!(normalize_number_literal("1,23"), None);
    }

    #[test]
    fn paste_preview_infers_thousands() {
        let preview = preview_paste_text(
            "amount
12,812,979
3,057,480
",
            b'\t',
            &ImportConfig::default(),
            100,
        )
        .unwrap();
        assert_eq!(preview.schema[0].dtype, "integer");
    }

    #[test]
    fn dtype_override_applies_to_schema() {
        let f = make_csv("id,price\n1,9.5\n2,8.0\n");
        let cfg = ImportConfig {
            fields: vec![crate::domain::import_config::FieldOverride {
                ordinal: 1,
                name: Some("price_int".into()),
                dtype: Some("integer".into()),
                display_format: None,
                display_decimals: None,
                display_thousands: None,
                null_display: None,
                display_align: None,
                display_valign: None,
                display_max_len: None,
                display_prefix: None,
                display_suffix: None,
                display_wrap: None,
                display_unit: None,
                display_negative: None,
                display_date_format: None,
                display_boolean_style: None,
                display_boolean_true: None,
                display_boolean_false: None,
                display_as_text: None,
                semantic_role: None,
            }],
            ..Default::default()
        };
        let preview = preview_table_file(f.path(), &cfg, 100).unwrap();
        assert_eq!(preview.schema[1].name, "price_int");
        assert_eq!(preview.schema[1].dtype, "integer");
    }

    #[test]
    fn header_row_out_of_range_errors() {
        let f = make_csv("a,b\n1,2\n");
        let cfg = ImportConfig {
            header_row: 5,
            ..Default::default()
        };
        let err = preview_table_file(f.path(), &cfg, 100).unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)));
    }

    #[test]
    fn xlsx_lists_all_sheets_with_samples() {
        let mut wb = rust_xlsxwriter::Workbook::new();
        let mut s1 = rust_xlsxwriter::Worksheet::new();
        s1.set_name("销售").unwrap();
        s1.write(0, 0, "id").unwrap();
        s1.write(0, 1, "amount").unwrap();
        s1.write(1, 0, 1).unwrap();
        s1.write(1, 1, 10).unwrap();
        let mut s2 = rust_xlsxwriter::Worksheet::new();
        s2.set_name("订单").unwrap();
        s2.write(0, 0, "sku").unwrap();
        s2.write(0, 1, "qty").unwrap();
        s2.write(1, 0, "A1").unwrap();
        s2.write(1, 1, 5).unwrap();
        wb.push_worksheet(s1);
        wb.push_worksheet(s2);
        let mut f = tempfile::NamedTempFile::with_suffix(".xlsx").unwrap();
        wb.save_to_writer(&mut f).unwrap();

        let sheets = xlsx_sheets(f.path()).unwrap();
        assert_eq!(sheets.len(), 2);
        assert_eq!(sheets[0].name, "销售");
        assert_eq!(sheets[0].sample[0], vec!["id", "amount"]);
        assert_eq!(sheets[1].name, "订单");
    }

    #[test]
    fn xlsx_picks_sheet_by_name() {
        let mut wb = rust_xlsxwriter::Workbook::new();
        let mut s1 = rust_xlsxwriter::Worksheet::new();
        s1.set_name("销售").unwrap();
        s1.write(0, 0, "id").unwrap();
        s1.write(0, 1, "amount").unwrap();
        s1.write(1, 0, 1).unwrap();
        s1.write(1, 1, 10).unwrap();
        let mut s2 = rust_xlsxwriter::Worksheet::new();
        s2.set_name("订单").unwrap();
        s2.write(0, 0, "sku").unwrap();
        s2.write(0, 1, "qty").unwrap();
        s2.write(1, 0, "A1").unwrap();
        s2.write(1, 1, 5).unwrap();
        s2.write(2, 0, "B2").unwrap();
        s2.write(2, 1, 7).unwrap();
        wb.push_worksheet(s1);
        wb.push_worksheet(s2);
        let mut f = tempfile::NamedTempFile::with_suffix(".xlsx").unwrap();
        wb.save_to_writer(&mut f).unwrap();

        let cfg = ImportConfig {
            sheet_name: Some("订单".into()),
            ..Default::default()
        };
        let preview = preview_table_file(f.path(), &cfg, 100).unwrap();
        assert_eq!(preview.sheet.as_deref(), Some("订单"));
        assert_eq!(preview.total_rows, 2);
        assert_eq!(preview.schema[0].name, "sku");
    }

    #[test]
    fn xlsx_unknown_sheet_errors() {
        let mut wb = rust_xlsxwriter::Workbook::new();
        let mut s = rust_xlsxwriter::Worksheet::new();
        s.set_name("数据").unwrap();
        s.write(0, 0, "a").unwrap();
        wb.push_worksheet(s);
        let mut f = tempfile::NamedTempFile::with_suffix(".xlsx").unwrap();
        wb.save_to_writer(&mut f).unwrap();

        let cfg = ImportConfig {
            sheet_name: Some("不存在".into()),
            ..Default::default()
        };
        let err = preview_table_file(f.path(), &cfg, 100).unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)));
    }

    #[test]
    fn xlsx_merged_cells_produce_warning() {
        let mut wb = rust_xlsxwriter::Workbook::new();
        let mut s = rust_xlsxwriter::Worksheet::new();
        s.set_name("数据").unwrap();
        s.write(0, 0, "id").unwrap();
        s.write(0, 1, "group").unwrap();
        s.write(1, 0, 1).unwrap();
        s.write(2, 0, 2).unwrap();
        // Merge B2:B3 — the non-anchor cell reads empty.
        s.merge_range(1, 1, 2, 1, "A", &rust_xlsxwriter::Format::new())
            .unwrap();
        wb.push_worksheet(s);
        let mut f = tempfile::NamedTempFile::with_suffix(".xlsx").unwrap();
        wb.save_to_writer(&mut f).unwrap();

        let preview = preview_table_file(f.path(), &ImportConfig::default(), 100).unwrap();
        assert!(
            preview.warnings.iter().any(|w| w.contains("合并单元格")),
            "expected merged-cell warning, got {:#?}",
            preview.warnings
        );
    }

    #[test]
    fn paste_tsv_preview_and_import() {
        let text = "name\tvalue\nA\t1\nB\t2\n";
        let cfg = ImportConfig::default();
        let preview = preview_paste_text(text, b'\t', &cfg, 100).unwrap();
        assert_eq!(preview.total_rows, 2);
        assert_eq!(preview.schema[0].name, "name");

        let dir = tempfile::tempdir().unwrap();
        let result = import_table(
            &paste_source(text, b'\t'),
            &cfg,
            "paste-ver-1",
            dir.path(),
            |_, _, _| {},
            || false,
        )
        .unwrap();
        assert_eq!(result.row_count, 2);
        assert!(result.parquet_path.exists());
        assert_eq!(result.fields[0].name, "name");
        assert_eq!(result.fields[1].dtype, FieldDtype::Integer);
    }

    #[test]
    fn import_table_writes_parquet_with_override_dtype() {
        let f = make_csv("id,amount\n1,10.5\n2,20.5\n");
        let cfg = ImportConfig {
            fields: vec![crate::domain::import_config::FieldOverride {
                ordinal: 1,
                name: Some("amount".into()),
                dtype: Some("float".into()),
                display_format: None,
                display_decimals: None,
                display_thousands: None,
                null_display: None,
                display_align: None,
                display_valign: None,
                display_max_len: None,
                display_prefix: None,
                display_suffix: None,
                display_wrap: None,
                display_unit: None,
                display_negative: None,
                display_date_format: None,
                display_boolean_style: None,
                display_boolean_true: None,
                display_boolean_false: None,
                display_as_text: None,
                semantic_role: None,
            }],
            ..Default::default()
        };
        let dir = tempfile::tempdir().unwrap();
        let result = import_table(
            &TableSource::File(f.path().to_path_buf()),
            &cfg,
            "csv-ver-1",
            dir.path(),
            |_, _, _| {},
            || false,
        )
        .unwrap();
        assert_eq!(result.row_count, 2);
        assert_eq!(result.fields[1].dtype, FieldDtype::Float);
    }

    #[test]
    fn import_many_columns_keeps_positional_reference() {
        // Regression: DuckDB auto-names all-varchar CSV columns with zero-padding
        // once there are >= 10 columns (column00..), which broke the SQL that
        // referenced column0..N. We now supply explicit names.
        let mut header = String::from("c0");
        let mut row = String::from("1");
        for i in 1..14 {
            header.push_str(&format!(",c{i}"));
            row.push_str(&format!(",{}", i + 1));
        }
        header.push('\n');
        row.push('\n');
        let f = make_csv(&format!("{header}{row}{row}"));
        let dir = tempfile::tempdir().unwrap();
        let result = import_table(
            &TableSource::File(f.path().to_path_buf()),
            &ImportConfig::default(),
            "wide-ver-1",
            dir.path(),
            |_, _, _| {},
            || false,
        )
        .unwrap();
        assert_eq!(result.row_count, 2);
        assert_eq!(result.fields.len(), 14);
        assert_eq!(result.fields[13].name, "c13");
        assert!(result.parquet_path.exists());
    }

    #[test]
    fn import_xlsx_roundtrip() {
        let mut wb = rust_xlsxwriter::Workbook::new();
        let mut s = rust_xlsxwriter::Worksheet::new();
        s.set_name("数据").unwrap();
        s.write(0, 0, "id").unwrap();
        s.write(0, 1, "name").unwrap();
        s.write(0, 2, "score").unwrap();
        s.write(1, 0, 1).unwrap();
        s.write(1, 1, "Alice").unwrap();
        s.write(1, 2, 9.5).unwrap();
        s.write(2, 0, 2).unwrap();
        s.write(2, 1, "Bob").unwrap();
        s.write(2, 2, 8.0).unwrap();
        wb.push_worksheet(s);
        let mut f = tempfile::NamedTempFile::with_suffix(".xlsx").unwrap();
        wb.save_to_writer(&mut f).unwrap();

        let dir = tempfile::tempdir().unwrap();
        let result = import_table(
            &TableSource::File(f.path().to_path_buf()),
            &ImportConfig::default(),
            "xlsx-ver-1",
            dir.path(),
            |_, _, _| {},
            || false,
        )
        .unwrap();
        assert_eq!(result.row_count, 2);
        assert!(result.parquet_path.exists());
        assert_eq!(result.fields.len(), 3);
        assert_eq!(result.fields[0].name, "id");
        assert_eq!(result.fields[0].dtype, FieldDtype::Integer);
        // 9.5 (decimal) + 8.0 (round-trips as "8") → mixed int/decimal → Float.
        assert_eq!(result.fields[2].dtype, FieldDtype::Float);
    }

    #[test]
    fn import_cancelled_cleans_up_tmp_files() {
        let f = make_csv("id,val\n1,a\n2,b\n");
        let dir = tempfile::tempdir().unwrap();
        let ver_id = "cancel-ver";
        let mut calls = 0usize;
        let result = import_table(
            &TableSource::File(f.path().to_path_buf()),
            &ImportConfig::default(),
            ver_id,
            dir.path(),
            |_, _, _| {},
            || {
                calls += 1;
                calls >= 2
            },
        );
        assert!(result.is_err());
        let parquet_tmp = dir.path().join(format!("data_{ver_id}.parquet.tmp"));
        let csv_tmp = dir.path().join(format!("normalized_{ver_id}.csv.tmp"));
        assert!(
            !parquet_tmp.exists(),
            "parquet temp must be cleaned up after cancel"
        );
        assert!(
            !csv_tmp.exists(),
            "normalized csv temp must be cleaned up after cancel"
        );
    }
}

#[cfg(test)]
mod temporal_normalize_tests {
    use super::*;

    #[test]
    fn date_cells_normalize_all_separators_to_iso() {
        // Preview accepts -, / and . separators; DuckDB only casts ISO — so
        // every form must be rewritten to YYYY-MM-DD before the parquet copy.
        assert_eq!(
            normalize_cell_for_import(&FieldDtype::Date, "2026-08-19"),
            "2026-08-19"
        );
        assert_eq!(
            normalize_cell_for_import(&FieldDtype::Date, "2026/08/20"),
            "2026-08-20"
        );
        assert_eq!(
            normalize_cell_for_import(&FieldDtype::Date, "2026.08.21"),
            "2026-08-21"
        );
    }

    #[test]
    fn timestamp_cells_normalize_only_the_date_part() {
        assert_eq!(
            normalize_cell_for_import(&FieldDtype::Timestamp, "2026/08/20 08:05"),
            "2026-08-20 08:05"
        );
        assert_eq!(
            normalize_cell_for_import(&FieldDtype::Timestamp, "2026.08.21 23:59:59"),
            "2026-08-21 23:59:59"
        );
        assert_eq!(
            normalize_cell_for_import(&FieldDtype::Timestamp, "2026-08-22 12:00:12"),
            "2026-08-22 12:00:12"
        );
    }

    #[test]
    fn time_and_non_temporal_cells_pass_through_untouched() {
        assert_eq!(
            normalize_cell_for_import(&FieldDtype::Time, "15:30:24"),
            "15:30:24"
        );
        assert_eq!(
            normalize_cell_for_import(&FieldDtype::String, "2026.08.21"),
            "2026.08.21"
        );
        assert_eq!(
            normalize_cell_for_import(&FieldDtype::Decimal, "1,234.5"),
            "1,234.5"
        );
    }

    #[test]
    fn chinese_booleans_normalize_to_ascii_for_duckdb() {
        // DuckDB TRY_CAST accepts true/false/1/0/yes/no but NOT 是/否/对/错 —
        // the preview recognizes them, so the temp CSV must spell them out.
        assert_eq!(
            normalize_cell_for_import(&FieldDtype::Boolean, "是"),
            "true"
        );
        assert_eq!(
            normalize_cell_for_import(&FieldDtype::Boolean, "否"),
            "false"
        );
        assert_eq!(
            normalize_cell_for_import(&FieldDtype::Boolean, "对"),
            "true"
        );
        assert_eq!(
            normalize_cell_for_import(&FieldDtype::Boolean, "错"),
            "false"
        );
        // ASCII spellings normalize too (TRUE → true, 1 → true) — harmless.
        assert_eq!(
            normalize_cell_for_import(&FieldDtype::Boolean, "TRUE"),
            "true"
        );
        assert_eq!(
            normalize_cell_for_import(&FieldDtype::Boolean, "0"),
            "false"
        );
        // Unknown tokens stay untouched → the cast guard rejects them.
        assert_eq!(
            normalize_cell_for_import(&FieldDtype::Boolean, "maybe"),
            "maybe"
        );
    }

    #[test]
    fn empty_and_invalid_cells_are_left_alone() {
        assert_eq!(normalize_cell_for_import(&FieldDtype::Date, ""), "");
        assert_eq!(
            normalize_cell_for_import(&FieldDtype::Date, "not-a-date"),
            "not-a-date"
        );
        // Two-digit year is not a recognized shape → untouched (guard rejects).
        assert_eq!(
            normalize_cell_for_import(&FieldDtype::Date, "26-08-21"),
            "26-08-21"
        );
    }

    #[test]
    fn import_mixed_separator_dates_and_chinese_booleans_succeeds() {
        // Regression: `2026.08.21` and 是/否 preview fine (permissive parser)
        // but DuckDB's TRY_CAST rejected them → import aborted with
        // "N 行无法转换". The temp-CSV normalization must make import
        // semantics match preview.
        use std::io::Write;

        let mut f = tempfile::NamedTempFile::with_suffix(".csv").unwrap();
        f.write_all(
            "id,date_col,bool_col\n\
             1,2026-08-19,是\n\
             2,2026/08/20,否\n\
             3,2026.08.21,对\n\
             4,,\n"
                .as_bytes(),
        )
        .unwrap();

        let dir = tempfile::tempdir().unwrap();
        let result = import_table(
            &TableSource::File(f.path().to_path_buf()),
            &ImportConfig::default(),
            "csv-ver-1",
            dir.path(),
            |_, _, _| {},
            || false,
        )
        .expect("import must succeed with mixed date separators and Chinese booleans");
        assert_eq!(result.row_count, 4);
        assert_eq!(result.fields[1].dtype, FieldDtype::Date);
        assert_eq!(result.fields[2].dtype, FieldDtype::Boolean);

        // The parquet keeps the date real, the boolean true/false, empties NULL.
        let duck = duckdb::Connection::open_in_memory().unwrap();
        let path = dir.path().join("data_csv-ver-1.parquet");
        let nulls: i64 = duck
            .query_row(
                "SELECT COUNT(*) FROM read_parquet(?1) WHERE date_col IS NULL OR bool_col IS NULL;",
                [path.to_string_lossy().to_string()],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(nulls, 1);
        let (date, bool_val): (String, bool) = duck
            .query_row(
                "SELECT CAST(date_col AS VARCHAR), bool_col FROM read_parquet(?1) WHERE id = 3;",
                [path.to_string_lossy().to_string()],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(date, "2026-08-21");
        assert!(bool_val);
    }
}
