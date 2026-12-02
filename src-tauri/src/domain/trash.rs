//! 回收站（2026-11-17，工作区 P5）。
//!
//! 删项目 / 页面 / 对话都**不直接删**：整份挪进 `<workspace>/.eidon/trash/`，
//! 每条一个目录，里面放 `entry.json` + 原来的文件。用户在
//! 「设置 → 工作区 → 回收站」里能看到并恢复；清空是**手动**的，不做保留期。
//!
//! ```text
//! <workspace>/.eidon/trash/
//! ├── projects/<entry_id>/entry.json + payload/          # 整个项目目录
//! ├── pages/<entry_id>/entry.json + payload.page.json
//! └── sessions/<entry_id>/entry.json + payload.session.jsonl
//! ```
//!
//! 为什么要 `entry.json`（而不是只按文件名推断）：
//! - 项目删除会级联删掉 DB 行与数据集引用，恢复时需要一份**快照**
//!   （名字 / 描述 / 创建时间 / 引用列表）；`project.json` 里没有描述。
//! - 页面与对话虽然文件本身自带 id，但"原项目名 / 删除时间"这些展示信息
//!   只能在这里补。
//!
//! `schema_version` 只增不改：读到更大的版本说明是更新版本的 Eidon 写的，
//! 拒绝恢复而不是猜着恢复。

use serde::{Deserialize, Serialize};

use crate::domain::dataset::ProjectDatasetLink;
use crate::domain::project::Project;

/// 回收站条目的格式版本。
pub const ENTRY_SCHEMA_VERSION: u32 = 1;

/// 回收站条目文件。
pub const ENTRY_FILE: &str = "entry.json";

/// 一个条目的三种来源。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrashKind {
    Project,
    Page,
    Session,
}

impl TrashKind {
    /// 回收站下的子目录名。
    pub fn dir_name(self) -> &'static str {
        match self {
            TrashKind::Project => "projects",
            TrashKind::Page => "pages",
            TrashKind::Session => "sessions",
        }
    }

    /// 给界面看的名字。
    pub fn label(self) -> &'static str {
        match self {
            TrashKind::Project => "项目",
            TrashKind::Page => "页面",
            TrashKind::Session => "对话",
        }
    }
}

/// 页面条目的补充信息（页面文件本身是 payload）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrashPage {
    pub page_id: String,
    /// 删除时它在 `pages/` 里的文件名；恢复沿用它（没有就按名字重算）。
    pub file_name: String,
}

/// 对话条目的补充信息（JSONL 本身是 payload）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrashSession {
    pub session_id: String,
    pub file_name: String,
}

/// 一条回收站记录。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrashEntry {
    pub schema_version: u32,
    /// 条目 id（uuid v4）；前端恢复 / 彻底删除都用它，不暴露路径。
    pub id: String,
    pub kind: TrashKind,
    /// 展示名：项目名 / 页面名 / 对话标题。
    pub name: String,
    /// unix 秒。
    pub deleted_at: i64,
    /// 删除前的绝对路径（"在哪儿删的"，只用于展示）。
    pub origin: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_name: Option<String>,
    /// 项目条目才有：DB 行的快照（回收站外已经没有任何一份）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<Project>,
    /// 项目条目才有：删除时的数据集引用（含别名 / 描述 / 加入时间）。
    #[serde(default)]
    pub links: Vec<ProjectDatasetLink>,
    /// 页面条目才有。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<TrashPage>,
    /// 对话条目才有。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<TrashSession>,
}

/// 列表用的轻量 DTO（不把整个项目快照与引用发给前端）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrashEntryInfo {
    pub id: String,
    pub kind: TrashKind,
    pub name: String,
    pub deleted_at: i64,
    pub origin: String,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub project_name: Option<String>,
}

impl From<&TrashEntry> for TrashEntryInfo {
    fn from(entry: &TrashEntry) -> Self {
        TrashEntryInfo {
            id: entry.id.clone(),
            kind: entry.kind,
            name: entry.name.clone(),
            deleted_at: entry.deleted_at,
            origin: entry.origin.clone(),
            project_id: entry.project_id.clone(),
            project_name: entry.project_name.clone(),
        }
    }
}

/// 恢复结果。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrashRestoreResult {
    pub kind: TrashKind,
    pub name: String,
    #[serde(default)]
    pub project_id: Option<String>,
    /// 项目恢复时，快照里那些**数据集已经不在工作区**的引用：没恢复，如实报出来。
    #[serde(default)]
    pub dropped_dataset_ids: Vec<String>,
}
