use crate::domain::project::{CreateProject, Project, RenameProject};
use crate::error::AppError;
use rusqlite::{params, Connection};
use uuid::Uuid;

pub trait ProjectRepository {
    fn create(&self, input: CreateProject) -> Result<Project, AppError>;
    /// List projects ordered by the requested sort — `recent` (default)
    /// sorts by most-recently-opened, `created` by creation time (newest first).
    fn list(&self, sort: &str) -> Result<Vec<Project>, AppError>;
    fn get(&self, id: &str) -> Result<Option<Project>, AppError>;
    fn rename(&self, input: RenameProject) -> Result<Project, AppError>;
    fn touch_opened(&self, id: &str) -> Result<(), AppError>;
    fn delete(&self, id: &str) -> Result<(), AppError>;
    /// 回收站恢复：按快照把行原样插回去（id / 描述 / 时间戳都保留）。
    fn restore(&self, project: &Project) -> Result<(), AppError>;
}

pub struct SqliteProjectRepo<'a>(pub &'a Connection);

fn row_to_project(r: &rusqlite::Row<'_>) -> rusqlite::Result<Project> {
    Ok(Project {
        id: r.get(0)?,
        name: r.get(1)?,
        description: r.get(2)?,
        created_at: r.get(3)?,
        updated_at: r.get(4)?,
        last_opened_at: r.get(5)?,
    })
}

impl ProjectRepository for SqliteProjectRepo<'_> {
    fn create(&self, input: CreateProject) -> Result<Project, AppError> {
        let id = Uuid::new_v4().to_string();
        self.0.execute(
            "INSERT INTO projects (id, name, description) VALUES (?1, ?2, ?3);",
            params![id, input.name, input.description],
        )?;
        self.get(&id)?
            .ok_or_else(|| AppError::Internal("insert lost row".into()))
    }

    fn list(&self, sort: &str) -> Result<Vec<Project>, AppError> {
        // Ordering is validated at the command/service layer; only the two
        // known columns are ever interpolated here.
        let order = match sort {
            "created" => "created_at DESC",
            _ => "COALESCE(last_opened_at, created_at) DESC",
        };
        let mut stmt = self.0.prepare(&format!(
            "SELECT id, name, description, created_at, updated_at, last_opened_at
                 FROM projects ORDER BY {order};"
        ))?;
        let rows = stmt.query_map([], row_to_project)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
    }

    fn get(&self, id: &str) -> Result<Option<Project>, AppError> {
        let mut stmt = self.0.prepare(
            "SELECT id, name, description, created_at, updated_at, last_opened_at
             FROM projects WHERE id = ?1;",
        )?;
        let mut rows = stmt.query_map([id], row_to_project)?;
        match rows.next() {
            Some(r) => Ok(Some(r?)),
            None => Ok(None),
        }
    }

    fn rename(&self, input: RenameProject) -> Result<Project, AppError> {
        let n = self.0.execute(
            "UPDATE projects SET name = ?1, updated_at = datetime('now') WHERE id = ?2;",
            params![input.name, input.id],
        )?;
        if n == 0 {
            return Err(AppError::NotFound(format!("project {}", input.id)));
        }
        self.get(&input.id)?
            .ok_or_else(|| AppError::Internal("rename lost row".into()))
    }

    fn touch_opened(&self, id: &str) -> Result<(), AppError> {
        let n = self.0.execute(
            "UPDATE projects SET last_opened_at = datetime('now') WHERE id = ?1;",
            [id],
        )?;
        if n == 0 {
            return Err(AppError::NotFound(format!("project {id}")));
        }
        Ok(())
    }

    fn delete(&self, id: &str) -> Result<(), AppError> {
        self.0
            .execute("DELETE FROM projects WHERE id = ?1;", [id])?;
        Ok(())
    }

    fn restore(&self, project: &Project) -> Result<(), AppError> {
        self.0.execute(
            "INSERT INTO projects (id, name, description, created_at, updated_at, last_opened_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6);",
            params![
                project.id,
                project.name,
                project.description,
                project.created_at,
                project.updated_at,
                project.last_opened_at
            ],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::{self, tests::in_memory};

    fn setup() -> rusqlite::Connection {
        let mut conn = in_memory();
        migrations::run(&mut conn).unwrap();
        conn
    }

    #[test]
    fn create_and_get() {
        let conn = setup();
        let repo = SqliteProjectRepo(&conn);
        let p = repo
            .create(CreateProject {
                name: "Test".into(),
                description: "d".into(),
            })
            .unwrap();
        assert_eq!(p.name, "Test");
        assert!(p.last_opened_at.is_none());
        let fetched = repo.get(&p.id).unwrap().unwrap();
        assert_eq!(fetched.id, p.id);
    }

    #[test]
    fn list_recent_orders_by_opened() {
        let conn = setup();
        let repo = SqliteProjectRepo(&conn);
        let a = repo
            .create(CreateProject {
                name: "A".into(),
                description: "".into(),
            })
            .unwrap();
        let _b = repo
            .create(CreateProject {
                name: "B".into(),
                description: "".into(),
            })
            .unwrap();
        repo.touch_opened(&a.id).unwrap();
        let list = repo.list("recent").unwrap();
        assert_eq!(list[0].id, a.id, "A was opened last, must be first");
    }

    #[test]
    fn list_created_orders_by_creation() {
        let conn = setup();
        let repo = SqliteProjectRepo(&conn);
        let a = repo
            .create(CreateProject {
                name: "A".into(),
                description: "".into(),
            })
            .unwrap();
        // created_at has second precision — wait so B lands in a later second.
        std::thread::sleep(std::time::Duration::from_secs(1));
        let b = repo
            .create(CreateProject {
                name: "B".into(),
                description: "".into(),
            })
            .unwrap();
        // Touch the OLDER project so `recent` would put it first, proving the
        // `created` sort ignores last_opened_at.
        repo.touch_opened(&a.id).unwrap();
        let list = repo.list("created").unwrap();
        assert_eq!(list[0].id, b.id, "B was created last, must be first");
    }

    #[test]
    fn rename_project() {
        let conn = setup();
        let repo = SqliteProjectRepo(&conn);
        let p = repo
            .create(CreateProject {
                name: "Old".into(),
                description: "".into(),
            })
            .unwrap();
        let renamed = repo
            .rename(RenameProject {
                id: p.id.clone(),
                name: "New".into(),
            })
            .unwrap();
        assert_eq!(renamed.name, "New");
    }

    #[test]
    fn rename_missing_returns_not_found() {
        let conn = setup();
        let repo = SqliteProjectRepo(&conn);
        let err = repo
            .rename(RenameProject {
                id: "ghost".into(),
                name: "X".into(),
            })
            .unwrap_err();
        assert!(matches!(err, AppError::NotFound(_)));
    }

    #[test]
    fn touch_opened_missing_returns_not_found() {
        let conn = setup();
        let repo = SqliteProjectRepo(&conn);
        let err = repo.touch_opened("ghost").unwrap_err();
        assert!(matches!(err, AppError::NotFound(_)));
    }

    #[test]
    fn delete_project() {
        let conn = setup();
        let repo = SqliteProjectRepo(&conn);
        let p = repo
            .create(CreateProject {
                name: "X".into(),
                description: "".into(),
            })
            .unwrap();
        repo.delete(&p.id).unwrap();
        assert!(repo.get(&p.id).unwrap().is_none());
    }
}
