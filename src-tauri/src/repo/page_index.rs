//! `page_index`：页面文件的**可重建读缓存**（迁移 053）。
//!
//! 文件是真相；这张表只回答"有哪些页、每页在哪个文件、多大、什么时候改的"。
//! 任何一条对不上（文件被删 / 外部改过 / 索引整个丢了）都可以按目录重建，
//! 所以这里所有写操作都允许失败后重建，不需要事务保证"索引与文件绝对一致"。

use rusqlite::{params, Connection, OptionalExtension};

use crate::error::AppError;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PageIndexRow {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub file_name: String,
    pub created_at: String,
    pub updated_at: String,
    pub revision: String,
    pub size: i64,
    pub mtime_ms: i64,
}

pub struct SqlitePageIndexRepo<'a>(pub &'a Connection);

impl SqlitePageIndexRepo<'_> {
    pub fn upsert(&self, row: &PageIndexRow) -> Result<(), AppError> {
        self.0.execute(
            "INSERT INTO page_index
                 (id, project_id, name, file_name, created_at, updated_at, revision, size, mtime_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(id) DO UPDATE SET
                 project_id = excluded.project_id,
                 name = excluded.name,
                 file_name = excluded.file_name,
                 created_at = excluded.created_at,
                 updated_at = excluded.updated_at,
                 revision = excluded.revision,
                 size = excluded.size,
                 mtime_ms = excluded.mtime_ms;",
            params![
                row.id,
                row.project_id,
                row.name,
                row.file_name,
                row.created_at,
                row.updated_at,
                row.revision,
                row.size,
                row.mtime_ms
            ],
        )?;
        Ok(())
    }

    pub fn delete(&self, id: &str) -> Result<(), AppError> {
        self.0
            .execute("DELETE FROM page_index WHERE id = ?1;", [id])?;
        Ok(())
    }

    /// 项目被删时清掉它的索引行（索引没有外键：它只是缓存，但留着会指向不存在的目录）。
    pub fn delete_by_project(&self, project_id: &str) -> Result<(), AppError> {
        self.0.execute(
            "DELETE FROM page_index WHERE project_id = ?1;",
            [project_id],
        )?;
        Ok(())
    }

    pub fn get(&self, id: &str) -> Result<Option<PageIndexRow>, AppError> {
        Ok(self
            .0
            .query_row(
                "SELECT id, project_id, name, file_name, created_at, updated_at, revision, size, mtime_ms
                 FROM page_index WHERE id = ?1;",
                [id],
                row_to_index,
            )
            .optional()?)
    }

    /// 项目下的页面，按**创建顺序**（同一秒时按写入顺序兜底 —— 与老的
    /// `ORDER BY created_at, rowid` 同一个口径）。
    pub fn list_by_project(&self, project_id: &str) -> Result<Vec<PageIndexRow>, AppError> {
        let mut stmt = self.0.prepare(
            "SELECT id, project_id, name, file_name, created_at, updated_at, revision, size, mtime_ms
             FROM page_index WHERE project_id = ?1
             ORDER BY created_at ASC, rowid ASC;",
        )?;
        let rows = stmt.query_map([project_id], row_to_index)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
    }

    pub fn list_all(&self) -> Result<Vec<PageIndexRow>, AppError> {
        let mut stmt = self.0.prepare(
            "SELECT id, project_id, name, file_name, created_at, updated_at, revision, size, mtime_ms
             FROM page_index ORDER BY project_id, created_at, rowid;",
        )?;
        let rows = stmt.query_map([], row_to_index)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
    }

    pub fn clear(&self) -> Result<(), AppError> {
        self.0.execute("DELETE FROM page_index;", [])?;
        Ok(())
    }
}

fn row_to_index(row: &rusqlite::Row<'_>) -> rusqlite::Result<PageIndexRow> {
    Ok(PageIndexRow {
        id: row.get(0)?,
        project_id: row.get(1)?,
        name: row.get(2)?,
        file_name: row.get(3)?,
        created_at: row.get(4)?,
        updated_at: row.get(5)?,
        revision: row.get(6)?,
        size: row.get(7)?,
        mtime_ms: row.get(8)?,
    })
}
