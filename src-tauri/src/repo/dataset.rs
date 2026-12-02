use crate::domain::dataset::{CreateDataset, Dataset, SourceKind};
use crate::error::AppError;
use rusqlite::{params, Connection};
use uuid::Uuid;

pub trait DatasetRepository {
    fn create(&self, input: CreateDataset) -> Result<Dataset, AppError>;
    fn list_for_project(&self, project_id: &str) -> Result<Vec<Dataset>, AppError>;
    fn list_all(&self, include_archived: bool) -> Result<Vec<Dataset>, AppError>;
    fn get(&self, id: &str) -> Result<Option<Dataset>, AppError>;
    fn set_latest_version(&self, dataset_id: &str, version_id: &str) -> Result<(), AppError>;
    fn save_import_config(&self, dataset_id: &str, config_json: &str) -> Result<(), AppError>;
    /// Rename a dataset (workspace-level). Fails with `NotFound` when missing.
    fn rename(&self, id: &str, name: &str) -> Result<Dataset, AppError>;
    /// Soft-delete (archive) a dataset — data and references are preserved.
    fn archive(&self, id: &str) -> Result<(), AppError>;
    /// Hard-delete a dataset row (only after references are gone).
    fn delete(&self, id: &str) -> Result<(), AppError>;
}

fn row_to_dataset(r: &rusqlite::Row<'_>) -> rusqlite::Result<Dataset> {
    // 开放字符串：插件没装时读到的未知来源原样保留，数据集照常可读。
    let source_kind = SourceKind::from(r.get::<_, String>(2)?);
    Ok(Dataset {
        id: r.get(0)?,
        name: r.get(1)?,
        source_kind,
        latest_version_id: r.get(3)?,
        created_at: r.get(4)?,
        updated_at: r.get(5)?,
        import_config_json: r.get(6)?,
        archived: r.get::<_, i64>(7)? != 0,
    })
}

const SELECT_COLS: &str =
    "id, name, source_kind, latest_version_id, created_at, updated_at, import_config_json, archived";

pub struct SqliteDatasetRepo<'a>(pub &'a Connection);

impl DatasetRepository for SqliteDatasetRepo<'_> {
    fn create(&self, input: CreateDataset) -> Result<Dataset, AppError> {
        let id = Uuid::new_v4().to_string();
        self.0.execute(
            "INSERT INTO datasets (id, name, source_kind)
             VALUES (?1, ?2, ?3);",
            params![id, input.name, input.source_kind.as_str()],
        )?;
        self.get(&id)?
            .ok_or_else(|| AppError::Internal("insert lost row".into()))
    }

    fn list_for_project(&self, project_id: &str) -> Result<Vec<Dataset>, AppError> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT {SELECT_COLS} FROM datasets
             WHERE id IN (SELECT dataset_id FROM project_dataset_links WHERE project_id = ?1)
               AND archived = 0
             ORDER BY created_at DESC;"
        ))?;
        let rows = stmt.query_map([project_id], row_to_dataset)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
    }

    fn list_all(&self, include_archived: bool) -> Result<Vec<Dataset>, AppError> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT {SELECT_COLS} FROM datasets {} ORDER BY created_at DESC;",
            if include_archived {
                ""
            } else {
                "WHERE archived = 0"
            }
        ))?;
        let rows = stmt.query_map([], row_to_dataset)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
    }

    fn get(&self, id: &str) -> Result<Option<Dataset>, AppError> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT {SELECT_COLS} FROM datasets WHERE id = ?1;"
        ))?;
        let mut rows = stmt.query_map([id], row_to_dataset)?;
        match rows.next() {
            Some(r) => Ok(Some(r?)),
            None => Ok(None),
        }
    }

    fn set_latest_version(&self, dataset_id: &str, version_id: &str) -> Result<(), AppError> {
        self.0.execute(
            "UPDATE datasets SET latest_version_id = ?1, updated_at = datetime('now')
             WHERE id = ?2;",
            params![version_id, dataset_id],
        )?;
        Ok(())
    }

    fn save_import_config(&self, dataset_id: &str, config_json: &str) -> Result<(), AppError> {
        self.0.execute(
            "UPDATE datasets SET import_config_json = ?1, updated_at = datetime('now')
             WHERE id = ?2;",
            params![config_json, dataset_id],
        )?;
        Ok(())
    }

    fn rename(&self, id: &str, name: &str) -> Result<Dataset, AppError> {
        let changed = self.0.execute(
            "UPDATE datasets SET name = ?1, updated_at = datetime('now') WHERE id = ?2;",
            params![name, id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound(format!("dataset {id}")));
        }
        self.get(id)?
            .ok_or_else(|| AppError::Internal("dataset vanished after rename".into()))
    }

    fn archive(&self, id: &str) -> Result<(), AppError> {
        self.0.execute(
            "UPDATE datasets SET archived = 1, updated_at = datetime('now') WHERE id = ?1;",
            [id],
        )?;
        Ok(())
    }

    fn delete(&self, id: &str) -> Result<(), AppError> {
        self.0
            .execute("DELETE FROM datasets WHERE id = ?1;", [id])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::{self, tests::in_memory};
    use crate::domain::project::CreateProject;
    use crate::repo::project::{ProjectRepository, SqliteProjectRepo};

    fn setup() -> (rusqlite::Connection, String) {
        let mut conn = in_memory();
        migrations::run(&mut conn).unwrap();
        let pid = SqliteProjectRepo(&conn)
            .create(CreateProject {
                name: "P".into(),
                description: "".into(),
            })
            .unwrap()
            .id;
        (conn, pid)
    }

    fn link(conn: &rusqlite::Connection, project_id: &str, dataset_id: &str) {
        conn.execute(
            "INSERT INTO project_dataset_links (id, project_id, dataset_id) VALUES (?1, ?2, ?3);",
            params![Uuid::new_v4().to_string(), project_id, dataset_id],
        )
        .unwrap();
    }

    /// 公开版打开内部版的工作区：来源插件没装，数据集照样读得出来，来源字符串原样保留。
    #[test]
    fn dataset_from_uninstalled_plugin_stays_readable() {
        let (conn, _pid) = setup();
        conn.execute(
            "INSERT INTO datasets (id, name, source_kind) VALUES ('ds-x', 'X', 'not_installed');",
            [],
        )
        .unwrap();
        let ds = SqliteDatasetRepo(&conn).get("ds-x").unwrap().unwrap();
        assert_eq!(ds.source_kind, SourceKind::Other("not_installed".into()));
        assert_eq!(ds.source_kind.as_str(), "not_installed");
        assert!(!ds.source_kind.is_core());
        assert_eq!(SqliteDatasetRepo(&conn).list_all(false).unwrap().len(), 1);
    }

    #[test]
    fn create_and_get_dataset() {
        let (conn, pid) = setup();
        let repo = SqliteDatasetRepo(&conn);
        let ds = repo
            .create(CreateDataset {
                name: "Sales".into(),
                source_kind: SourceKind::File,
            })
            .unwrap();
        assert_eq!(ds.name, "Sales");
        assert!(ds.latest_version_id.is_none());
        assert!(!ds.archived);
        let fetched = repo.get(&ds.id).unwrap().unwrap();
        assert_eq!(fetched.id, ds.id);
        let _ = pid;
    }

    #[test]
    fn list_returns_only_linked_project_datasets() {
        let (conn, pid) = setup();
        let repo = SqliteDatasetRepo(&conn);
        let a = repo
            .create(CreateDataset {
                name: "A".into(),
                source_kind: SourceKind::File,
            })
            .unwrap();
        let b = repo
            .create(CreateDataset {
                name: "B".into(),
                source_kind: SourceKind::from("some_plugin"),
            })
            .unwrap();
        link(&conn, &pid, &a.id);
        // B is not linked → not visible for the project.
        let listed = repo.list_for_project(&pid).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, a.id);
        // Workspace-wide list sees both.
        assert_eq!(repo.list_all(false).unwrap().len(), 2);
        let _ = b.id;
    }

    #[test]
    fn archive_hides_dataset_but_preserves_row() {
        let (conn, _pid) = setup();
        let repo = SqliteDatasetRepo(&conn);
        let ds = repo
            .create(CreateDataset {
                name: "D".into(),
                source_kind: SourceKind::File,
            })
            .unwrap();
        repo.archive(&ds.id).unwrap();
        assert!(repo.get(&ds.id).unwrap().unwrap().archived);
        assert_eq!(repo.list_all(false).unwrap().len(), 0);
        assert_eq!(repo.list_all(true).unwrap().len(), 1);
    }

    #[test]
    fn rename_updates_name_and_timestamp() {
        let (conn, _pid) = setup();
        let repo = SqliteDatasetRepo(&conn);
        let ds = repo
            .create(CreateDataset {
                name: "D".into(),
                source_kind: SourceKind::File,
            })
            .unwrap();
        let renamed = repo.rename(&ds.id, "新名称").unwrap();
        assert_eq!(renamed.name, "新名称");
        assert_eq!(repo.get(&ds.id).unwrap().unwrap().name, "新名称");
    }

    #[test]
    fn rename_missing_dataset_returns_not_found() {
        let (conn, _pid) = setup();
        let repo = SqliteDatasetRepo(&conn);
        let err = repo.rename("does-not-exist", "X").unwrap_err();
        assert!(matches!(err, AppError::NotFound(_)));
    }

    #[test]
    fn set_latest_version_updates_field() {
        let (conn, _pid) = setup();
        let repo = SqliteDatasetRepo(&conn);
        let ds = repo
            .create(CreateDataset {
                name: "D".into(),
                source_kind: SourceKind::File,
            })
            .unwrap();
        // latest_version_id has an FK to dataset_versions — create a real one.
        conn.execute(
            "INSERT INTO dataset_versions (id, dataset_id, version_num) VALUES ('v1', ?1, 1);",
            [&ds.id],
        )
        .unwrap();
        repo.set_latest_version(&ds.id, "v1").unwrap();
        let updated = repo.get(&ds.id).unwrap().unwrap();
        assert_eq!(updated.latest_version_id.as_deref(), Some("v1"));
    }

    #[test]
    fn save_and_get_import_config() {
        let (conn, _pid) = setup();
        let repo = SqliteDatasetRepo(&conn);
        let ds = repo
            .create(CreateDataset {
                name: "Cfg".into(),
                source_kind: SourceKind::File,
            })
            .unwrap();
        assert_eq!(repo.get(&ds.id).unwrap().unwrap().import_config_json, "{}");
        repo.save_import_config(&ds.id, r#"{"header_row":3}"#)
            .unwrap();
        assert_eq!(
            repo.get(&ds.id).unwrap().unwrap().import_config_json,
            r#"{"header_row":3}"#
        );
    }

    #[test]
    fn save_import_config_on_missing_dataset_is_noop() {
        let (conn, _pid) = setup();
        let repo = SqliteDatasetRepo(&conn);
        assert!(repo.save_import_config("missing", "{}").is_ok());
    }
}
