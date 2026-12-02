use std::path::{Path, PathBuf};

use crate::domain::project::{CreateProject, Project, RenameProject};
use crate::domain::project_manifest::ProjectManifest;
use crate::error::AppError;
use crate::repo::project::{ProjectRepository, SqliteProjectRepo};
use crate::repo::project_dataset_link::{ProjectDatasetLinkRepository, SqliteProjectDatasetLinkRepo};
use rusqlite::Connection;

/// All project file-system operations live here.
/// Commands call this service; they never touch the file-system directly.
pub struct ProjectService<'a> {
    conn: &'a Connection,
    projects_dir: &'a Path,
    /// 工作区回收站根（`<workspace>/.eidon/trash`）：删项目时整目录挪进去。
    trash_root: PathBuf,
}

impl<'a> ProjectService<'a> {
    pub fn new(
        conn: &'a Connection,
        projects_dir: &'a Path,
        trash_root: impl Into<PathBuf>,
    ) -> Self {
        ProjectService {
            conn,
            projects_dir,
            trash_root: trash_root.into(),
        }
    }

    /// 项目目录：`<projects>/<名字>--<id8>`（老布局的裸 UUID 也认）。
    fn project_dir(&self, id: &str) -> PathBuf {
        crate::services::project_paths::resolve(self.projects_dir, id)
    }

    fn manifest_path(&self, id: &str) -> PathBuf {
        self.project_dir(id).join("project.json")
    }

    /// Create a project:
    ///   1. Insert the DB row.
    ///   2. Create the directory + manifest.
    ///   3. On any FS failure, delete the DB row (compensation).
    pub fn create(&self, input: CreateProject) -> Result<Project, AppError> {
        let repo = SqliteProjectRepo(self.conn);
        let p = repo.create(input)?;

        let dir = self.project_dir(&p.id);
        let result = self.init_project_dir(&p);

        if let Err(e) = result {
            // Compensate: remove the DB row so we don't leave an orphan.
            let _ = repo.delete(&p.id);
            tracing::error!(project_id = %p.id, "project dir init failed, rolled back db row");
            return Err(e);
        }

        tracing::info!(project_id = %p.id, path = %dir.display(), "project created");
        Ok(p)
    }

    fn init_project_dir(&self, p: &Project) -> Result<(), AppError> {
        let dir = crate::services::project_paths::target_dir(self.projects_dir, &p.id, &p.name);
        std::fs::create_dir_all(&dir)?;

        let manifest = ProjectManifest {
            id: p.id.clone(),
            name: p.name.clone(),
            schema_version: 1,
            created_at: p.created_at.clone(),
        };
        let json = serde_json::to_string_pretty(&manifest)
            .map_err(|e| AppError::Internal(format!("manifest serialise: {e}")))?;
        std::fs::write(self.manifest_path(&p.id), json)?;
        Ok(())
    }

    /// List projects ordered by the requested sort — `recent` (default) or
    /// `created`. Unknown values fall back to `recent`.
    pub fn list(&self, sort: &str) -> Result<Vec<Project>, AppError> {
        let sort = if sort == "created" {
            "created"
        } else {
            "recent"
        };
        SqliteProjectRepo(self.conn).list(sort)
    }

    /// Get a single project by ID.
    pub fn get(&self, id: &str) -> Result<Project, AppError> {
        SqliteProjectRepo(self.conn)
            .get(id)?
            .ok_or_else(|| AppError::NotFound(format!("project {id}")))
    }

    /// Open a project: updates `last_opened_at` and returns the project.
    pub fn open(&self, id: &str) -> Result<Project, AppError> {
        let repo = SqliteProjectRepo(self.conn);
        repo.touch_opened(id)?;
        repo.get(id)?
            .ok_or_else(|| AppError::Internal("open lost row".into()))
    }

    /// Rename a project (DB only — directory identity stays as UUID).
    /// Also updates the manifest name field.
    pub fn rename(&self, input: RenameProject) -> Result<Project, AppError> {
        if input.name.trim().is_empty() {
            return Err(AppError::InvalidInput(
                "project name cannot be empty".into(),
            ));
        }
        let p = SqliteProjectRepo(self.conn).rename(input)?;
        // 目录名跟着名字走（Finder 里认得出）；失败不致命 —— 旧路径仍能被 resolve 找到。
        let _ = crate::services::project_paths::rename_to(self.projects_dir, &p.id, &p.name);
        // Best-effort manifest update — not fatal if dir was manually removed.
        let _ = self.update_manifest_name(&p);
        Ok(p)
    }

    fn update_manifest_name(&self, p: &Project) -> Result<(), AppError> {
        let path = self.manifest_path(&p.id);
        if !path.exists() {
            return Ok(());
        }
        let raw = std::fs::read_to_string(&path)?;
        let mut manifest: ProjectManifest = serde_json::from_str(&raw)
            .map_err(|e| AppError::Internal(format!("manifest parse: {e}")))?;
        manifest.name = p.name.clone();
        let json = serde_json::to_string_pretty(&manifest)
            .map_err(|e| AppError::Internal(format!("manifest serialise: {e}")))?;
        std::fs::write(path, json)?;
        Ok(())
    }

    /// 删除项目 = **整目录挪进工作区回收站** + 删 DB 行与页面索引缓存。
    ///
    /// 顺序是"先搬目录、再删行"：任何一步失败都把目录搬回去，绝不让数据只剩一份
    /// 看不见的副本。DB 行与索引在同一个事务里删；提交失败也会回滚目录。
    ///
    /// 项目引用（`project_dataset_links`）会随 DB 行级联删除，所以删除前把它们
    /// 快照进回收站条目 —— 否则恢复出来的项目会丢掉"引用了哪些数据集"。
    pub fn delete(&self, id: &str) -> Result<(), AppError> {
        let repo = SqliteProjectRepo(self.conn);
        let Some(project) = repo.get(id)? else {
            return Err(AppError::NotFound(format!("project {id}")));
        };
        let links = SqliteProjectDatasetLinkRepo(self.conn).list_for_project(id)?;
        let dir = self.project_dir(id);

        let entry = if dir.exists() {
            Some(crate::services::trash::put_project(
                &self.trash_root,
                &project,
                &links,
                &dir,
            )?)
        } else {
            None
        };

        let tx = self.conn.unchecked_transaction()?;
        let staged = (|| -> Result<(), AppError> {
            tx.execute("DELETE FROM projects WHERE id = ?1;", [id])?;
            // 页面索引跟着项目走（它没有外键，只是缓存；不清会指向已删除的目录）。
            crate::repo::page_index::SqlitePageIndexRepo(&tx).delete_by_project(id)?;
            Ok(())
        })();
        if let Err(e) = staged {
            drop(tx);
            if let Some(entry) = &entry {
                if let Err(undo) =
                    crate::services::trash::undo_project(&self.trash_root, entry, &dir)
                {
                    tracing::error!(
                        project_id = %id,
                        error = %undo,
                        "project delete rollback failed — payload stays in trash"
                    );
                }
            }
            return Err(e);
        }
        if let Err(e) = tx.commit() {
            if let Some(entry) = &entry {
                if let Err(undo) =
                    crate::services::trash::undo_project(&self.trash_root, entry, &dir)
                {
                    tracing::error!(
                        project_id = %id,
                        error = %undo,
                        "project delete commit rollback failed — payload stays in trash"
                    );
                }
            }
            return Err(e.into());
        }

        tracing::info!(project_id = %id, "project deleted (moved to trash)");
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;
    use crate::db::migrations::tests::in_memory;
    use tempfile::TempDir;

    fn setup() -> (rusqlite::Connection, TempDir) {
        let mut conn = in_memory();
        migrations::run(&mut conn).unwrap();
        let dir = TempDir::new().unwrap();
        (conn, dir)
    }

    #[test]
    fn create_writes_manifest() {
        let (conn, dir) = setup();
        let svc = ProjectService::new(&conn, dir.path(), dir.path().join("trash"));
        let p = svc
            .create(CreateProject {
                name: "My Project".into(),
                description: "".into(),
            })
            .unwrap();

        let project_dir =
            crate::services::project_paths::target_dir(dir.path(), &p.id, "My Project");
        assert_eq!(
            project_dir.file_name().unwrap().to_string_lossy(),
            "My-Project--".to_string() + &p.id[..8]
        );
        let manifest_path = project_dir.join("project.json");
        assert!(manifest_path.exists(), "project.json must exist");

        let raw = std::fs::read_to_string(&manifest_path).unwrap();
        let manifest: ProjectManifest = serde_json::from_str(&raw).unwrap();
        assert_eq!(manifest.id, p.id);
        assert_eq!(manifest.name, "My Project");
        assert_eq!(manifest.schema_version, 1);
    }

    #[test]
    fn create_rolls_back_db_on_fs_failure() {
        let (conn, _dir) = setup();
        // Use a path that can't be created (file used as dir).
        let bad_base = std::env::temp_dir().join("eidon_test_cannot_be_dir.tmp");
        std::fs::write(&bad_base, b"block").unwrap();
        let svc = ProjectService::new(&conn, &bad_base, bad_base.with_extension("trash"));

        let result = svc.create(CreateProject {
            name: "X".into(),
            description: "".into(),
        });
        assert!(result.is_err(), "must fail");

        // DB must have been rolled back.
        let list = SqliteProjectRepo(&conn).list("recent").unwrap();
        assert!(list.is_empty(), "rollback must remove the db row");

        let _ = std::fs::remove_file(&bad_base);
    }

    #[test]
    fn open_updates_last_opened_at() {
        let (conn, dir) = setup();
        let svc = ProjectService::new(&conn, dir.path(), dir.path().join("trash"));
        let p = svc
            .create(CreateProject {
                name: "P".into(),
                description: "".into(),
            })
            .unwrap();
        assert!(p.last_opened_at.is_none());
        let opened = svc.open(&p.id).unwrap();
        assert!(opened.last_opened_at.is_some());
    }

    #[test]
    fn rename_updates_manifest() {
        let (conn, dir) = setup();
        let svc = ProjectService::new(&conn, dir.path(), dir.path().join("trash"));
        let p = svc
            .create(CreateProject {
                name: "Old".into(),
                description: "".into(),
            })
            .unwrap();
        let renamed = svc
            .rename(RenameProject {
                id: p.id.clone(),
                name: "New".into(),
            })
            .unwrap();
        assert_eq!(renamed.name, "New");

        // 目录跟着改名：`Old--<id8>` → `New--<id8>`
        let renamed_dir = dir.path().join(format!("New--{}", &p.id[..8]));
        assert!(renamed_dir.is_dir(), "目录名要跟着项目名走");
        let raw = std::fs::read_to_string(renamed_dir.join("project.json")).unwrap();
        let manifest: ProjectManifest = serde_json::from_str(&raw).unwrap();
        assert_eq!(manifest.name, "New");
    }

    #[test]
    fn rename_empty_name_is_invalid() {
        let (conn, dir) = setup();
        let svc = ProjectService::new(&conn, dir.path(), dir.path().join("trash"));
        let p = svc
            .create(CreateProject {
                name: "P".into(),
                description: "".into(),
            })
            .unwrap();
        let err = svc
            .rename(RenameProject {
                id: p.id,
                name: "  ".into(),
            })
            .unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)));
    }

    #[test]
    fn delete_moves_dir_to_trash_and_clears_db_row() {
        let (conn, dir) = setup();
        let svc = ProjectService::new(&conn, dir.path(), dir.path().join("trash"));
        let p = svc
            .create(CreateProject {
                name: "D".into(),
                description: "".into(),
            })
            .unwrap();
        let project_dir = dir.path().join(format!("D--{}", &p.id[..8]));
        assert!(project_dir.exists());

        svc.delete(&p.id).unwrap();
        assert!(!project_dir.exists(), "项目目录要离开 projects/");
        assert!(
            SqliteProjectRepo(&conn).get(&p.id).unwrap().is_none(),
            "db row must be gone"
        );
        // 整目录在回收站里（payload 留着 project.json / pages / sessions）。
        let trash_projects = dir.path().join("trash").join("projects");
        let entries: Vec<_> = std::fs::read_dir(&trash_projects)
            .unwrap()
            .flatten()
            .collect();
        assert_eq!(entries.len(), 1, "回收站里要有一条项目条目");
        assert!(
            entries[0].path().join("payload").join("project.json").exists(),
            "payload 要保留整个项目目录"
        );
        assert!(entries[0].path().join("entry.json").exists());
    }

    #[test]
    fn delete_missing_returns_not_found() {
        let (conn, dir) = setup();
        let svc = ProjectService::new(&conn, dir.path(), dir.path().join("trash"));
        let err = svc.delete("ghost-id").unwrap_err();
        assert!(matches!(err, AppError::NotFound(_)));
    }

    #[test]
    fn list_recent_order() {
        let (conn, dir) = setup();
        let svc = ProjectService::new(&conn, dir.path(), dir.path().join("trash"));
        let a = svc
            .create(CreateProject {
                name: "A".into(),
                description: "".into(),
            })
            .unwrap();
        let b = svc
            .create(CreateProject {
                name: "B".into(),
                description: "".into(),
            })
            .unwrap();
        svc.open(&a.id).unwrap();
        let list = svc.list("recent").unwrap();
        assert_eq!(list[0].id, a.id);
        assert_eq!(list[1].id, b.id);
    }
}
