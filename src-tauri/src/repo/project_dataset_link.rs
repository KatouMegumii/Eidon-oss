use crate::domain::dataset::AddProjectDatasetLink;
use crate::domain::dataset::ProjectDatasetLink;
use crate::error::AppError;
use rusqlite::{params, Connection};
use uuid::Uuid;

pub trait ProjectDatasetLinkRepository {
    fn add(&self, input: AddProjectDatasetLink) -> Result<ProjectDatasetLink, AppError>;
    fn list_for_project(&self, project_id: &str) -> Result<Vec<ProjectDatasetLink>, AppError>;
    fn list_for_dataset(&self, dataset_id: &str) -> Result<Vec<ProjectDatasetLink>, AppError>;
    fn get(&self, id: &str) -> Result<Option<ProjectDatasetLink>, AppError>;
    /// Remove a single project's reference to a dataset. Returns Ok(true)
    /// when a link was removed, Ok(false) when none existed.
    fn remove(&self, project_id: &str, dataset_id: &str) -> Result<bool, AppError>;
    fn count_for_dataset(&self, dataset_id: &str) -> Result<u64, AppError>;
    /// 回收站恢复：按快照把引用插回去（id / 别名 / 描述 / 加入时间都保留）。
    /// 已经存在（同 project + dataset）就跳过 —— 恢复不该因为一条旧引用失败。
    fn restore(&self, link: &ProjectDatasetLink) -> Result<(), AppError>;
}

fn row_to_link(r: &rusqlite::Row<'_>) -> rusqlite::Result<ProjectDatasetLink> {
    Ok(ProjectDatasetLink {
        id: r.get(0)?,
        project_id: r.get(1)?,
        dataset_id: r.get(2)?,
        alias: r.get(3)?,
        description: r.get(4)?,
        added_at: r.get(5)?,
    })
}

const SELECT_COLS: &str = "id, project_id, dataset_id, alias, description, added_at";

pub struct SqliteProjectDatasetLinkRepo<'a>(pub &'a Connection);

impl ProjectDatasetLinkRepository for SqliteProjectDatasetLinkRepo<'_> {
    fn add(&self, input: AddProjectDatasetLink) -> Result<ProjectDatasetLink, AppError> {
        let id = Uuid::new_v4().to_string();
        // The UNIQUE(project_id, dataset_id) constraint rejects duplicates;
        // surface it as InvalidInput instead of a raw Database error.
        let res = self.0.execute(
            "INSERT INTO project_dataset_links (id, project_id, dataset_id, alias, description)
             VALUES (?1, ?2, ?3, ?4, ?5);",
            params![
                id,
                input.project_id,
                input.dataset_id,
                input.alias,
                input.description
            ],
        );
        if let Err(e) = res {
            if e.to_string().contains("UNIQUE constraint failed") {
                return Err(AppError::InvalidInput(
                    "dataset already referenced by this project".into(),
                ));
            }
            return Err(e.into());
        }
        self.get(&id)?
            .ok_or_else(|| AppError::Internal("insert lost link row".into()))
    }

    fn list_for_project(&self, project_id: &str) -> Result<Vec<ProjectDatasetLink>, AppError> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT {SELECT_COLS} FROM project_dataset_links
             WHERE project_id = ?1 ORDER BY added_at DESC;"
        ))?;
        let rows = stmt.query_map([project_id], row_to_link)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
    }

    fn list_for_dataset(&self, dataset_id: &str) -> Result<Vec<ProjectDatasetLink>, AppError> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT {SELECT_COLS} FROM project_dataset_links
             WHERE dataset_id = ?1 ORDER BY added_at DESC;"
        ))?;
        let rows = stmt.query_map([dataset_id], row_to_link)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
    }

    fn get(&self, id: &str) -> Result<Option<ProjectDatasetLink>, AppError> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT {SELECT_COLS} FROM project_dataset_links WHERE id = ?1;"
        ))?;
        let mut rows = stmt.query_map([id], row_to_link)?;
        match rows.next() {
            Some(r) => Ok(Some(r?)),
            None => Ok(None),
        }
    }

    fn remove(&self, project_id: &str, dataset_id: &str) -> Result<bool, AppError> {
        let n = self.0.execute(
            "DELETE FROM project_dataset_links
             WHERE project_id = ?1 AND dataset_id = ?2;",
            params![project_id, dataset_id],
        )?;
        Ok(n > 0)
    }

    fn count_for_dataset(&self, dataset_id: &str) -> Result<u64, AppError> {
        let n: u64 = self.0.query_row(
            "SELECT COUNT(*) FROM project_dataset_links WHERE dataset_id = ?1;",
            [dataset_id],
            |r| r.get(0),
        )?;
        Ok(n)
    }

    fn restore(&self, link: &ProjectDatasetLink) -> Result<(), AppError> {
        self.0.execute(
            "INSERT OR IGNORE INTO project_dataset_links
                 (id, project_id, dataset_id, alias, description, added_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6);",
            params![
                link.id,
                link.project_id,
                link.dataset_id,
                link.alias,
                link.description,
                link.added_at
            ],
        )?;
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
        (conn, pid, ds_id)
    }

    #[test]
    fn add_and_get_link() {
        let (conn, pid, ds_id) = setup();
        let repo = SqliteProjectDatasetLinkRepo(&conn);
        let link = repo
            .add(AddProjectDatasetLink {
                project_id: pid.clone(),
                dataset_id: ds_id.clone(),
                alias: Some("别名".into()),
                description: None,
            })
            .unwrap();
        assert_eq!(link.project_id, pid);
        assert_eq!(link.dataset_id, ds_id);
        assert_eq!(link.alias.as_deref(), Some("别名"));
        let fetched = repo.get(&link.id).unwrap().unwrap();
        assert_eq!(fetched.id, link.id);
    }

    #[test]
    fn duplicate_add_rejected_by_unique_constraint() {
        let (conn, pid, ds_id) = setup();
        let repo = SqliteProjectDatasetLinkRepo(&conn);
        repo.add(AddProjectDatasetLink {
            project_id: pid.clone(),
            dataset_id: ds_id.clone(),
            alias: None,
            description: None,
        })
        .unwrap();
        let err = repo
            .add(AddProjectDatasetLink {
                project_id: pid.clone(),
                dataset_id: ds_id.clone(),
                alias: None,
                description: None,
            })
            .unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)));
    }

    #[test]
    fn remove_only_removes_the_requested_link() {
        let (conn, pid, ds_id) = setup();
        // Second project sharing the same dataset.
        let pid2 = SqliteProjectRepo(&conn)
            .create(CreateProject {
                name: "Q".into(),
                description: "".into(),
            })
            .unwrap()
            .id;
        let repo = SqliteProjectDatasetLinkRepo(&conn);
        repo.add(AddProjectDatasetLink {
            project_id: pid.clone(),
            dataset_id: ds_id.clone(),
            alias: None,
            description: None,
        })
        .unwrap();
        repo.add(AddProjectDatasetLink {
            project_id: pid2.clone(),
            dataset_id: ds_id.clone(),
            alias: None,
            description: None,
        })
        .unwrap();

        assert!(repo.remove(&pid, &ds_id).unwrap());
        assert_eq!(repo.count_for_dataset(&ds_id).unwrap(), 1);
        // The other project's link survives and still lists the dataset.
        assert_eq!(repo.list_for_project(&pid2).unwrap().len(), 1);
        // Removing again → nothing removed.
        assert!(!repo.remove(&pid, &ds_id).unwrap());
    }

    #[test]
    fn list_for_dataset_returns_all_projects() {
        let (conn, pid, ds_id) = setup();
        let pid2 = SqliteProjectRepo(&conn)
            .create(CreateProject {
                name: "Q".into(),
                description: "".into(),
            })
            .unwrap()
            .id;
        let repo = SqliteProjectDatasetLinkRepo(&conn);
        repo.add(AddProjectDatasetLink {
            project_id: pid,
            dataset_id: ds_id.clone(),
            alias: None,
            description: None,
        })
        .unwrap();
        repo.add(AddProjectDatasetLink {
            project_id: pid2,
            dataset_id: ds_id.clone(),
            alias: None,
            description: None,
        })
        .unwrap();
        assert_eq!(repo.list_for_dataset(&ds_id).unwrap().len(), 2);
    }
}
