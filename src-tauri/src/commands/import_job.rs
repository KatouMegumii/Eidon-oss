use serde::Deserialize;
use tauri::State;

use crate::domain::import_job::ImportJob;
use crate::error::{AppError, CommandResult};
use crate::repo::import_job::{ImportJobRepository, SqliteImportJobRepo};
use crate::services::import_job::spawn_import;
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct StartImportJobArgs {
    pub dataset_id: String,
    pub version_id: String,
    pub source_kind: String,
}

/// Start a background import job and return its initial row immediately.
#[tauri::command]
pub fn start_import_job(
    args: StartImportJobArgs,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> CommandResult<ImportJob> {
    spawn_import(
        state.db.clone(),
        app,
        state.job_registry.clone(),
        args.dataset_id,
        args.version_id,
        args.source_kind,
    )
    .map_err(Into::into)
}

/// Request cancellation for a running or pending job.
/// Returns the updated job row (status may already be terminal if the race
/// was lost; the frontend should use the event stream as the source of truth).
#[tauri::command]
pub fn cancel_import_job(id: String, state: State<'_, AppState>) -> CommandResult<ImportJob> {
    // Signal the in-memory cancel token first (non-blocking).
    state.job_registry.cancel(&id);

    // Write the cancelled status to the DB.
    let conn = state
        .db
        .lock()
        .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;
    let repo = SqliteImportJobRepo(&conn);
    let job = repo
        .get(&id)?
        .ok_or_else(|| AppError::NotFound(format!("job {id}")))?;

    if job.status.is_terminal() {
        // Already done — return current state without error.
        return Ok(job);
    }

    repo.cancel(&id).map_err(Into::into)
}

/// List all import jobs for a given dataset.
#[tauri::command(rename_all = "snake_case")]
pub fn list_import_jobs(
    dataset_id: String,
    state: State<'_, AppState>,
) -> CommandResult<Vec<ImportJob>> {
    let conn = state
        .db
        .lock()
        .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;
    SqliteImportJobRepo(&conn)
        .list_for_dataset(&dataset_id)
        .map_err(Into::into)
}

/// An import job plus the dataset name it belongs to (for the history panel).
#[derive(Debug, serde::Serialize)]
pub struct ImportJobWithDataset {
    #[serde(flatten)]
    pub job: ImportJob,
    pub dataset_name: String,
    /// Names of the projects currently referencing the job's dataset
    /// (workspace model — context only, not ownership). Empty when the
    /// dataset has no references or was removed.
    #[serde(default)]
    pub project_context: Vec<String>,
}

/// List recent import jobs across all datasets of a project (newest first).
/// Used by the persistent "import history" entry point.
#[tauri::command(rename_all = "snake_case")]
pub fn list_project_import_jobs(
    project_id: String,
    limit: Option<u32>,
    state: State<'_, AppState>,
) -> CommandResult<Vec<ImportJobWithDataset>> {
    use crate::repo::dataset::{DatasetRepository, SqliteDatasetRepo};

    let conn = state
        .db
        .lock()
        .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;

    let limit = limit.unwrap_or(50);
    let jobs = SqliteImportJobRepo(&conn).list_for_project(&project_id, limit)?;

    // Map dataset_id → name for display (workspace datasets via links).
    let datasets = SqliteDatasetRepo(&conn).list_for_project(&project_id)?;
    let name_by_id: std::collections::HashMap<String, String> = datasets
        .into_iter()
        .map(|d| (d.id.clone(), d.name))
        .collect();

    Ok(jobs
        .into_iter()
        .map(|job| {
            let dataset_name = name_by_id
                .get(&job.dataset_id)
                .cloned()
                .unwrap_or_else(|| "（数据集已删除）".into());
            ImportJobWithDataset {
                job,
                dataset_name,
                // Project-scoped listing: the requesting project is the context.
                project_context: vec![project_id.clone()],
            }
        })
        .collect())
}

/// Workspace-wide job listing for the global task center (newest first).
/// NOT project-scoped: jobs are tied to a workspace dataset, which may be
/// referenced by any number of projects or none (Step 5 — no per-project
/// ownership assumption). `dataset_name` is resolved globally so a job stays
/// readable even when the dataset lost all references or was removed.
#[tauri::command(rename_all = "snake_case")]
pub fn list_all_import_jobs(
    limit: Option<u32>,
    state: State<'_, AppState>,
) -> CommandResult<Vec<ImportJobWithDataset>> {
    use crate::repo::dataset::{DatasetRepository, SqliteDatasetRepo};

    let conn = state
        .db
        .lock()
        .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;

    let limit = limit.unwrap_or(50);
    let jobs = SqliteImportJobRepo(&conn).list_all(limit)?;

    // Workspace-wide name + project-context map (archived datasets included).
    let datasets = SqliteDatasetRepo(&conn).list_all(true)?;
    let name_by_id: std::collections::HashMap<String, String> = datasets
        .into_iter()
        .map(|d| (d.id.clone(), d.name))
        .collect();

    // dataset_id → referencing project names (via links), for display only.
    let mut projects_by_dataset: std::collections::HashMap<String, Vec<String>> =
        std::collections::HashMap::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT l.dataset_id, p.name
         FROM project_dataset_links l JOIN projects p ON p.id = l.project_id;",
    ) {
        if let Ok(rows) =
            stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        {
            for row in rows.flatten() {
                projects_by_dataset.entry(row.0).or_default().push(row.1);
            }
        }
    }

    Ok(jobs
        .into_iter()
        .map(|job| {
            let dataset_name = name_by_id
                .get(&job.dataset_id)
                .cloned()
                .unwrap_or_else(|| "（数据集已删除）".into());
            let project_context = projects_by_dataset
                .get(&job.dataset_id)
                .cloned()
                .unwrap_or_default();
            ImportJobWithDataset {
                job,
                dataset_name,
                project_context,
            }
        })
        .collect())
}

/// Get a single import job by ID.
#[tauri::command]
pub fn get_import_job(id: String, state: State<'_, AppState>) -> CommandResult<ImportJob> {
    let conn = state
        .db
        .lock()
        .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;
    SqliteImportJobRepo(&conn)
        .get(&id)?
        .ok_or_else(|| AppError::NotFound(format!("job {id}")))
        .map_err(Into::into)
}
