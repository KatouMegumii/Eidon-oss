use crate::domain::page::{CanvasLayout, CanvasPage, GridStyle, PageBackground, RenamePage};
use crate::error::AppError;
use rusqlite::{params, Connection};
use uuid::Uuid;

pub trait PageRepository {
    /// 插入一行并读回（名字由服务层解析好：显式名字或「未命名页面 N」）。
    fn create(&self, project_id: &str, name: &str) -> Result<CanvasPage, AppError>;
    /// 项目下的页面，**按创建顺序**（页面在侧栏里不该因为"刚编辑过"而跳位置）。
    fn list_by_project(&self, project_id: &str) -> Result<Vec<CanvasPage>, AppError>;
    fn get(&self, id: &str) -> Result<Option<CanvasPage>, AppError>;
    /// 全部页面（P2 迁移用：把老库里的行导出成文件）。按创建顺序。
    fn list_all(&self) -> Result<Vec<CanvasPage>, AppError>;
    fn rename(&self, input: RenamePage) -> Result<CanvasPage, AppError>;
    /// 删除一个页面；找不到时返回 `Ok(false)`（调用方据此报 NotFound）。
    fn delete(&self, id: &str) -> Result<bool, AppError>;
}

pub struct SqlitePageRepo<'a>(pub &'a Connection);

/// 一行页面的列清单。**索引位置就是 `row_to_page` 的取值位置**：两处必须一起改。
/// `repo::page_layout` 读单页时也用这一份，免得两边的列清单各写一遍慢慢跑偏。
pub(crate) const COLS: &str = "id, project_id, name, created_at, updated_at, background, \
     width, height, layout, grid_visible, grid_style, grid_size, \
     snap, guides, rulers, columns, page_margin, gutter, row_height, user_guides_json, \
     margin_top, margin_right, margin_bottom, margin_left";

/// 读回一行。`background` / `layout` / `grid_style` 这类"以后可能演进"的列**不让整行读失败**：
/// 认不出来就回默认值并记一条 warn（一条坏数据不该把整个项目列表打瘸）。
pub(crate) fn row_to_page(r: &rusqlite::Row<'_>) -> rusqlite::Result<CanvasPage> {
    let background: String = r.get(5)?;
    let layout: String = r.get(8)?;
    let grid_style: String = r.get(10)?;
    // 用户参考线：一列 JSON 数组（迁移 038）。坏数据在 `parse_guides` 里跳过、不抛 ——
    // 与上面那几个"认不出就回默认值"的列同一条口径。
    let user_guides_json: String = r.get(19)?;
    Ok(CanvasPage {
        id: r.get(0)?,
        project_id: r.get(1)?,
        name: r.get(2)?,
        created_at: r.get(3)?,
        updated_at: r.get(4)?,
        background: PageBackground::parse(&background).unwrap_or_else(|| {
            tracing::warn!(raw = %background, "unknown page background — falling back to white");
            PageBackground::White
        }),
        width: r.get(6)?,
        height: r.get(7)?,
        layout: CanvasLayout::parse(&layout).unwrap_or_else(|| {
            tracing::warn!(raw = %layout, "unknown page layout — falling back to free");
            CanvasLayout::Free
        }),
        grid_visible: r.get(9)?,
        grid_style: GridStyle::parse(&grid_style).unwrap_or_else(|| {
            tracing::warn!(raw = %grid_style, "unknown grid style — falling back to dots");
            GridStyle::Dots
        }),
        grid_size: r.get(11)?,
        snap: r.get(12)?,
        guides: r.get(13)?,
        rulers: r.get(14)?,
        columns: r.get(15)?,
        margin: r.get(16)?,
        gutter: r.get(17)?,
        row_height: r.get(18)?,
        user_guides: crate::domain::page::parse_guides(&user_guides_json),
        // 四边页边距（迁移 040）：**追加在 COLS 末尾**，所以上面那些下标一个都没动。
        margin_top: r.get(20)?,
        margin_right: r.get(21)?,
        margin_bottom: r.get(22)?,
        margin_left: r.get(23)?,
    })
}

impl PageRepository for SqlitePageRepo<'_> {
    fn create(&self, project_id: &str, name: &str) -> Result<CanvasPage, AppError> {
        let id = Uuid::new_v4().to_string();
        self.0.execute(
            "INSERT INTO canvas_pages (id, project_id, name) VALUES (?1, ?2, ?3);",
            params![id, project_id, name],
        )?;
        self.get(&id)?
            .ok_or_else(|| AppError::Internal("insert lost row".into()))
    }

    fn list_by_project(&self, project_id: &str) -> Result<Vec<CanvasPage>, AppError> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT {COLS} FROM canvas_pages
             WHERE project_id = ?1
             ORDER BY created_at ASC, rowid ASC;"
        ))?;
        let rows = stmt.query_map([project_id], row_to_page)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
    }

    fn list_all(&self) -> Result<Vec<CanvasPage>, AppError> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT {COLS} FROM canvas_pages ORDER BY created_at ASC, rowid ASC;"
        ))?;
        let rows = stmt.query_map([], row_to_page)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
    }

    fn get(&self, id: &str) -> Result<Option<CanvasPage>, AppError> {
        let mut stmt = self
            .0
            .prepare(&format!("SELECT {COLS} FROM canvas_pages WHERE id = ?1;"))?;
        let mut rows = stmt.query_map([id], row_to_page)?;
        match rows.next() {
            Some(r) => Ok(Some(r?)),
            None => Ok(None),
        }
    }

    fn rename(&self, input: RenamePage) -> Result<CanvasPage, AppError> {
        let n = self.0.execute(
            "UPDATE canvas_pages SET name = ?1, updated_at = datetime('now') WHERE id = ?2;",
            params![input.name, input.id],
        )?;
        if n == 0 {
            return Err(AppError::NotFound(format!("page {}", input.id)));
        }
        self.get(&input.id)?
            .ok_or_else(|| AppError::Internal("rename lost row".into()))
    }

    fn delete(&self, id: &str) -> Result<bool, AppError> {
        let n = self
            .0
            .execute("DELETE FROM canvas_pages WHERE id = ?1;", [id])?;
        Ok(n > 0)
    }
}
