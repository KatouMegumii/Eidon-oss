use crate::domain::source_detail::{DatasetSourceDetail, UpsertSourceDetail};
use crate::error::AppError;
use rusqlite::{params, Connection};
use uuid::Uuid;

pub trait SourceDetailRepository {
    fn upsert(&self, input: UpsertSourceDetail) -> Result<DatasetSourceDetail, AppError>;
    fn get_for_dataset(&self, dataset_id: &str) -> Result<Option<DatasetSourceDetail>, AppError>;
}

fn row_to_detail(r: &rusqlite::Row<'_>) -> rusqlite::Result<DatasetSourceDetail> {
    Ok(DatasetSourceDetail {
        id: r.get(0)?,
        dataset_id: r.get(1)?,
        source_kind: r.get(2)?,
        file_path: r.get(3)?,
        file_name: r.get(4)?,
        file_size_bytes: r.get(5)?,
        file_modified_at: r.get(6)?,
        encoding: r.get(7)?,
        sheet_name: r.get(8)?,
        delimiter: r.get(9)?,
        paste_preview: r.get(10)?,
        mcp_query: r.get(11)?,
        mcp_connection: r.get(12)?,
        origin: None,
        source_truncated: false,
        created_at: r.get(13)?,
        updated_at: r.get(14)?,
    })
}

const COLS: &str = "id, dataset_id, source_kind, file_path, file_name, file_size_bytes, \
     file_modified_at, encoding, sheet_name, delimiter, paste_preview, mcp_query, \
     mcp_connection, created_at, updated_at";
// 插件自己的列不在这里：读写都由插件做（`services::datasource::DataSourceAdapter::read_origin`），
// 内核的 upsert 也不碰它们。

pub struct SqliteSourceDetailRepo<'a>(pub &'a Connection);

impl SourceDetailRepository for SqliteSourceDetailRepo<'_> {
    /// Insert or replace — one row per dataset, keeping the latest import.
    fn upsert(&self, input: UpsertSourceDetail) -> Result<DatasetSourceDetail, AppError> {
        let id = Uuid::new_v4().to_string();
        self.0.execute(
            &format!(
                "INSERT INTO dataset_source_details ({COLS}) VALUES \
                 (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,datetime('now'),datetime('now')) \
                 ON CONFLICT(dataset_id) DO UPDATE SET \
                   source_kind = excluded.source_kind, \
                   file_path = excluded.file_path, \
                   file_name = excluded.file_name, \
                   file_size_bytes = excluded.file_size_bytes, \
                   file_modified_at = excluded.file_modified_at, \
                   encoding = excluded.encoding, \
                   sheet_name = excluded.sheet_name, \
                   delimiter = excluded.delimiter, \
                   paste_preview = excluded.paste_preview, \
                   mcp_query = excluded.mcp_query, \
                   mcp_connection = excluded.mcp_connection, \
                   updated_at = datetime('now');"
            ),
            params![
                id,
                input.dataset_id,
                input.source_kind,
                input.file_path,
                input.file_name,
                input.file_size_bytes,
                input.file_modified_at,
                input.encoding,
                input.sheet_name,
                input.delimiter,
                input.paste_preview,
                input.mcp_query,
                input.mcp_connection,
            ],
        )?;
        self.get_for_dataset(&input.dataset_id)?
            .ok_or_else(|| AppError::Internal("source detail insert lost row".into()))
    }

    fn get_for_dataset(&self, dataset_id: &str) -> Result<Option<DatasetSourceDetail>, AppError> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT {COLS} FROM dataset_source_details WHERE dataset_id = ?1"
        ))?;
        let mut rows = stmt.query_map([dataset_id], row_to_detail)?;
        match rows.next() {
            Some(r) => Ok(Some(r?)),
            None => Ok(None),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;
    use crate::db::migrations::tests::in_memory;

    fn conn() -> rusqlite::Connection {
        let mut c = in_memory();
        migrations::run(&mut c).unwrap();
        c
    }

    fn seed_dataset(c: &rusqlite::Connection, id: &str) {
        c.execute(
            "INSERT INTO datasets (id, name, source_kind) VALUES (?1, ?2, 'file');",
            params![id, "测试数据集"],
        )
        .unwrap();
    }

    #[test]
    fn upsert_then_get_roundtrip() {
        let c = conn();
        seed_dataset(&c, "ds-1");
        let repo = SqliteSourceDetailRepo(&c);

        let saved = repo
            .upsert(UpsertSourceDetail {
                dataset_id: "ds-1".into(),
                source_kind: "file".into(),
                file_path: Some("/tmp/data.csv".into()),
                file_name: Some("data.csv".into()),
                file_size_bytes: Some(1024),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(saved.file_name.as_deref(), Some("data.csv"));

        let got = repo.get_for_dataset("ds-1").unwrap().unwrap();
        assert_eq!(got.file_path.as_deref(), Some("/tmp/data.csv"));
        assert_eq!(got.file_size_bytes, Some(1024));
    }

    #[test]
    fn upsert_replaces_the_latest_source() {
        let c = conn();
        seed_dataset(&c, "ds-2");
        let repo = SqliteSourceDetailRepo(&c);

        repo.upsert(UpsertSourceDetail {
            dataset_id: "ds-2".into(),
            source_kind: "file".into(),
            ..Default::default()
        })
        .unwrap();
        repo.upsert(UpsertSourceDetail {
            dataset_id: "ds-2".into(),
            source_kind: "file".into(),
            file_path: Some("/new/path.csv".into()),
            ..Default::default()
        })
        .unwrap();

        let got = repo.get_for_dataset("ds-2").unwrap().unwrap();
        assert_eq!(got.file_path.as_deref(), Some("/new/path.csv"));
    }

    #[test]
    fn missing_dataset_returns_none() {
        let c = conn();
        let repo = SqliteSourceDetailRepo(&c);
        assert!(repo.get_for_dataset("nope").unwrap().is_none());
    }
}
