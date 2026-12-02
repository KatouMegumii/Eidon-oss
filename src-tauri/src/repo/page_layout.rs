use crate::domain::page::{CanvasPage, PageSettings};
use crate::domain::page_layout::PageNode;
use crate::error::AppError;
use rusqlite::{params, Connection};

/// 页面的**版面**存取：画布设置（尺寸/背景/网格/参考线/栅格）+ 画布上的组件。
///
/// 保存是**整页替换**：一个事务里把这一页的节点删干净再写回来。理由——版面是一份
/// 整体（拖动一个组件、松手让位、撤销一步都是"整份状态变了"），逐节点增量写会
/// 出现"存了一半"的中间态，而且前端还得自己算增删改。几十个组件在这一层毫无压力。
pub struct SqlitePageLayoutRepo<'a>(pub &'a Connection);

impl SqlitePageLayoutRepo<'_> {
    pub fn get_page(&self, page_id: &str) -> Result<Option<CanvasPage>, AppError> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT {} FROM canvas_pages WHERE id = ?1;",
            crate::repo::page::COLS
        ))?;
        let mut rows = stmt.query_map([page_id], crate::repo::page::row_to_page)?;
        match rows.next() {
            Some(r) => Ok(Some(r?)),
            None => Ok(None),
        }
    }

    /// 一页的组件，**按图层顺序**（`ord` 越大越上；同一 ord 时按写入顺序兜底）。
    /// 读回来的顺序就是前端数组的顺序，保存时又按数组下标写 `ord` —— 一来一回不丢层。
    pub fn list_nodes(&self, page_id: &str) -> Result<Vec<PageNode>, AppError> {
        let mut stmt = self.0.prepare(
            "SELECT id, kind, props_json, x, y, w, h, hidden, locked, name, group_id, fill
             FROM canvas_nodes WHERE page_id = ?1 ORDER BY ord ASC, rowid ASC;",
        )?;
        let rows = stmt.query_map([page_id], |r| {
            let kind: String = r.get(1)?;
            let props_json: String = r.get(2)?;
            Ok((
                r.get::<_, String>(0)?,
                kind,
                props_json,
                r.get::<_, Option<f64>>(3)?,
                r.get::<_, Option<f64>>(4)?,
                r.get::<_, Option<f64>>(5)?,
                r.get::<_, Option<f64>>(6)?,
                r.get::<_, bool>(7)?,
                r.get::<_, bool>(8)?,
                r.get::<_, Option<String>>(9)?,
                r.get::<_, Option<String>>(10)?,
                r.get::<_, Option<String>>(11)?,
            ))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (id, kind, props_json, x, y, w, h, hidden, locked, name, group_id, fill) = row?;
            let Some(kind) = crate::domain::page_layout::NodeKind::parse(&kind) else {
                tracing::warn!(node_id = %id, kind = %kind, "unknown node kind — skipped");
                continue;
            };
            // 坐标是库里的**唯一权威**，缺了就没有位置可言：这种行只能跳过（正常路径上
            // 写进去的一定有值，NULL 只可能来自库被人手工改过）。
            let (Some(x), Some(y), Some(w), Some(h)) = (x, y, w, h) else {
                tracing::warn!(node_id = %id, "node has no pixel rect — skipped");
                continue;
            };
            let props: serde_json::Value = serde_json::from_str(&props_json).unwrap_or_else(|_| {
                tracing::warn!(node_id = %id, "unreadable node props — skipped");
                serde_json::Value::Null
            });
            if props.is_null() {
                continue;
            }
            // 存进去时已经规范化过；这里再走一遍同一函数，保证"读回来的东西一定合法"。
            if crate::domain::page_layout::normalize_props(kind, &props).is_err() {
                tracing::warn!(node_id = %id, "node props failed validation — skipped");
                continue;
            }
            out.push(PageNode {
                id,
                kind,
                props,
                name,
                fill,
                x,
                y,
                w,
                h,
                hidden,
                locked,
                group_id,
            });
        }
        Ok(out)
    }

    /// 整页替换（调用方已经校验过每个节点）。`ord` = 数组下标（越大越上）。
    pub fn replace_layout(
        &self,
        page_id: &str,
        settings: &PageSettings,
        nodes: &[PageNode],
    ) -> Result<(), AppError> {
        // 参考线是页面设置的一部分 → 跟设置同一行写回（一列 JSON 数组，见迁移 038）。
        let user_guides_json = serde_json::to_string(&settings.user_guides)
            .map_err(|e| AppError::Internal(format!("guides serialise: {e}")))?;
        self.0.execute(
            "UPDATE canvas_pages
             SET background = ?1, width = ?2, height = ?3, layout = ?4, grid_visible = ?5,
                 grid_style = ?6, grid_size = ?7, snap = ?8, guides = ?9, rulers = ?10,
                 columns = ?11, page_margin = ?12, gutter = ?13, row_height = ?14,
                 user_guides_json = ?15,
                 margin_top = ?16, margin_right = ?17, margin_bottom = ?18, margin_left = ?19,
                 updated_at = datetime('now')
             WHERE id = ?20;",
            params![
                settings.background.as_str(),
                settings.width,
                settings.height,
                settings.layout.as_str(),
                settings.grid_visible,
                settings.grid_style.as_str(),
                settings.grid_size,
                settings.snap,
                settings.guides,
                settings.rulers,
                settings.columns,
                settings.margin,
                settings.gutter,
                settings.row_height,
                user_guides_json,
                settings.margin_top,
                settings.margin_right,
                settings.margin_bottom,
                settings.margin_left,
                page_id
            ],
        )?;

        self.0
            .execute("DELETE FROM canvas_nodes WHERE page_id = ?1;", [page_id])?;

        let mut stmt = self.0.prepare(
            "INSERT INTO canvas_nodes
                 (id, page_id, kind, props_json, x, y, w, h, hidden, locked, ord, name, group_id, fill)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14);",
        )?;
        for (ord, n) in nodes.iter().enumerate() {
            let v = crate::domain::page_layout::normalize_node(n, settings)?;
            stmt.execute(params![
                v.id,
                page_id,
                v.kind,
                v.props_json,
                v.x,
                v.y,
                v.w,
                v.h,
                v.hidden,
                v.locked,
                ord as i64,
                v.name,
                v.group_id,
                v.fill
            ])?;
        }
        Ok(())
    }
}
