use rusqlite::Connection;
use std::path::{Path, PathBuf};

use crate::domain::dataset::{
    AddProjectDatasetLink, CreateDataset, Dataset, DatasetUsage, SourceKind,
};
use crate::domain::dataset_version::{
    CreateDatasetVersion, DatasetVersion, FailVersion, FinalizeVersion, VersionStatus,
};
use crate::error::AppError;
use crate::repo::dataset::{DatasetRepository, SqliteDatasetRepo};
use crate::repo::dataset_field::{DatasetFieldRepository, SqliteDatasetFieldRepo};
use crate::repo::dataset_version::{DatasetVersionRepository, SqliteDatasetVersionRepo};
use crate::repo::import_job::{ImportJobRepository, SqliteImportJobRepo};
use crate::repo::project_dataset_link::{
    ProjectDatasetLinkRepository, SqliteProjectDatasetLinkRepo,
};

/// Summary row returned by `list_with_version` — dataset + latest version fields joined.
#[derive(Debug, serde::Serialize)]
pub struct DatasetSummary {
    pub id: String,
    pub name: String,
    pub source_kind: SourceKind,
    pub latest_version_id: Option<String>,
    pub latest_version_num: Option<u32>,
    pub latest_status: Option<VersionStatus>,
    /// The latest version's import-job status (`pending`/`running`/`completed`/
    /// `failed`/`cancelled`/`interrupted`), resolved via the newest job that
    /// targeted that version. `None` when no version or no job exists yet —
    /// the UI falls back to the version status label.
    pub import_status: Option<String>,
    pub latest_row_count: Option<i64>,
    /// Number of schema fields on the latest version (0/`None` when not ready).
    pub field_count: Option<u64>,
    pub updated_at: String,
    /// Number of projects referencing this dataset (workspace model).
    pub reference_count: u64,
    /// Names of the referencing projects (display only, empty in project lists).
    pub referenced_by_project_names: Vec<String>,
}

/// Dataset detail for `/datasets/:datasetId` — workspace DTO with latest-version
/// summary fields so the detail page can show real row counts without a second
/// project-scoped state.
#[derive(Debug, serde::Serialize)]
pub struct DatasetDetail {
    pub id: String,
    pub name: String,
    pub source_kind: SourceKind,
    pub latest_version_id: Option<String>,
    pub latest_version_num: Option<u32>,
    pub latest_status: Option<VersionStatus>,
    pub latest_row_count: Option<i64>,
    pub created_at: String,
    pub updated_at: String,
    pub archived: bool,
}

pub struct DatasetService<'a> {
    conn: &'a Connection,
    /// Workspace datasets root — version parquet files live at
    /// `<datasets_dir>/<dataset_id>/<version_id>/data_<version_id>.parquet`.
    datasets_dir: &'a Path,
}

impl<'a> DatasetService<'a> {
    pub fn new(conn: &'a Connection, datasets_dir: &'a Path) -> Self {
        DatasetService { conn, datasets_dir }
    }

    // ── Workspace dataset API ─────────────────────────────────────────────

    /// Create a new workspace dataset (no versions yet, no project link).
    pub fn create_dataset(&self, input: CreateDataset) -> Result<Dataset, AppError> {
        if input.name.trim().is_empty() {
            return Err(AppError::InvalidInput(
                "dataset name cannot be empty".into(),
            ));
        }
        SqliteDatasetRepo(self.conn).create(input)
    }

    /// List datasets for a project (via links), enriched with latest-version fields.
    ///
    /// **库是读路径的最新一份**（2026-11-20 修正）：`DbGuard` 要到命令结束才把数据集
    /// 刷成 `dataset.json`，所以"同一条命令里刚建完就查列表"时文件里还没有这一条；
    /// 后台导入落库之后文件也会落后一轮。文件只在**库里一个数据集都没有**时兜底
    /// （库被删 / 换机恢复；见 `list_summaries_from_files`）。
    pub fn list_summaries(&self, project_id: &str) -> Result<Vec<DatasetSummary>, AppError> {
        if self.dataset_count()? == 0 {
            return self.list_summaries_from_files(project_id);
        }

        let ds_repo = SqliteDatasetRepo(self.conn);
        let ver_repo = SqliteDatasetVersionRepo(self.conn);

        let datasets = ds_repo.list_for_project(project_id)?;
        let mut summaries = Vec::with_capacity(datasets.len());

        for ds in datasets {
            let latest = ds
                .latest_version_id
                .as_deref()
                .and_then(|vid| ver_repo.get(vid).ok().flatten());

            summaries.push(DatasetSummary {
                id: ds.id,
                name: ds.name,
                source_kind: ds.source_kind,
                latest_version_id: ds.latest_version_id,
                latest_version_num: latest.as_ref().map(|v| v.version_num),
                latest_status: latest.as_ref().map(|v| v.status.clone()),
                import_status: latest
                    .as_ref()
                    .and_then(|v| self.latest_import_status_for_version(&v.id).ok().flatten()),
                latest_row_count: latest.as_ref().and_then(|v| v.row_count),
                field_count: latest
                    .as_ref()
                    .and_then(|v| self.field_count_for_version(&v.id).ok())
                    .filter(|n| *n > 0),
                updated_at: ds.updated_at,
                // Project-scoped lists don't need cross-project reference info.
                reference_count: 0,
                referenced_by_project_names: Vec::new(),
            });
        }
        Ok(summaries)
    }

    /// 库空时的兜底：按 `dataset.json` 的行 + 链接列项目列表（P3b 的恢复路径）。
    fn list_summaries_from_files(
        &self,
        project_id: &str,
    ) -> Result<Vec<DatasetSummary>, AppError> {
        let mut out = Vec::new();
        for snapshot in crate::services::dataset_store::read_all(self.datasets_dir) {
            let linked = snapshot.links.iter().any(|l| {
                crate::services::dataset_store::row_text(l, "project_id").as_deref()
                    == Some(project_id)
            });
            if !linked {
                continue;
            }
            let Some(ds) = crate::services::dataset_store::to_dataset(&snapshot) else {
                continue;
            };
            // 项目内列表不展示跨项目引用信息（与库读路径一致）
            out.push(self.summary_from(&ds, Vec::new(), false)?);
        }
        Ok(out)
    }

    /// 库里有多少个数据集（含归档）：判断"要不要按文件恢复"用。
    fn dataset_count(&self) -> Result<i64, AppError> {
        Ok(self.conn.query_row("SELECT COUNT(*) FROM datasets;", [], |r| r.get(0))?)
    }

    /// Get a dataset by ID (not found → error).
    ///
    /// **库是最新一份**（2026-11-20）：`DbGuard` 在命令结束才刷文件，同一条命令里刚建完的
    /// 数据集在 `dataset.json` 里还没有。文件只在**库里没有这一行**时兜底（删库 / 恢复）。
    pub fn get_dataset(&self, id: &str) -> Result<Dataset, AppError> {
        if let Some(dataset) = SqliteDatasetRepo(self.conn).get(id)? {
            return Ok(dataset);
        }
        if let Some(snapshot) = crate::services::dataset_store::read_one(self.datasets_dir, id)? {
            if let Some(dataset) = crate::services::dataset_store::to_dataset(&snapshot) {
                return Ok(dataset);
            }
        }
        Err(AppError::NotFound(format!("dataset {id}")))
    }

    /// 一个数据集的版本行：**库优先**，库里一行都没有时按文件兜底
    /// （后台导入刚落库、文件还没轮到刷盘时，库里才是最新的）。
    fn version_rows(&self, dataset_id: &str) -> Vec<DatasetVersion> {
        let from_db = SqliteDatasetVersionRepo(self.conn)
            .list_for_dataset(dataset_id)
            .unwrap_or_default();
        if !from_db.is_empty() {
            return from_db;
        }
        if let Ok(Some(snapshot)) =
            crate::services::dataset_store::read_one(self.datasets_dir, dataset_id)
        {
            return snapshot
                .versions
                .iter()
                .filter_map(crate::services::dataset_store::to_version)
                .collect();
        }
        Vec::new()
    }

    /// 版本清单（`list_dataset_versions` 用）。
    pub fn list_versions(&self, dataset_id: &str) -> Vec<DatasetVersion> {
        self.version_rows(dataset_id)
    }

    /// 一个版本的字段：**库优先**，库里没有这个版本的字段时按文件兜底。
    pub fn list_fields(&self, version_id: &str) -> Vec<crate::domain::dataset_field::DatasetField> {
        let from_db = SqliteDatasetFieldRepo(self.conn)
            .list_for_version(version_id)
            .unwrap_or_default();
        if !from_db.is_empty() {
            return from_db;
        }
        if let Some((dataset_id, _)) =
            crate::services::dataset_store::find_version_owner(self.datasets_dir, version_id)
        {
            return crate::services::dataset_store::to_fields(
                self.datasets_dir,
                &dataset_id,
                version_id,
            );
        }
        Vec::new()
    }

    /// Get a dataset detail with latest-version summary fields (row count).
    pub fn get_dataset_detail(&self, id: &str) -> Result<DatasetDetail, AppError> {
        let ds = self.get_dataset(id)?;
        let latest = ds
            .latest_version_id
            .as_deref()
            .and_then(|vid| self.version_rows(id).into_iter().find(|v| v.id == vid));
        Ok(DatasetDetail {
            id: ds.id,
            name: ds.name,
            source_kind: ds.source_kind,
            latest_version_id: ds.latest_version_id,
            latest_row_count: latest.as_ref().and_then(|v| v.row_count),
            latest_version_num: latest.as_ref().map(|v| v.version_num),
            latest_status: latest.as_ref().map(|v| v.status.clone()),
            created_at: ds.created_at,
            updated_at: ds.updated_at,
            archived: ds.archived,
        })
    }

    // ── Project reference API ─────────────────────────────────────────────

    /// Add a project reference to an existing workspace dataset.
    /// Only creates the link — never copies parquet, never creates versions,
    /// never starts import jobs.
    pub fn add_link(&self, input: AddProjectDatasetLink) -> Result<(), AppError> {
        // Validate the dataset exists first (FK would also catch it).
        self.get_dataset(&input.dataset_id)?;
        SqliteProjectDatasetLinkRepo(self.conn)
            .add(input)
            .map(|_| ())
    }

    /// Remove a project's reference. Other projects are unaffected; the
    /// dataset itself (and its data) is never deleted.
    pub fn remove_link(&self, project_id: &str, dataset_id: &str) -> Result<bool, AppError> {
        SqliteProjectDatasetLinkRepo(self.conn).remove(project_id, dataset_id)
    }

    /// Workspace-wide dataset list (for the global datasets page).
    ///
    /// **库是最新一份**（2026-11-20 修正，理由同 `list_summaries`）；库空时按文件恢复。
    pub fn list_all(&self, include_archived: bool) -> Result<Vec<DatasetSummary>, AppError> {
        if self.dataset_count()? == 0 {
            return self.list_all_from_files(include_archived);
        }
        self.list_all_from_db(include_archived)
    }

    /// 库空时的兜底：按文件里的数据集行 + 链接列出（P3b 的恢复路径）。
    fn list_all_from_files(&self, include_archived: bool) -> Result<Vec<DatasetSummary>, AppError> {
        let mut summaries = Vec::new();
        for snapshot in crate::services::dataset_store::read_all(self.datasets_dir) {
            let Some(ds) = crate::services::dataset_store::to_dataset(&snapshot) else {
                continue;
            };
            if ds.archived && !include_archived {
                continue;
            }
            summaries.push(self.summary_from(&ds, snapshot.links.clone(), true)?);
        }
        Ok(summaries)
    }

    /// 正常读路径：库里的行 + 链接。
    fn list_all_from_db(&self, include_archived: bool) -> Result<Vec<DatasetSummary>, AppError> {
        let datasets = SqliteDatasetRepo(self.conn).list_all(include_archived)?;
        let link_repo = SqliteProjectDatasetLinkRepo(self.conn);
        let mut summaries = Vec::with_capacity(datasets.len());
        for ds in datasets {
            let links = link_repo
                .list_for_dataset(&ds.id)?
                .into_iter()
                .map(|l| {
                    let mut row = crate::services::dataset_store::empty_row();
                    row.insert("project_id".into(), serde_json::Value::from(l.project_id));
                    row
                })
                .collect::<Vec<_>>();
            summaries.push(self.summary_from(&ds, links, true)?);
        }
        Ok(summaries)
    }

    /// 一行摘要：最新版本取自 `version_rows`（库优先、文件兜底），引用名走项目表。
    fn summary_from(
        &self,
        ds: &Dataset,
        links: Vec<crate::services::dataset_store::Row>,
        with_references: bool,
    ) -> Result<DatasetSummary, AppError> {
        let versions = self.version_rows(&ds.id);
        let latest = ds
            .latest_version_id
            .as_deref()
            .and_then(|vid| versions.into_iter().find(|v| v.id == vid));

        let mut referenced_by_project_names = Vec::new();
        let reference_count = links.len() as u64;
        if with_references && !links.is_empty() {
            let ids: Vec<String> = links
                .iter()
                .filter_map(|l| crate::services::dataset_store::row_text(l, "project_id"))
                .collect();
            if !ids.is_empty() {
                let placeholders = ids.iter().map(|_| "?").collect::<Vec<_>>().join(",");
                if let Ok(mut stmt) = self.conn.prepare(&format!(
                    "SELECT name FROM projects WHERE id IN ({placeholders});"
                )) {
                    if let Ok(rows) = stmt.query_map(rusqlite::params_from_iter(ids.iter()), |r| {
                        r.get::<_, String>(0)
                    }) {
                        referenced_by_project_names =
                            rows.collect::<Result<Vec<_>, _>>().unwrap_or_default();
                    }
                }
            }
        }

        Ok(DatasetSummary {
            id: ds.id.clone(),
            name: ds.name.clone(),
            source_kind: ds.source_kind.clone(),
            latest_version_id: ds.latest_version_id.clone(),
            latest_version_num: latest.as_ref().map(|v| v.version_num),
            latest_status: latest.as_ref().map(|v| v.status.clone()),
            import_status: latest
                .as_ref()
                .and_then(|v| self.latest_import_status_for_version(&v.id).ok().flatten()),
            latest_row_count: latest.as_ref().and_then(|v| v.row_count),
            field_count: latest
                .as_ref()
                .map(|v| self.list_fields(&v.id).len() as u64)
                .filter(|n| *n > 0),
            updated_at: ds.updated_at.clone(),
            reference_count,
            referenced_by_project_names,
        })
    }

    /// Newest import-job status for a version (best-effort — `None` when the
    /// version has no job). Used to drive the 导入状态 column on the datasets
    /// page: the import-job status is the source of truth for "is it still
    /// importing", while `latest_status` describes the *version* itself.
    fn latest_import_status_for_version(
        &self,
        version_id: &str,
    ) -> Result<Option<String>, AppError> {
        let jobs = SqliteImportJobRepo(self.conn).list_for_version(version_id)?;
        Ok(jobs
            .into_iter()
            .next()
            .map(|j| j.status.as_str().to_string()))
    }

    /// Number of schema fields persisted for a version (0 when the version
    /// was never finalized with a schema).
    fn field_count_for_version(&self, version_id: &str) -> Result<u64, AppError> {
        Ok(self.list_fields(version_id).len() as u64)
    }

    // ── Usage & safe deletion ─────────────────────────────────────────────    /// Typed usage/dependency summary used before any delete decision.
    pub fn dataset_usage(&self, dataset_id: &str) -> Result<DatasetUsage, AppError> {
        self.get_dataset(dataset_id)?;

        let link_repo = SqliteProjectDatasetLinkRepo(self.conn);
        let links = link_repo.list_for_dataset(dataset_id)?;
        let reference_count = links.len() as u64;

        let mut referenced_by_projects = Vec::with_capacity(links.len());
        let mut referenced_by_project_names = Vec::with_capacity(links.len());
        if !links.is_empty() {
            let placeholders = links.iter().map(|_| "?").collect::<Vec<_>>().join(",");
            let ids: Vec<String> = links.iter().map(|l| l.project_id.clone()).collect();
            let mut stmt = self
                .conn
                .prepare(&format!(
                    "SELECT id, name FROM projects WHERE id IN ({placeholders});"
                ))
                .map_err(AppError::from)?;
            let rows = stmt.query_map(rusqlite::params_from_iter(ids.iter()), |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })?;
            for row in rows {
                let (pid, name) = row?;
                referenced_by_projects.push(pid);
                referenced_by_project_names.push(name);
            }
        }

        let (version_count, ready_version_count) = {
            let n: i64 = self.conn.query_row(
                "SELECT COUNT(*) FROM dataset_versions WHERE dataset_id = ?1;",
                [dataset_id],
                |r| r.get(0),
            )?;
            let ready: i64 = self.conn.query_row(
                "SELECT COUNT(*) FROM dataset_versions WHERE dataset_id = ?1 AND status = 'ready';",
                [dataset_id],
                |r| r.get(0),
            )?;
            (n as u64, ready as u64)
        };

        let import_job_count: u64 = self.conn.query_row(
            "SELECT COUNT(*) FROM import_jobs WHERE dataset_id = ?1;",
            [dataset_id],
            |r| r.get(0),
        )?;

        Ok(DatasetUsage {
            dataset_id: dataset_id.to_string(),
            reference_count,
            referenced_by_projects,
            referenced_by_project_names,
            has_versions: version_count > 0,
            version_count,
            ready_version_count,
            has_import_jobs: import_job_count > 0,
            import_job_count,
        })
    }

    /// Archive a dataset (soft delete). References remain valid; the row is
    /// hidden from lists. Safe whenever the dataset exists.
    pub fn archive_dataset(&self, dataset_id: &str) -> Result<(), AppError> {
        self.get_dataset(dataset_id)?;
        SqliteDatasetRepo(self.conn).archive(dataset_id)
    }

    /// Rename a workspace dataset. Validates the name is non-empty.
    pub fn rename_dataset(&self, dataset_id: &str, name: &str) -> Result<Dataset, AppError> {
        if name.trim().is_empty() {
            return Err(AppError::InvalidInput(
                "dataset name cannot be empty".into(),
            ));
        }
        self.get_dataset(dataset_id)?;
        SqliteDatasetRepo(self.conn).rename(dataset_id, name.trim())
    }

    /// Permanently delete a dataset — only when no project references it.
    /// Versions/fields/import-jobs cascade via FK; parquet files are removed
    /// from the datasets root (best-effort, never fails the call).
    pub fn delete_dataset(&self, dataset_id: &str) -> Result<DatasetUsage, AppError> {
        let usage = self.dataset_usage(dataset_id)?;
        let repo = SqliteDatasetRepo(self.conn);
        // Project references (links) cascade-delete via FK — deleting a
        // dataset automatically unbinds it from every project. The caller
        // should surface `usage` (reference count/names) for confirmation.
        repo.delete(dataset_id)?;
        let dir = self.dataset_dir(dataset_id);
        if dir.exists() {
            if let Err(e) = std::fs::remove_dir_all(&dir) {
                tracing::warn!(
                    dataset_id,
                    path = %dir.display(),
                    error = %e,
                    "dataset row deleted but dataset dir removal failed"
                );
            }
        }
        Ok(usage)
    }

    // ── File layout ───────────────────────────────────────────────────────

    /// Absolute directory for a dataset's version files.
    pub fn dataset_dir(&self, dataset_id: &str) -> PathBuf {
        self.datasets_dir.join(dataset_id)
    }

    /// Absolute directory for one version's files.
    pub fn version_dir(&self, dataset_id: &str, version_id: &str) -> PathBuf {
        Self::version_dir_at(self.datasets_dir, dataset_id, version_id)
    }

    /// Absolute directory for one version's files (static — used by commands).
    pub fn version_dir_at(root: &Path, dataset_id: &str, version_id: &str) -> PathBuf {
        root.join(dataset_id).join(version_id)
    }

    /// Relative (to datasets_dir) parquet path for a finalized version.
    pub fn version_parquet_rel(&self, dataset_id: &str, version_id: &str) -> String {
        format!("{dataset_id}/{version_id}/data_{version_id}.parquet")
    }

    // ── Import config (unchanged semantics, workspace dataset) ────────────

    /// Persist the import configuration JSON for a dataset (used on refresh).
    pub fn save_import_config(&self, dataset_id: &str, config_json: &str) -> Result<(), AppError> {
        // Ensure the dataset exists before writing.
        self.get_dataset(dataset_id)?;
        SqliteDatasetRepo(self.conn).save_import_config(dataset_id, config_json)
    }

    /// Read the persisted import configuration JSON for a dataset.
    /// Returns `None` when the dataset has no saved config (or the config is `{}`).
    pub fn get_import_config(&self, dataset_id: &str) -> Result<Option<String>, AppError> {
        let ds = self.get_dataset(dataset_id)?;
        let json = ds.import_config_json;
        if json.trim().is_empty() || json.trim() == "{}" {
            Ok(None)
        } else {
            Ok(Some(json))
        }
    }

    // ── Version lifecycle (unchanged) ─────────────────────────────────────

    /// Allocate a new version in `creating` state.
    /// The version ID is assigned immediately; content is not written until `finalize`.
    pub fn create_version(&self, dataset_id: &str) -> Result<DatasetVersion, AppError> {
        // Verify dataset exists.
        self.get_dataset(dataset_id)?;

        // Version numbers are only assigned on SUCCESS (see repo finalize):
        // a creating version is unnumbered (0), so failed imports never
        // occupy a number and successful ones stay consecutive.
        SqliteDatasetVersionRepo(self.conn).create(CreateDatasetVersion {
            dataset_id: dataset_id.to_string(),
            version_num: 0,
        })
    }

    /// Finalize a `creating` version to `ready`.
    /// Also promotes it to `latest_version_id` on the parent dataset.
    /// Returns `InvalidInput` if the version is already `ready` (immutability).
    pub fn finalize_version(&self, input: FinalizeVersion) -> Result<DatasetVersion, AppError> {
        let ver_repo = SqliteDatasetVersionRepo(self.conn);

        // assert_mutable is called inside repo.finalize — error bubbles up unchanged.
        let ready_ver = ver_repo.finalize(input)?;

        // Promote to latest if this version is newer than the current latest.
        let ds_repo = SqliteDatasetRepo(self.conn);
        let dataset = ds_repo
            .get(&ready_ver.dataset_id)?
            .ok_or_else(|| AppError::Internal("dataset vanished after finalize".into()))?;

        let should_promote = match &dataset.latest_version_id {
            None => true,
            Some(current_vid) => {
                let current = ver_repo.get(current_vid)?.ok_or_else(|| {
                    AppError::Internal("latest_version_id points to missing row".into())
                })?;
                ready_ver.version_num > current.version_num
            }
        };

        if should_promote {
            ds_repo.set_latest_version(&ready_ver.dataset_id, &ready_ver.id)?;
        }

        Ok(ready_ver)
    }

    /// Record a processing failure on a `creating` version.
    pub fn fail_version(&self, input: FailVersion) -> Result<DatasetVersion, AppError> {
        SqliteDatasetVersionRepo(self.conn).fail(input)
    }

    /// Discard a `creating` version that never received data (wizard cancel).
    /// Only `creating` versions are removable — `ready`/`failed` are guarded
    /// inside the repo.
    pub fn delete_creating_version(&self, id: &str) -> Result<(), AppError> {
        SqliteDatasetVersionRepo(self.conn).delete_creating(id)
    }

    /// Delete a dataset that has no versions yet (wizard cancel before import).
    /// Fails with `InvalidInput` when any version exists, so data is never
    /// silently destroyed; cascading link cleanup handles references.
    pub fn delete_dataset_without_versions(&self, dataset_id: &str) -> Result<(), AppError> {
        let ds = self.get_dataset(dataset_id)?;
        if ds.archived {
            return Err(AppError::InvalidInput(format!(
                "dataset {dataset_id} is archived"
            )));
        }
        let count: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM dataset_versions WHERE dataset_id = ?1;",
            [dataset_id],
            |r| r.get(0),
        )?;
        if count > 0 {
            return Err(AppError::InvalidInput(format!(
                "dataset {dataset_id} has {count} version(s) and cannot be deleted"
            )));
        }
        SqliteDatasetRepo(self.conn).delete(dataset_id)
    }

    /// Get a single version by ID.
    pub fn get_version(&self, id: &str) -> Result<DatasetVersion, AppError> {
        SqliteDatasetVersionRepo(self.conn)
            .get(id)?
            .ok_or_else(|| AppError::NotFound(format!("version {id}")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::{self, tests::in_memory};
    use crate::domain::project::CreateProject;
    use crate::repo::project::{ProjectRepository, SqliteProjectRepo};
    use tempfile::TempDir;

    fn setup() -> (rusqlite::Connection, String, TempDir) {
        let mut conn = in_memory();
        migrations::run(&mut conn).unwrap();
        let pid = SqliteProjectRepo(&conn)
            .create(CreateProject {
                name: "P".into(),
                description: "".into(),
            })
            .unwrap()
            .id;
        let dir = TempDir::new().unwrap();
        (conn, pid, dir)
    }

    fn make_ds(svc: &DatasetService<'_>, pid: &str, name: &str) -> Dataset {
        let ds = svc
            .create_dataset(CreateDataset {
                name: name.into(),
                source_kind: SourceKind::File,
            })
            .unwrap();
        svc.add_link(AddProjectDatasetLink {
            project_id: pid.into(),
            dataset_id: ds.id.clone(),
            alias: None,
            description: None,
        })
        .unwrap();
        ds
    }

    #[test]
    fn create_dataset_and_list_summary() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "Sales");
        let summaries = svc.list_summaries(&pid).unwrap();
        assert_eq!(summaries.len(), 1);
        assert_eq!(summaries[0].id, ds.id);
        assert!(summaries[0].latest_version_id.is_none());
    }

    /// 回归（2026-11-20）：用户报的 `dataset vanished after create`。
    ///
    /// `DbGuard` 要到**命令结束**才把数据集刷成 `dataset.json`；同一命令里"建完立刻
    /// 读列表"时文件里还没有这一条。列表若只认文件，就会出现"刚建完就查不到"。
    #[test]
    fn newly_created_dataset_is_visible_even_when_mirror_files_exist() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let first = make_ds(&svc, &pid, "First");
        // 模拟第一条命令结束时的刷盘（文件镜像里已有第一个数据集）
        crate::services::dataset_store::sync_dataset(&conn, dir.path(), &first.id).unwrap();

        // 第二条是在"同一条命令里刚建完、文件还没刷盘"的状态
        let second = make_ds(&svc, &pid, "Second");
        let summaries = svc.list_summaries(&pid).unwrap();
        let ids: Vec<&str> = summaries.iter().map(|s| s.id.as_str()).collect();
        assert!(
            ids.contains(&second.id.as_str()),
            "刚建完的数据集必须在项目列表里（实际拿到 {ids:?}）"
        );
        assert!(ids.contains(&first.id.as_str()));

        let all = svc.list_all(false).unwrap();
        assert!(
            all.iter().any(|s| s.id == second.id),
            "工作区列表同样要能看到刚建完的数据集"
        );
    }

    /// 文件镜像落后于库时，读必须以**库**为准（后台导入落库、文件还没轮到刷盘）。
    #[test]
    fn reads_use_live_rows_when_the_mirror_is_behind() {
        use crate::domain::dataset_version::FinalizeVersion;

        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "Live");
        // 这一刻刷盘：文件里是还没有任何版本的空壳
        crate::services::dataset_store::sync_dataset(&conn, dir.path(), &ds.id).unwrap();

        // 之后后台任务把版本写进库（没有刷文件）
        let v = svc.create_version(&ds.id).unwrap();
        svc.finalize_version(FinalizeVersion {
            id: v.id.clone(),
            row_count: 17,
            file_path: format!("{}/v1/data_v1.parquet", ds.id),
        })
        .unwrap();

        let detail = svc.get_dataset_detail(&ds.id).unwrap();
        assert_eq!(
            detail.latest_version_id.as_deref(),
            Some(v.id.as_str()),
            "详情要看到库里刚落的版本，而不是文件里那个旧的空壳"
        );
        let versions = svc.list_versions(&ds.id);
        assert_eq!(versions.len(), 1);
        assert_eq!(versions[0].id, v.id);

        let summary = &svc.list_summaries(&pid).unwrap()[0];
        assert_eq!(summary.latest_version_id.as_deref(), Some(v.id.as_str()));
        assert_eq!(summary.latest_version_num, Some(1));
        assert_eq!(summary.latest_row_count, Some(17));
    }

    #[test]
    fn empty_name_rejected() {
        let (conn, _pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let err = svc
            .create_dataset(CreateDataset {
                name: "  ".into(),
                source_kind: SourceKind::File,
            })
            .unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)));
    }

    #[test]
    fn create_version_is_unnumbered_and_finalize_assigns() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "D");
        // Creating versions carry no number (failed imports must not occupy
        // version numbers).
        let v1 = svc.create_version(&ds.id).unwrap();
        let v2 = svc.create_version(&ds.id).unwrap();
        assert_eq!(v1.version_num, 0);
        assert_eq!(v2.version_num, 0);

        // Success gets the next consecutive number.
        let ready = svc
            .finalize_version(FinalizeVersion {
                id: v2.id.clone(),
                row_count: 5,
                file_path: "d/v2/data_v2.parquet".into(),
            })
            .unwrap();
        assert_eq!(ready.version_num, 1);
    }

    #[test]
    fn finalize_promotes_latest_version() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "D");
        let v = svc.create_version(&ds.id).unwrap();
        svc.finalize_version(FinalizeVersion {
            id: v.id.clone(),
            row_count: 100,
            file_path: "d/v1/data_v1.parquet".into(),
        })
        .unwrap();

        let summary = &svc.list_summaries(&pid).unwrap()[0];
        assert_eq!(summary.latest_version_id.as_deref(), Some(v.id.as_str()));
        assert_eq!(summary.latest_row_count, Some(100));
        assert_eq!(summary.latest_status, Some(VersionStatus::Ready));
    }

    #[test]
    fn modifying_ready_version_returns_invalid_input() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "D");
        let v = svc.create_version(&ds.id).unwrap();
        svc.finalize_version(FinalizeVersion {
            id: v.id.clone(),
            row_count: 50,
            file_path: "d/v1.parquet".into(),
        })
        .unwrap();

        let err = svc
            .finalize_version(FinalizeVersion {
                id: v.id.clone(),
                row_count: 999,
                file_path: "d/tampered.parquet".into(),
            })
            .unwrap_err();
        assert!(
            matches!(err, AppError::InvalidInput(_)),
            "expected InvalidInput for ready-version mutation, got {err:?}"
        );
    }

    #[test]
    fn newer_version_supersedes_latest() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "D");
        let v1 = svc.create_version(&ds.id).unwrap();
        svc.finalize_version(FinalizeVersion {
            id: v1.id.clone(),
            row_count: 10,
            file_path: "d/v1.parquet".into(),
        })
        .unwrap();
        let v2 = svc.create_version(&ds.id).unwrap();
        svc.finalize_version(FinalizeVersion {
            id: v2.id.clone(),
            row_count: 20,
            file_path: "d/v2.parquet".into(),
        })
        .unwrap();

        let summary = &svc.list_summaries(&pid).unwrap()[0];
        assert_eq!(summary.latest_version_id.as_deref(), Some(v2.id.as_str()));
        assert_eq!(summary.latest_row_count, Some(20));
    }

    #[test]
    fn delete_creating_version_removes_version_only() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "D");
        let v = svc.create_version(&ds.id).unwrap();
        svc.delete_creating_version(&v.id).unwrap();
        assert!(
            svc.get_version(&v.id).is_err(),
            "creating version gone after delete"
        );
        // The dataset itself survives — cancel never destroys the dataset.
        assert_eq!(svc.list_summaries(&pid).unwrap().len(), 1);
    }

    #[test]
    fn delete_ready_version_is_rejected() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "D");
        let v = svc.create_version(&ds.id).unwrap();
        svc.finalize_version(FinalizeVersion {
            id: v.id.clone(),
            row_count: 10,
            file_path: "d/v1.parquet".into(),
        })
        .unwrap();
        let err = svc.delete_creating_version(&v.id).unwrap_err();
        assert!(
            matches!(err, AppError::InvalidInput(_)),
            "ready version must not be deletable"
        );
    }

    #[test]
    fn delete_dataset_without_versions_works_and_cascades_links() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "Temp");
        assert_eq!(svc.list_summaries(&pid).unwrap().len(), 1);
        svc.delete_dataset_without_versions(&ds.id).unwrap();
        assert!(svc.get_dataset(&ds.id).is_err(), "dataset row deleted");
        assert!(
            svc.list_summaries(&pid).unwrap().is_empty(),
            "link cascaded away with the dataset"
        );
    }

    #[test]
    fn delete_dataset_with_versions_is_rejected() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "Keep");
        svc.create_version(&ds.id).unwrap();
        let err = svc.delete_dataset_without_versions(&ds.id).unwrap_err();
        assert!(
            matches!(err, AppError::InvalidInput(_)),
            "dataset with versions must not be deletable through this path"
        );
        assert!(svc.get_dataset(&ds.id).is_ok(), "dataset preserved");
    }

    #[test]
    fn delete_dataset_without_versions_keeps_other_projects_intact() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "D");
        let other_pid = SqliteProjectRepo(&conn)
            .create(CreateProject {
                name: "P2".into(),
                description: "".into(),
            })
            .unwrap()
            .id;
        svc.add_link(AddProjectDatasetLink {
            project_id: other_pid.clone(),
            dataset_id: ds.id.clone(),
            alias: None,
            description: None,
        })
        .unwrap();
        svc.delete_dataset_without_versions(&ds.id).unwrap();
        assert!(
            svc.list_summaries(&pid).unwrap().is_empty(),
            "both projects lose their reference after the dataset is deleted"
        );
    }

    #[test]
    fn import_config_roundtrip() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "Cfg");
        assert!(svc.get_import_config(&ds.id).unwrap().is_none());
        svc.save_import_config(&ds.id, r#"{"sheet_name":"Sheet2"}"#)
            .unwrap();
        assert_eq!(
            svc.get_import_config(&ds.id).unwrap().as_deref(),
            Some(r#"{"sheet_name":"Sheet2"}"#)
        );
    }

    #[test]
    fn import_config_save_rejects_missing_dataset() {
        let (conn, _pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let err = svc.save_import_config("missing", "{}").unwrap_err();
        assert!(matches!(err, AppError::NotFound(_)));
    }

    // ── Reference & deletion semantics ────────────────────────────────────

    #[test]
    fn shared_dataset_visible_in_two_projects() {
        let (conn, pid1, dir) = setup();
        let pid2 = SqliteProjectRepo(&conn)
            .create(CreateProject {
                name: "Q".into(),
                description: "".into(),
            })
            .unwrap()
            .id;
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid1, "Shared");
        svc.add_link(AddProjectDatasetLink {
            project_id: pid2.clone(),
            dataset_id: ds.id.clone(),
            alias: None,
            description: None,
        })
        .unwrap();

        assert_eq!(svc.list_summaries(&pid1).unwrap().len(), 1);
        assert_eq!(svc.list_summaries(&pid2).unwrap().len(), 1);
        let usage = svc.dataset_usage(&ds.id).unwrap();
        assert_eq!(usage.reference_count, 2);
    }

    #[test]
    fn removing_one_link_keeps_other_project() {
        let (conn, pid1, dir) = setup();
        let pid2 = SqliteProjectRepo(&conn)
            .create(CreateProject {
                name: "Q".into(),
                description: "".into(),
            })
            .unwrap()
            .id;
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid1, "Shared");
        svc.add_link(AddProjectDatasetLink {
            project_id: pid2.clone(),
            dataset_id: ds.id.clone(),
            alias: None,
            description: None,
        })
        .unwrap();

        assert!(svc.remove_link(&pid1, &ds.id).unwrap());
        assert_eq!(svc.list_summaries(&pid1).unwrap().len(), 0);
        assert_eq!(svc.list_summaries(&pid2).unwrap().len(), 1);
        assert!(svc.get_dataset(&ds.id).is_ok(), "dataset itself survives");
    }

    #[test]
    fn project_delete_does_not_delete_dataset() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "Keep");
        // Deleting the project cascades the link, not the dataset.
        SqliteProjectRepo(&conn).delete(&pid).unwrap();
        assert!(svc.get_dataset(&ds.id).is_ok(), "dataset must survive");
        let usage = svc.dataset_usage(&ds.id).unwrap();
        assert_eq!(usage.reference_count, 0);
    }

    #[test]
    fn delete_cascades_project_links() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "Busy");
        let usage = svc.delete_dataset(&ds.id).unwrap();
        assert!(usage.reference_count >= 1, "usage records the unbound refs");
        assert!(svc.get_dataset(&ds.id).is_err(), "dataset gone");
        // The project is auto-unbound (no dangling link, not in summaries).
        assert!(
            !svc.list_summaries(&pid)
                .unwrap()
                .iter()
                .any(|s| s.id == ds.id),
            "project must not list the deleted dataset"
        );
    }

    #[test]
    fn delete_after_unlink_removes_dataset_and_files() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "Gone");
        // Create a version file under the new layout.
        let vdir = svc.version_dir(&ds.id, "v1");
        std::fs::create_dir_all(&vdir).unwrap();
        std::fs::write(vdir.join("data_v1.parquet"), b"data").unwrap();

        svc.remove_link(&pid, &ds.id).unwrap();
        let usage = svc.delete_dataset(&ds.id).unwrap();
        assert_eq!(usage.reference_count, 0);
        assert!(svc.get_dataset(&ds.id).is_err());
        assert!(!dir.path().join(&ds.id).exists(), "dataset dir removed");
    }

    #[test]
    fn archive_is_safe_even_with_references() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "Old");
        svc.archive_dataset(&ds.id).unwrap();
        assert!(svc.get_dataset(&ds.id).unwrap().archived);
        // Hidden from project list.
        assert_eq!(svc.list_summaries(&pid).unwrap().len(), 0);
    }

    #[test]
    fn rename_dataset_updates_name() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "Old");
        let renamed = svc.rename_dataset(&ds.id, "New").unwrap();
        assert_eq!(renamed.name, "New");
        assert_eq!(svc.get_dataset(&ds.id).unwrap().name, "New");
    }

    #[test]
    fn rename_dataset_rejects_empty_name() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "D");
        let err = svc.rename_dataset(&ds.id, "  ").unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)));
        assert_eq!(svc.get_dataset(&ds.id).unwrap().name, "D");
    }

    #[test]
    fn version_dir_layout_is_per_dataset() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "Layout");
        assert_eq!(
            svc.version_parquet_rel(&ds.id, "v9"),
            format!("{}/v9/data_v9.parquet", ds.id)
        );
        let vdir = svc.version_dir(&ds.id, "v9");
        assert!(vdir.starts_with(dir.path()));
        assert!(vdir.ends_with(format!("{}/v9", ds.id)));
    }

    #[test]
    fn duplicate_link_rejected_at_service() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "Dup");
        // Second add of the same (project, dataset) pair → InvalidInput.
        let err = svc
            .add_link(AddProjectDatasetLink {
                project_id: pid.clone(),
                dataset_id: ds.id.clone(),
                alias: None,
                description: None,
            })
            .unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)));
        // Still exactly one link.
        let usage = svc.dataset_usage(&ds.id).unwrap();
        assert_eq!(usage.reference_count, 1);
    }

    #[test]
    fn usage_reports_versions_and_jobs() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "Usage");
        let v = svc.create_version(&ds.id).unwrap();
        svc.finalize_version(FinalizeVersion {
            id: v.id.clone(),
            row_count: 5,
            file_path: format!("{}/v1/data_v1.parquet", ds.id),
        })
        .unwrap();
        conn.execute(
            "INSERT INTO import_jobs (id, dataset_id, version_id, source_kind, status)
             VALUES ('j1', ?1, ?2, 'file', 'completed');",
            rusqlite::params![ds.id, v.id],
        )
        .unwrap();

        let usage = svc.dataset_usage(&ds.id).unwrap();
        assert_eq!(usage.reference_count, 1);
        assert_eq!(usage.version_count, 1);
        assert_eq!(usage.ready_version_count, 1);
        assert_eq!(usage.import_job_count, 1);
        assert!(usage.has_versions);
        assert!(usage.has_import_jobs);
        assert_eq!(usage.referenced_by_project_names, vec!["P".to_string()]);
    }

    #[test]
    fn list_all_reports_reference_counts_and_project_names() {
        let (conn, pid, dir) = setup();
        let pid2 = SqliteProjectRepo(&conn)
            .create(CreateProject {
                name: "Q".into(),
                description: "".into(),
            })
            .unwrap()
            .id;
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "Shared");
        svc.add_link(AddProjectDatasetLink {
            project_id: pid2.clone(),
            dataset_id: ds.id.clone(),
            alias: None,
            description: None,
        })
        .unwrap();

        let all = svc.list_all(false).unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].reference_count, 2);
        let mut names = all[0].referenced_by_project_names.clone();
        names.sort();
        assert_eq!(names, vec!["P".to_string(), "Q".to_string()]);

        // Project-scoped list carries no cross-project reference info.
        let proj = svc.list_summaries(&pid).unwrap();
        assert_eq!(proj[0].reference_count, 0);
        assert!(proj[0].referenced_by_project_names.is_empty());
    }

    #[test]
    fn summary_carries_import_status_and_field_count() {
        let (conn, pid, dir) = setup();
        let svc = DatasetService::new(&conn, dir.path());
        let ds = make_ds(&svc, &pid, "Rich");
        let v = svc.create_version(&ds.id).unwrap();
        svc.finalize_version(FinalizeVersion {
            id: v.id.clone(),
            row_count: 42,
            file_path: format!("{}/v1/data_v1.parquet", ds.id),
        })
        .unwrap();

        // Persist a schema + a completed import job for the version.
        use crate::domain::dataset_field::{CreateDatasetField, FieldDtype};
        use crate::repo::dataset_field::{DatasetFieldRepository, SqliteDatasetFieldRepo};
        use crate::repo::import_job::{ImportJobRepository, SqliteImportJobRepo};
        SqliteDatasetFieldRepo(&conn)
            .create_bulk(vec![
                CreateDatasetField {
                    version_id: v.id.clone(),
                    name: "a".into(),
                    dtype: FieldDtype::Integer,
                    nullable: false,
                    ordinal: 0,
                    display_format: "plain".into(),
                    display_decimals: -1,
                    display_thousands: true,
                    null_display: String::new(),
                    display_align: "auto".into(),
                    display_valign: "top".into(),
                    display_max_len: 0,
                    display_prefix: "".into(),
                    display_suffix: "".into(),
                    display_wrap: false,
                    display_unit: "none".into(),
                    display_negative: "minus".into(),
                    display_date_format: "iso".into(),
                    display_boolean_style: "yesno".into(),
                    display_boolean_true: "".into(),
                    display_boolean_false: "".into(),
                    display_as_text: false,
                    semantic_role: "auto".into(),
                },
                CreateDatasetField {
                    version_id: v.id.clone(),
                    name: "b".into(),
                    dtype: FieldDtype::String,
                    nullable: true,
                    ordinal: 1,
                    display_format: "plain".into(),
                    display_decimals: -1,
                    display_thousands: true,
                    null_display: String::new(),
                    display_align: "auto".into(),
                    display_valign: "top".into(),
                    display_max_len: 0,
                    display_prefix: "".into(),
                    display_suffix: "".into(),
                    display_wrap: false,
                    display_unit: "none".into(),
                    display_negative: "minus".into(),
                    display_date_format: "iso".into(),
                    display_boolean_style: "yesno".into(),
                    display_boolean_true: "".into(),
                    display_boolean_false: "".into(),
                    display_as_text: false,
                    semantic_role: "auto".into(),
                },
            ])
            .unwrap();
        let job = SqliteImportJobRepo(&conn)
            .create(crate::domain::import_job::CreateImportJob {
                dataset_id: ds.id.clone(),
                version_id: v.id.clone(),
                source_kind: "file".into(),
            })
            .unwrap();
        SqliteImportJobRepo(&conn).mark_running(&job.id).unwrap();
        SqliteImportJobRepo(&conn)
            .complete(crate::domain::import_job::CompleteJob {
                id: job.id.clone(),
                rows_processed: 42,
            })
            .unwrap();

        let summary = &svc.list_all(false).unwrap()[0];
        assert_eq!(summary.import_status.as_deref(), Some("completed"));
        assert_eq!(summary.field_count, Some(2));
    }
}
