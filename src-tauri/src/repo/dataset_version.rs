use crate::domain::dataset_version::{
    CreateDatasetVersion, DatasetVersion, FailVersion, FinalizeVersion, VersionStatus,
};
use crate::error::AppError;
use rusqlite::{params, Connection};
use uuid::Uuid;

pub trait DatasetVersionRepository {
    fn create(&self, input: CreateDatasetVersion) -> Result<DatasetVersion, AppError>;
    fn get(&self, id: &str) -> Result<Option<DatasetVersion>, AppError>;
    fn list_for_dataset(&self, dataset_id: &str) -> Result<Vec<DatasetVersion>, AppError>;
    fn finalize(&self, input: FinalizeVersion) -> Result<DatasetVersion, AppError>;
    fn fail(&self, input: FailVersion) -> Result<DatasetVersion, AppError>;
    /// Delete a version that is still `creating` (no data written yet).
    /// `ready`/`failed` versions are rejected (immutability + data safety).
    fn delete_creating(&self, id: &str) -> Result<(), AppError>;
}

fn row_to_version(r: &rusqlite::Row<'_>) -> rusqlite::Result<DatasetVersion> {
    let status_str: String = r.get(3)?;
    let status = VersionStatus::try_from(status_str.as_str()).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(
            3,
            rusqlite::types::Type::Text,
            Box::new(std::io::Error::new(std::io::ErrorKind::InvalidData, e)),
        )
    })?;
    Ok(DatasetVersion {
        id: r.get(0)?,
        dataset_id: r.get(1)?,
        version_num: r.get(2)?,
        status,
        row_count: r.get(4)?,
        file_path: r.get(5)?,
        error_message: r.get(6)?,
        created_at: r.get(7)?,
        ready_at: r.get(8)?,
    })
}

pub struct SqliteDatasetVersionRepo<'a>(pub &'a Connection);

impl DatasetVersionRepository for SqliteDatasetVersionRepo<'_> {
    fn create(&self, input: CreateDatasetVersion) -> Result<DatasetVersion, AppError> {
        let id = Uuid::new_v4().to_string();
        self.0.execute(
            "INSERT INTO dataset_versions (id, dataset_id, version_num)
             VALUES (?1, ?2, ?3);",
            params![id, input.dataset_id, input.version_num],
        )?;
        self.get(&id)?
            .ok_or_else(|| AppError::Internal("insert lost version row".into()))
    }

    fn get(&self, id: &str) -> Result<Option<DatasetVersion>, AppError> {
        let mut stmt = self.0.prepare(
            "SELECT id, dataset_id, version_num, status, row_count, file_path,
                    error_message, created_at, ready_at
             FROM dataset_versions WHERE id = ?1;",
        )?;
        let mut rows = stmt.query_map([id], row_to_version)?;
        match rows.next() {
            Some(r) => Ok(Some(r?)),
            None => Ok(None),
        }
    }

    fn list_for_dataset(&self, dataset_id: &str) -> Result<Vec<DatasetVersion>, AppError> {
        let mut stmt = self.0.prepare(
            "SELECT id, dataset_id, version_num, status, row_count, file_path,
                    error_message, created_at, ready_at
             FROM dataset_versions WHERE dataset_id = ?1
             ORDER BY version_num DESC, created_at DESC;",
        )?;
        let rows = stmt.query_map([dataset_id], row_to_version)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
    }

    /// Transition `creating` → `ready`. Enforces immutability: already-ready versions error.
    /// The version number is allocated HERE (only successful imports get one):
    /// `MAX(ready)+1` inside an IMMEDIATE transaction so concurrent finalizes
    /// can't grab the same number. Failed/creating versions stay at 0.
    fn finalize(&self, input: FinalizeVersion) -> Result<DatasetVersion, AppError> {
        let v = self
            .get(&input.id)?
            .ok_or_else(|| AppError::NotFound(format!("version {}", input.id)))?;

        // Immutability guard
        v.assert_mutable()?;

        if v.status == VersionStatus::Failed {
            return Err(AppError::InvalidInput(format!(
                "version {} has already failed and cannot be finalized",
                input.id
            )));
        }

        // BEGIN IMMEDIATE takes the write lock up front, so the MAX+1 read
        // and the UPDATE commit atomically (no two finalizes race the same
        // number). The repo only holds &Connection, so the transaction is
        // driven manually; any error rolls back.
        self.0
            .execute("BEGIN IMMEDIATE;", [])
            .map_err(AppError::from)?;
        let outcome: Result<(), AppError> = (|| {
            let next_num: u32 = self.0.query_row(
                "SELECT COALESCE(MAX(version_num), 0) + 1 FROM dataset_versions
                 WHERE dataset_id = ?1 AND status = 'ready';",
                [&v.dataset_id],
                |r| r.get(0),
            )?;
            self.0.execute(
                "UPDATE dataset_versions
                 SET version_num = ?1,
                     status = 'ready',
                     row_count = ?2,
                     file_path = ?3,
                     ready_at = datetime('now')
                 WHERE id = ?4;",
                params![next_num, input.row_count, input.file_path, input.id],
            )?;
            Ok(())
        })();
        match outcome {
            Ok(()) => {
                // COMMIT 自己也会失败（IO / 约束在提交时才发现）。原来只有 `?` 直接返回：
                // 失败时事务还挂着，连接留在 `BEGIN IMMEDIATE` 里，后面复用这条连接就会踩到。
                if let Err(e) = self.0.execute("COMMIT;", []) {
                    let _ = self.0.execute("ROLLBACK;", []); // 已经自动回滚时这句会报错，忽略
                    return Err(AppError::from(e));
                }
            }
            Err(e) => {
                let _ = self.0.execute("ROLLBACK;", []);
                return Err(e);
            }
        }
        self.get(&input.id)?
            .ok_or_else(|| AppError::Internal("finalize lost row".into()))
    }

    /// Transition `creating` → `failed`.
    fn fail(&self, input: FailVersion) -> Result<DatasetVersion, AppError> {
        let v = self
            .get(&input.id)?
            .ok_or_else(|| AppError::NotFound(format!("version {}", input.id)))?;
        v.assert_mutable()?;
        self.0.execute(
            "UPDATE dataset_versions
             SET status = 'failed', error_message = ?1
             WHERE id = ?2;",
            params![input.error_message, input.id],
        )?;
        self.get(&input.id)?
            .ok_or_else(|| AppError::Internal("fail lost row".into()))
    }

    /// Delete a version that is still `creating`. Used by the create-dataset
    /// wizard to clean up after a user cancels *before* any import started.
    /// `ready` versions (real data) and `failed` versions (audit record) are
    /// rejected — those must never disappear behind a cancel.
    fn delete_creating(&self, id: &str) -> Result<(), AppError> {
        let v = self
            .get(id)?
            .ok_or_else(|| AppError::NotFound(format!("version {id}")))?;
        if v.status != VersionStatus::Creating {
            return Err(AppError::InvalidInput(format!(
                "version {id} is {} and cannot be deleted",
                v.status.as_str()
            )));
        }
        self.0
            .execute("DELETE FROM dataset_versions WHERE id = ?1;", [id])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::{self, tests::in_memory};
    use crate::domain::dataset::{CreateDataset, SourceKind};
    use crate::domain::project::CreateProject;
    use crate::repo::dataset::{DatasetRepository, SqliteDatasetRepo};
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
        let ds_id = SqliteDatasetRepo(&conn)
            .create(CreateDataset {
                name: "DS".into(),
                source_kind: SourceKind::File,
            })
            .unwrap()
            .id;
        // Link the dataset to the project (workspace model).
        conn.execute(
            "INSERT INTO project_dataset_links (id, project_id, dataset_id) VALUES (?1, ?2, ?3);",
            rusqlite::params![uuid::Uuid::new_v4().to_string(), pid, ds_id],
        )
        .unwrap();
        (conn, ds_id)
    }

    #[test]
    fn create_version_starts_as_creating_unnumbered() {
        let (conn, ds_id) = setup();
        let repo = SqliteDatasetVersionRepo(&conn);
        let v = repo
            .create(CreateDatasetVersion {
                dataset_id: ds_id.clone(),
                version_num: 0,
            })
            .unwrap();
        assert_eq!(v.status, VersionStatus::Creating);
        // Unassigned — the number is only granted on success.
        assert_eq!(v.version_num, 0);
        assert!(v.row_count.is_none());
        assert!(v.ready_at.is_none());
    }

    #[test]
    fn finalize_assigns_the_next_successful_number() {
        let (conn, ds_id) = setup();
        let repo = SqliteDatasetVersionRepo(&conn);
        let v = repo
            .create(CreateDatasetVersion {
                dataset_id: ds_id.clone(),
                version_num: 0,
            })
            .unwrap();
        let ready = repo
            .finalize(FinalizeVersion {
                id: v.id.clone(),
                row_count: 42,
                file_path: "data/v1.parquet".into(),
            })
            .unwrap();
        assert_eq!(ready.status, VersionStatus::Ready);
        assert_eq!(ready.version_num, 1, "first success gets v1");
        assert_eq!(ready.row_count, Some(42));
        assert!(ready.ready_at.is_some());
    }

    #[test]
    fn mutating_ready_version_fails() {
        let (conn, ds_id) = setup();
        let repo = SqliteDatasetVersionRepo(&conn);
        let v = repo
            .create(CreateDatasetVersion {
                dataset_id: ds_id.clone(),
                version_num: 0,
            })
            .unwrap();
        repo.finalize(FinalizeVersion {
            id: v.id.clone(),
            row_count: 10,
            file_path: "data/v1.parquet".into(),
        })
        .unwrap();

        // Attempt to finalize again — must fail with InvalidInput
        let err = repo
            .finalize(FinalizeVersion {
                id: v.id.clone(),
                row_count: 99,
                file_path: "data/v1_tamper.parquet".into(),
            })
            .unwrap_err();
        assert!(
            matches!(err, AppError::InvalidInput(_)),
            "expected InvalidInput, got {err:?}"
        );
    }

    #[test]
    fn fail_version_records_error() {
        let (conn, ds_id) = setup();
        let repo = SqliteDatasetVersionRepo(&conn);
        let v = repo
            .create(CreateDatasetVersion {
                dataset_id: ds_id.clone(),
                version_num: 0,
            })
            .unwrap();
        let failed = repo
            .fail(FailVersion {
                id: v.id.clone(),
                error_message: "parse error".into(),
            })
            .unwrap();
        assert_eq!(failed.status, VersionStatus::Failed);
        assert_eq!(failed.error_message.as_deref(), Some("parse error"));
    }

    #[test]
    fn fail_ready_version_is_rejected() {
        let (conn, ds_id) = setup();
        let repo = SqliteDatasetVersionRepo(&conn);
        let v = repo
            .create(CreateDatasetVersion {
                dataset_id: ds_id.clone(),
                version_num: 0,
            })
            .unwrap();
        repo.finalize(FinalizeVersion {
            id: v.id.clone(),
            row_count: 5,
            file_path: "data/v1.parquet".into(),
        })
        .unwrap();

        let err = repo
            .fail(FailVersion {
                id: v.id.clone(),
                error_message: "oops".into(),
            })
            .unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)));
    }

    #[test]
    fn list_versions_descending_with_unassigned_last() {
        let (conn, ds_id) = setup();
        let repo = SqliteDatasetVersionRepo(&conn);
        // One failed import (0) + two successful ones (1, 2).
        let failed = repo
            .create(CreateDatasetVersion {
                dataset_id: ds_id.clone(),
                version_num: 0,
            })
            .unwrap();
        repo.fail(FailVersion {
            id: failed.id.clone(),
            error_message: "boom".into(),
        })
        .unwrap();
        let v1 = repo
            .create(CreateDatasetVersion {
                dataset_id: ds_id.clone(),
                version_num: 0,
            })
            .unwrap();
        repo.finalize(FinalizeVersion {
            id: v1.id.clone(),
            row_count: 10,
            file_path: "data/v1.parquet".into(),
        })
        .unwrap();
        let v2 = repo
            .create(CreateDatasetVersion {
                dataset_id: ds_id.clone(),
                version_num: 0,
            })
            .unwrap();
        repo.finalize(FinalizeVersion {
            id: v2.id.clone(),
            row_count: 20,
            file_path: "data/v2.parquet".into(),
        })
        .unwrap();

        let list = repo.list_for_dataset(&ds_id).unwrap();
        assert_eq!(list.len(), 3);
        assert_eq!(list[0].version_num, 2, "newest success first");
        assert_eq!(list[1].version_num, 1);
        assert_eq!(list[2].version_num, 0, "failed (unassigned) last");
    }

    #[test]
    fn unassigned_versions_may_coexist_and_success_numbers_are_unique() {
        let (conn, ds_id) = setup();
        let repo = SqliteDatasetVersionRepo(&conn);
        // Multiple in-flight/failed imports share version_num = 0 (the old
        // UNIQUE(dataset_id, version_num) constraint was dropped for that).
        repo.create(CreateDatasetVersion {
            dataset_id: ds_id.clone(),
            version_num: 0,
        })
        .unwrap();
        repo.create(CreateDatasetVersion {
            dataset_id: ds_id.clone(),
            version_num: 0,
        })
        .unwrap();
        let list = repo.list_for_dataset(&ds_id).unwrap();
        assert_eq!(list.len(), 2);
        assert!(list.iter().all(|v| v.version_num == 0));

        // Successful finalizes still get unique consecutive numbers.
        for id in list.iter().map(|v| v.id.clone()) {
            let ready = repo
                .finalize(FinalizeVersion {
                    id: id.clone(),
                    row_count: 5,
                    file_path: format!("data/{id}.parquet"),
                })
                .unwrap();
            assert!(ready.version_num >= 1);
        }
        let nums: Vec<u32> = repo
            .list_for_dataset(&ds_id)
            .unwrap()
            .iter()
            .map(|v| v.version_num)
            .collect();
        let mut sorted = nums.clone();
        sorted.sort_unstable();
        sorted.dedup();
        assert_eq!(sorted.len(), nums.len(), "success numbers are unique");
    }

    #[test]
    fn failed_import_does_not_consume_a_number_and_retry_reuses_it() {
        let (conn, ds_id) = setup();
        let repo = SqliteDatasetVersionRepo(&conn);

        // v1 succeeds.
        let v1 = repo
            .create(CreateDatasetVersion {
                dataset_id: ds_id.clone(),
                version_num: 0,
            })
            .unwrap();
        repo.finalize(FinalizeVersion {
            id: v1.id.clone(),
            row_count: 10,
            file_path: "data/v1.parquet".into(),
        })
        .unwrap();

        // Import #2 fails → stays unnumbered, does not occupy v2.
        let failed = repo
            .create(CreateDatasetVersion {
                dataset_id: ds_id.clone(),
                version_num: 0,
            })
            .unwrap();
        let failed_row = repo
            .fail(FailVersion {
                id: failed.id.clone(),
                error_message: "cast error".into(),
            })
            .unwrap();
        assert_eq!(failed_row.version_num, 0);

        // Retry succeeds → gets v2 (the failed attempt didn't burn it).
        let retry = repo
            .create(CreateDatasetVersion {
                dataset_id: ds_id.clone(),
                version_num: 0,
            })
            .unwrap();
        let ready = repo
            .finalize(FinalizeVersion {
                id: retry.id.clone(),
                row_count: 20,
                file_path: "data/v2.parquet".into(),
            })
            .unwrap();
        assert_eq!(ready.version_num, 2, "retry reuses the freed number");
    }

    #[test]
    fn delete_creating_removes_version() {
        let (conn, ds_id) = setup();
        let repo = SqliteDatasetVersionRepo(&conn);
        let v = repo
            .create(CreateDatasetVersion {
                dataset_id: ds_id.clone(),
                version_num: 0,
            })
            .unwrap();
        repo.delete_creating(&v.id).unwrap();
        assert!(
            repo.get(&v.id).unwrap().is_none(),
            "creating version deleted"
        );
    }

    #[test]
    fn delete_ready_version_is_rejected() {
        let (conn, ds_id) = setup();
        let repo = SqliteDatasetVersionRepo(&conn);
        let v = repo
            .create(CreateDatasetVersion {
                dataset_id: ds_id.clone(),
                version_num: 0,
            })
            .unwrap();
        repo.finalize(FinalizeVersion {
            id: v.id.clone(),
            row_count: 10,
            file_path: "data/v1.parquet".into(),
        })
        .unwrap();
        let err = repo.delete_creating(&v.id).unwrap_err();
        assert!(
            matches!(err, AppError::InvalidInput(_)),
            "ready version must not be deletable"
        );
        assert!(repo.get(&v.id).unwrap().is_some(), "row preserved");
    }
}
