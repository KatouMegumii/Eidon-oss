//! 页面文件：**产物**落到磁盘上的那一份。
//!
//! 2026-11-17（P2）之前，页面是 `canvas_pages` + `canvas_nodes` 两张表里的行；
//! 现在一页 = 一个 `projects/<project>/pages/<名字>--<id8>.page.json` 文件，文件是**真相**，
//! 数据库里的 `page_index` 只是可重建的读缓存（见 `services::page_store`）。
//!
//! 为什么格式长这样：
//! - `settings` 与 `nodes` 分开：前者是"画布多大、网格怎么切"，后者是"摆了哪些组件"，
//!   人改文件时一眼能分清；
//! - `revision` 每次保存换一个，用来做**乐观并发**：外部编辑器改了文件，应用里的下一次
//!   保存会撞上它，而不是静默覆盖（`AppError::Conflict`）；
//! - `schema_version` 只增不改：读到更大的版本说明文件来自更新的 Eidon，拒绝读，
//!   别猜着读再写回去把新字段抹掉。

use serde::{Deserialize, Serialize};

use crate::domain::page::{CanvasPage, PageSettings};
use crate::domain::page_layout::PageNode;

/// 当前页面文件格式版本。
pub const SCHEMA_VERSION: u32 = 1;

/// 页面文件的后缀。列目录 / 判断"是不是页面文件"都用它。
pub const FILE_EXTENSION: &str = ".page.json";

/// 一页的完整文件内容。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PageFile {
    pub schema_version: u32,
    /// 每次保存换一个 UUID v4；前端保存时把它带回来做冲突检测。
    pub revision: String,
    pub id: String,
    pub project_id: String,
    pub name: String,
    /// 与老的 `canvas_pages.created_at` 同一格式（SQLite `datetime('now')`，UTC）。
    pub created_at: String,
    pub updated_at: String,
    pub settings: PageSettings,
    #[serde(default)]
    pub nodes: Vec<PageNode>,
}

impl PageFile {
    pub fn new(page: &CanvasPage, nodes: Vec<PageNode>) -> Self {
        Self::with_revision(page, nodes, uuid::Uuid::new_v4().to_string())
    }

    pub fn with_revision(page: &CanvasPage, nodes: Vec<PageNode>, revision: String) -> Self {
        PageFile {
            schema_version: SCHEMA_VERSION,
            revision,
            id: page.id.clone(),
            project_id: page.project_id.clone(),
            name: page.name.clone(),
            created_at: page.created_at.clone(),
            updated_at: page.updated_at.clone(),
            settings: page.settings(),
            nodes,
        }
    }

    /// 还原成接口层用的 `CanvasPage`（身份 + 铺平的设置）。
    pub fn to_page(&self) -> CanvasPage {
        CanvasPage::from_settings(
            self.id.clone(),
            self.project_id.clone(),
            self.name.clone(),
            self.created_at.clone(),
            self.updated_at.clone(),
            self.settings.clone(),
        )
    }

    pub fn summary(&self) -> PageSummary {
        PageSummary {
            id: self.id.clone(),
            project_id: self.project_id.clone(),
            name: self.name.clone(),
            created_at: self.created_at.clone(),
            updated_at: self.updated_at.clone(),
        }
    }
}

/// 页面列表用的轻量行：**不含设置与组件**。
///
/// 为什么单列一个结构：列表只需要身份与时间；读一页的完整文件（可能带几十个组件）
/// 只为画一行侧栏是浪费。前端 `pageApi.CanvasPage` 的形状与它一一对应。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PageSummary {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
}

impl PageSummary {
    pub fn from_page(page: &CanvasPage) -> Self {
        PageSummary {
            id: page.id.clone(),
            project_id: page.project_id.clone(),
            name: page.name.clone(),
            created_at: page.created_at.clone(),
            updated_at: page.updated_at.clone(),
        }
    }
}
