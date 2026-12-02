use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;

use rusqlite::Connection;

use crate::domain::import_config::ImportConfig;
use crate::domain::source_detail::UpsertSourceDetail;
use crate::error::AppError;
use crate::repo::source_detail::{SourceDetailRepository, SqliteSourceDetailRepo};

/// Unix-epoch seconds of a file's modified time (or None when unavailable).
fn modified_secs(path: &Path) -> Option<i64> {
    let md = std::fs::metadata(path).ok()?;
    md.modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs() as i64)
}

/// Copy the source file into the version directory as `source.<ext>` so the
/// original stays available for inspection even after it moved/deleted.
pub fn copy_source_file(src: &Path, version_dir: &Path) -> Result<(), AppError> {
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("bin")
        .to_lowercase();
    let dest = version_dir.join(format!("source.{ext}"));
    std::fs::copy(src, &dest).map_err(|e| {
        AppError::Internal(format!("copy source file {}: {e}", src.to_string_lossy()))
    })?;
    Ok(())
}

/// Capture the import-time source snapshot for a FILE import and store it.
/// Called after a successful import so the lineage graph shows the real
/// origin (path, size, modified time, encoding, sheet…) without depending
/// on the file still existing.
pub fn record_file_source(
    db: &Arc<Mutex<Connection>>,
    dataset_id: &str,
    src_path: &Path,
    config: Option<&ImportConfig>,
) -> Result<(), AppError> {
    let file_name = src_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| src_path.to_string_lossy().to_string());
    let size = std::fs::metadata(src_path).ok().map(|m| m.len() as i64);
    let modified = modified_secs(src_path);

    let cfg = config.cloned().unwrap_or_default();
    let conn = db
        .lock()
        .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;
    SqliteSourceDetailRepo(&conn).upsert(UpsertSourceDetail {
        dataset_id: dataset_id.to_string(),
        source_kind: "file".into(),
        file_path: Some(src_path.to_string_lossy().to_string()),
        file_name: Some(file_name),
        file_size_bytes: size,
        file_modified_at: modified.map(|s| s.to_string()),
        encoding: cfg.encoding.clone(),
        sheet_name: cfg.sheet_name.clone(),
        delimiter: cfg.delimiter.clone(),
        paste_preview: None,
        mcp_query: None,
        mcp_connection: None,
    })?;
    Ok(())
}

/// Capture the source snapshot for a PASTE import (content preview only —
/// there is no physical file to copy).
pub fn record_paste_source(
    db: &Arc<Mutex<Connection>>,
    dataset_id: &str,
    text: &str,
    delimiter: Option<u8>,
) -> Result<(), AppError> {
    let preview: String = text.chars().take(80).collect();
    let delim = delimiter.map(|d| (d as char).to_string());
    let conn = db
        .lock()
        .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;
    SqliteSourceDetailRepo(&conn).upsert(UpsertSourceDetail {
        dataset_id: dataset_id.to_string(),
        source_kind: "manual".into(),
        file_path: None,
        file_name: None,
        file_size_bytes: None,
        file_modified_at: None,
        encoding: None,
        sheet_name: None,
        delimiter: delim,
        paste_preview: Some(preview),
        mcp_query: None,
        mcp_connection: None,
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;
    use crate::db::migrations::tests::in_memory;
    use crate::repo::source_detail::{SourceDetailRepository, SqliteSourceDetailRepo};
    use std::io::Write;

    fn conn_with_dataset(id: &str) -> rusqlite::Connection {
        let mut c = in_memory();
        migrations::run(&mut c).unwrap();
        c.execute(
            "INSERT INTO datasets (id, name, source_kind) VALUES (?1, 't', 'file');",
            rusqlite::params![id],
        )
        .unwrap();
        c
    }

    #[test]
    fn copy_source_file_lands_in_version_dir() {
        let mut f = tempfile::NamedTempFile::with_suffix(".csv").unwrap();
        f.write_all(b"a,b\n1,2").unwrap();
        let dir = tempfile::tempdir().unwrap();
        copy_source_file(f.path(), dir.path()).unwrap();
        assert!(dir.path().join("source.csv").exists());
        assert_eq!(
            std::fs::read(dir.path().join("source.csv")).unwrap(),
            b"a,b\n1,2"
        );
    }

    #[test]
    fn record_file_source_snapshots_path_and_metadata() {
        let mut f = tempfile::NamedTempFile::with_suffix(".csv").unwrap();
        f.write_all(b"a,b\n1,2").unwrap();
        let db = Arc::new(Mutex::new(conn_with_dataset("ds-1")));

        record_file_source(&db, "ds-1", f.path(), None).unwrap();
        let got = SqliteSourceDetailRepo(&db.lock().unwrap())
            .get_for_dataset("ds-1")
            .unwrap()
            .unwrap();
        assert_eq!(
            got.file_name.as_deref(),
            Some(f.path().file_name().unwrap().to_str().unwrap())
        );
        assert_eq!(got.source_kind, "file");
        assert!(got.file_size_bytes.unwrap() > 0);
        assert!(got.file_modified_at.is_some());
    }

    #[test]
    fn record_paste_source_stores_preview_and_delimiter() {
        let db = Arc::new(Mutex::new(conn_with_dataset("ds-2")));
        let text = "月份\t销售额\n2024-01\t12000";
        record_paste_source(&db, "ds-2", text, Some(b'\t')).unwrap();
        let got = SqliteSourceDetailRepo(&db.lock().unwrap())
            .get_for_dataset("ds-2")
            .unwrap()
            .unwrap();
        assert_eq!(got.paste_preview.as_deref(), Some(text));
        assert_eq!(got.delimiter.as_deref(), Some("\t"));
        assert_eq!(got.source_kind, "manual");
        assert!(got.file_path.is_none());
    }
}
