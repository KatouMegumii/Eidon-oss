use crate::domain::import_job::{
    CompleteJob, CreateImportJob, FailJob, ImportJob, JobStatus, UpdateJobProgress,
};
use crate::error::AppError;
use rusqlite::{params, Connection};
use uuid::Uuid;

pub trait ImportJobRepository {
    fn create(&self, input: CreateImportJob) -> Result<ImportJob, AppError>;
    fn get(&self, id: &str) -> Result<Option<ImportJob>, AppError>;
    fn list_for_dataset(&self, dataset_id: &str) -> Result<Vec<ImportJob>, AppError>;
    fn list_for_version(&self, version_id: &str) -> Result<Vec<ImportJob>, AppError>;
    fn list_for_project(&self, project_id: &str, limit: u32) -> Result<Vec<ImportJob>, AppError>;
    /// Workspace-wide job listing (newest first) — NOT scoped to any project.
    /// Used by the global task center so jobs are not assumed to belong to a
    /// single project forever (workspace dataset model, Step 5).
    fn list_all(&self, limit: u32) -> Result<Vec<ImportJob>, AppError>;
    fn mark_running(&self, id: &str) -> Result<ImportJob, AppError>;
    fn update_progress(&self, input: UpdateJobProgress) -> Result<ImportJob, AppError>;
    fn complete(&self, input: CompleteJob) -> Result<ImportJob, AppError>;
    fn fail(&self, input: FailJob) -> Result<ImportJob, AppError>;
    fn cancel(&self, id: &str) -> Result<ImportJob, AppError>;
    /// At startup: move all `pending` or `running` rows into `interrupted`.
    fn interrupt_stale(&self) -> Result<u64, AppError>;
}

fn row_to_job(r: &rusqlite::Row<'_>) -> rusqlite::Result<ImportJob> {
    let status_str: String = r.get(4)?;
    let status = JobStatus::try_from(status_str.as_str()).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(
            4,
            rusqlite::types::Type::Text,
            Box::new(std::io::Error::new(std::io::ErrorKind::InvalidData, e)),
        )
    })?;
    let progress: i64 = r.get(5)?;
    Ok(ImportJob {
        id: r.get(0)?,
        dataset_id: r.get(1)?,
        version_id: r.get(2)?,
        source_kind: r.get(3)?,
        status,
        progress: progress.clamp(0, 100) as u8,
        current_step: r.get(6)?,
        rows_processed: r.get(7)?,
        total_rows: r.get(8)?,
        error_code: r.get(9)?,
        error_message: r.get(10)?,
        created_at: r.get(11)?,
        started_at: r.get(12)?,
        finished_at: r.get(13)?,
        cancelled_at: r.get(14)?,
    })
}

const SELECT_COLS: &str = "id, dataset_id, version_id, source_kind, status, progress, current_step,
     rows_processed, total_rows, error_code, error_message,
     created_at, started_at, finished_at, cancelled_at";

pub struct SqliteImportJobRepo<'a>(pub &'a Connection);

impl ImportJobRepository for SqliteImportJobRepo<'_> {
    fn create(&self, input: CreateImportJob) -> Result<ImportJob, AppError> {
        let id = Uuid::new_v4().to_string();
        self.0.execute(
            "INSERT INTO import_jobs (id, dataset_id, version_id, source_kind)
             VALUES (?1, ?2, ?3, ?4);",
            params![id, input.dataset_id, input.version_id, input.source_kind],
        )?;
        self.get(&id)?
            .ok_or_else(|| AppError::Internal("insert lost import_job row".into()))
    }

    fn get(&self, id: &str) -> Result<Option<ImportJob>, AppError> {
        let sql = format!("SELECT {SELECT_COLS} FROM import_jobs WHERE id = ?1;");
        let mut stmt = self.0.prepare(&sql)?;
        let mut rows = stmt.query_map([id], row_to_job)?;
        match rows.next() {
            Some(r) => Ok(Some(r?)),
            None => Ok(None),
        }
    }

    fn list_for_dataset(&self, dataset_id: &str) -> Result<Vec<ImportJob>, AppError> {
        let sql = format!(
            "SELECT {SELECT_COLS} FROM import_jobs
             WHERE dataset_id = ?1 ORDER BY created_at DESC;"
        );
        let mut stmt = self.0.prepare(&sql)?;
        let rows = stmt.query_map([dataset_id], row_to_job)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
    }

    fn list_for_version(&self, version_id: &str) -> Result<Vec<ImportJob>, AppError> {
        let sql = format!(
            "SELECT {SELECT_COLS} FROM import_jobs
             WHERE version_id = ?1 ORDER BY created_at DESC;"
        );
        let mut stmt = self.0.prepare(&sql)?;
        let rows = stmt.query_map([version_id], row_to_job)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
    }

    fn list_for_project(&self, project_id: &str, limit: u32) -> Result<Vec<ImportJob>, AppError> {
        let sql = format!(
            "SELECT {SELECT_COLS} FROM import_jobs
             WHERE dataset_id IN (
                SELECT dataset_id FROM project_dataset_links WHERE project_id = ?1
             )
             ORDER BY created_at DESC
             LIMIT ?2;"
        );
        let mut stmt = self.0.prepare(&sql)?;
        let rows = stmt.query_map(params![project_id, limit as i64], row_to_job)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
    }

    /// Workspace-wide listing (newest first) with a limit. No project filter:
    /// a job's dataset may be referenced by any number of projects or none.
    fn list_all(&self, limit: u32) -> Result<Vec<ImportJob>, AppError> {
        let sql = format!(
            "SELECT {SELECT_COLS} FROM import_jobs
             ORDER BY created_at DESC
             LIMIT ?1;"
        );
        let mut stmt = self.0.prepare(&sql)?;
        let rows = stmt.query_map([limit as i64], row_to_job)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
    }

    fn mark_running(&self, id: &str) -> Result<ImportJob, AppError> {
        let job = self
            .get(id)?
            .ok_or_else(|| AppError::NotFound(format!("import job {id}")))?;
        if job.status.is_terminal() {
            return Err(AppError::InvalidInput(format!(
                "job {id} is already terminal"
            )));
        }
        self.0.execute(
            "UPDATE import_jobs
             SET status = 'running', started_at = datetime('now')
             WHERE id = ?1;",
            [id],
        )?;
        self.get(id)?
            .ok_or_else(|| AppError::Internal("job vanished after mark_running".into()))
    }

    fn update_progress(&self, input: UpdateJobProgress) -> Result<ImportJob, AppError> {
        self.0.execute(
            "UPDATE import_jobs
             SET progress = ?1, current_step = ?2, rows_processed = ?3
             WHERE id = ?4 AND status = 'running';",
            params![
                input.progress as i64,
                input.current_step,
                input.rows_processed,
                input.id
            ],
        )?;
        self.get(&input.id)?
            .ok_or_else(|| AppError::Internal("job vanished after update_progress".into()))
    }

    fn complete(&self, input: CompleteJob) -> Result<ImportJob, AppError> {
        self.0.execute(
            "UPDATE import_jobs
             SET status = 'completed', progress = 100,
                 rows_processed = ?1, finished_at = datetime('now')
             WHERE id = ?2 AND status = 'running';",
            params![input.rows_processed, input.id],
        )?;
        self.get(&input.id)?
            .ok_or_else(|| AppError::Internal("job vanished after complete".into()))
    }

    fn fail(&self, input: FailJob) -> Result<ImportJob, AppError> {
        self.0.execute(
            "UPDATE import_jobs
             SET status = 'failed', error_code = ?1, error_message = ?2,
                 finished_at = datetime('now')
             WHERE id = ?3 AND status IN ('pending', 'running');",
            params![input.error_code, input.error_message, input.id],
        )?;
        self.get(&input.id)?
            .ok_or_else(|| AppError::Internal("job vanished after fail".into()))
    }

    fn cancel(&self, id: &str) -> Result<ImportJob, AppError> {
        let job = self
            .get(id)?
            .ok_or_else(|| AppError::NotFound(format!("import job {id}")))?;
        job.assert_cancellable()?;
        self.0.execute(
            "UPDATE import_jobs
             SET status = 'cancelled', cancelled_at = datetime('now'),
                 finished_at = datetime('now')
             WHERE id = ?1;",
            [id],
        )?;
        self.get(id)?
            .ok_or_else(|| AppError::Internal("job vanished after cancel".into()))
    }

    fn interrupt_stale(&self) -> Result<u64, AppError> {
        let changed = self.0.execute(
            "UPDATE import_jobs
             SET status = 'interrupted', finished_at = datetime('now')
             WHERE status IN ('pending', 'running');",
            [],
        )?;
        Ok(changed as u64)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::{self, tests::in_memory};
    use crate::domain::dataset::{CreateDataset, SourceKind};
    use crate::domain::dataset_version::CreateDatasetVersion;
    use crate::domain::project::CreateProject;
    use crate::repo::dataset::{DatasetRepository, SqliteDatasetRepo};
    use crate::repo::dataset_version::{DatasetVersionRepository, SqliteDatasetVersionRepo};
    use crate::repo::project::{ProjectRepository, SqliteProjectRepo};

    fn setup() -> (rusqlite::Connection, String, String) {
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
        conn.execute(
            "INSERT INTO project_dataset_links (id, project_id, dataset_id) VALUES (?1, ?2, ?3);",
            rusqlite::params![uuid::Uuid::new_v4().to_string(), pid.clone(), ds_id],
        )
        .unwrap();
        let ver_id = SqliteDatasetVersionRepo(&conn)
            .create(CreateDatasetVersion {
                dataset_id: ds_id.clone(),
                version_num: 1,
            })
            .unwrap()
            .id;
        (conn, ds_id, ver_id)
    }

    fn make_job(conn: &rusqlite::Connection, ds_id: &str, ver_id: &str) -> ImportJob {
        SqliteImportJobRepo(conn)
            .create(CreateImportJob {
                dataset_id: ds_id.to_string(),
                version_id: ver_id.to_string(),
                source_kind: "mock".to_string(),
            })
            .unwrap()
    }

    #[test]
    fn create_and_get() {
        let (conn, ds_id, ver_id) = setup();
        let job = make_job(&conn, &ds_id, &ver_id);
        assert_eq!(job.status, JobStatus::Pending);
        assert_eq!(job.progress, 0);
        let fetched = SqliteImportJobRepo(&conn).get(&job.id).unwrap().unwrap();
        assert_eq!(fetched.id, job.id);
    }

    #[test]
    fn pending_to_running() {
        let (conn, ds_id, ver_id) = setup();
        let job = make_job(&conn, &ds_id, &ver_id);
        let running = SqliteImportJobRepo(&conn).mark_running(&job.id).unwrap();
        assert_eq!(running.status, JobStatus::Running);
        assert!(running.started_at.is_some());
    }

    #[test]
    fn update_progress() {
        let (conn, ds_id, ver_id) = setup();
        let job = make_job(&conn, &ds_id, &ver_id);
        SqliteImportJobRepo(&conn).mark_running(&job.id).unwrap();
        let updated = SqliteImportJobRepo(&conn)
            .update_progress(UpdateJobProgress {
                id: job.id.clone(),
                progress: 50,
                current_step: "parsing".into(),
                rows_processed: 500,
            })
            .unwrap();
        assert_eq!(updated.progress, 50);
        assert_eq!(updated.rows_processed, 500);
        assert_eq!(updated.current_step.as_deref(), Some("parsing"));
    }

    #[test]
    fn running_to_completed() {
        let (conn, ds_id, ver_id) = setup();
        let job = make_job(&conn, &ds_id, &ver_id);
        SqliteImportJobRepo(&conn).mark_running(&job.id).unwrap();
        let done = SqliteImportJobRepo(&conn)
            .complete(CompleteJob {
                id: job.id.clone(),
                rows_processed: 1000,
            })
            .unwrap();
        assert_eq!(done.status, JobStatus::Completed);
        assert_eq!(done.progress, 100);
        assert!(done.finished_at.is_some());
    }

    #[test]
    fn running_to_failed() {
        let (conn, ds_id, ver_id) = setup();
        let job = make_job(&conn, &ds_id, &ver_id);
        SqliteImportJobRepo(&conn).mark_running(&job.id).unwrap();
        let failed = SqliteImportJobRepo(&conn)
            .fail(FailJob {
                id: job.id.clone(),
                error_code: "PARSE_ERROR".into(),
                error_message: "unexpected eof".into(),
            })
            .unwrap();
        assert_eq!(failed.status, JobStatus::Failed);
        assert_eq!(failed.error_code.as_deref(), Some("PARSE_ERROR"));
    }

    #[test]
    fn cancel_pending_job() {
        let (conn, ds_id, ver_id) = setup();
        let job = make_job(&conn, &ds_id, &ver_id);
        let cancelled = SqliteImportJobRepo(&conn).cancel(&job.id).unwrap();
        assert_eq!(cancelled.status, JobStatus::Cancelled);
        assert!(cancelled.cancelled_at.is_some());
    }

    #[test]
    fn cancel_running_job() {
        let (conn, ds_id, ver_id) = setup();
        let job = make_job(&conn, &ds_id, &ver_id);
        SqliteImportJobRepo(&conn).mark_running(&job.id).unwrap();
        let cancelled = SqliteImportJobRepo(&conn).cancel(&job.id).unwrap();
        assert_eq!(cancelled.status, JobStatus::Cancelled);
    }

    #[test]
    fn cancel_completed_job_fails() {
        let (conn, ds_id, ver_id) = setup();
        let job = make_job(&conn, &ds_id, &ver_id);
        SqliteImportJobRepo(&conn).mark_running(&job.id).unwrap();
        SqliteImportJobRepo(&conn)
            .complete(CompleteJob {
                id: job.id.clone(),
                rows_processed: 100,
            })
            .unwrap();
        let err = SqliteImportJobRepo(&conn).cancel(&job.id).unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)));
    }

    #[test]
    fn interrupt_stale_moves_pending_and_running() {
        let (conn, ds_id, ver_id) = setup();
        let j1 = make_job(&conn, &ds_id, &ver_id);
        let j2 = make_job(&conn, &ds_id, &ver_id);
        SqliteImportJobRepo(&conn).mark_running(&j2.id).unwrap();

        let repo = SqliteImportJobRepo(&conn);
        let count = repo.interrupt_stale().unwrap();
        assert_eq!(count, 2, "both pending and running must be interrupted");

        let r1 = repo.get(&j1.id).unwrap().unwrap();
        let r2 = repo.get(&j2.id).unwrap().unwrap();
        assert_eq!(r1.status, JobStatus::Interrupted);
        assert_eq!(r2.status, JobStatus::Interrupted);
    }

    #[test]
    fn interrupt_stale_skips_terminal_jobs() {
        let (conn, ds_id, ver_id) = setup();
        let j = make_job(&conn, &ds_id, &ver_id);
        SqliteImportJobRepo(&conn).mark_running(&j.id).unwrap();
        SqliteImportJobRepo(&conn)
            .complete(CompleteJob {
                id: j.id.clone(),
                rows_processed: 5,
            })
            .unwrap();

        let count = SqliteImportJobRepo(&conn).interrupt_stale().unwrap();
        assert_eq!(count, 0, "completed job must not be interrupted");
    }

    #[test]
    fn list_for_dataset() {
        let (conn, ds_id, ver_id) = setup();
        make_job(&conn, &ds_id, &ver_id);
        make_job(&conn, &ds_id, &ver_id);
        let jobs = SqliteImportJobRepo(&conn).list_for_dataset(&ds_id).unwrap();
        assert_eq!(jobs.len(), 2);
    }

    #[test]
    fn list_for_project_scopes_to_project() {
        let (conn, ds_id, ver_id) = setup();
        make_job(&conn, &ds_id, &ver_id);
        make_job(&conn, &ds_id, &ver_id);

        // A dataset in a different project must not leak in.
        let pid2 = SqliteProjectRepo(&conn)
            .create(CreateProject {
                name: "P2".into(),
                description: "".into(),
            })
            .unwrap()
            .id;
        let ds2 = SqliteDatasetRepo(&conn)
            .create(CreateDataset {
                name: "DS2".into(),
                source_kind: SourceKind::File,
            })
            .unwrap()
            .id;
        conn.execute(
            "INSERT INTO project_dataset_links (id, project_id, dataset_id) VALUES (?1, ?2, ?3);",
            rusqlite::params![uuid::Uuid::new_v4().to_string(), pid2, ds2],
        )
        .unwrap();
        make_job(&conn, &ds2, &ver_id);

        // The first project's id.
        let pid = SqliteProjectRepo(&conn)
            .list("recent")
            .unwrap()
            .iter()
            .find(|p| p.name == "P")
            .unwrap()
            .id
            .clone();

        let jobs = SqliteImportJobRepo(&conn)
            .list_for_project(&pid, 50)
            .unwrap();
        assert_eq!(jobs.len(), 2);
    }

    #[test]
    fn list_for_project_respects_limit() {
        let (conn, ds_id, ver_id) = setup();
        make_job(&conn, &ds_id, &ver_id);
        make_job(&conn, &ds_id, &ver_id);
        let pid = SqliteProjectRepo(&conn)
            .list("recent")
            .unwrap()
            .iter()
            .find(|p| p.name == "P")
            .unwrap()
            .id
            .clone();
        let jobs = SqliteImportJobRepo(&conn)
            .list_for_project(&pid, 1)
            .unwrap();
        assert_eq!(jobs.len(), 1);
    }

    #[test]
    fn list_all_covers_every_dataset_and_respects_limit() {
        let (conn, ds_id, ver_id) = setup();
        make_job(&conn, &ds_id, &ver_id);
        make_job(&conn, &ds_id, &ver_id);

        // A dataset in a DIFFERENT project (and one with no link at all) must
        // still appear in the workspace-wide listing — jobs are not assumed
        // to belong to a single project (Step 5).
        let pid2 = SqliteProjectRepo(&conn)
            .create(CreateProject {
                name: "P2".into(),
                description: "".into(),
            })
            .unwrap()
            .id;
        let ds2 = SqliteDatasetRepo(&conn)
            .create(CreateDataset {
                name: "DS2".into(),
                source_kind: SourceKind::File,
            })
            .unwrap()
            .id;
        conn.execute(
            "INSERT INTO project_dataset_links (id, project_id, dataset_id) VALUES (?1, ?2, ?3);",
            rusqlite::params![uuid::Uuid::new_v4().to_string(), pid2, ds2],
        )
        .unwrap();
        make_job(&conn, &ds2, &ver_id);

        let ds3 = SqliteDatasetRepo(&conn)
            .create(CreateDataset {
                name: "DS3".into(),
                source_kind: SourceKind::File,
            })
            .unwrap()
            .id;
        make_job(&conn, &ds3, &ver_id);

        let all = SqliteImportJobRepo(&conn).list_all(50).unwrap();
        assert_eq!(all.len(), 4, "workspace-wide listing ignores project links");
        let limited = SqliteImportJobRepo(&conn).list_all(2).unwrap();
        assert_eq!(limited.len(), 2, "limit applies");
    }

    #[test]
    fn mark_running_on_terminal_fails() {
        let (conn, ds_id, ver_id) = setup();
        let j = make_job(&conn, &ds_id, &ver_id);
        SqliteImportJobRepo(&conn).cancel(&j.id).unwrap();
        let err = SqliteImportJobRepo(&conn).mark_running(&j.id).unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)));
    }
}
