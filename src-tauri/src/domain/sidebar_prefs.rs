//! 侧栏的界面偏好（用户 2026-11-06）。
//!
//! 手动排序的项目顺序、哪些项目收起了子项、哪些项目置顶 —— 这三样都是"这次打开要接着上次"的
//! 状态，落在 SQLite 的 `app_settings` 里（`key = "sidebar"`，值就是这份 JSON）。
//!
//! 为什么不放进 `projects` 表：它们是**工作区视图**的状态，不是项目本身的属性；
//! 换台机器 / 换个人看同一批项目，排序与折叠不必跟着项目走。

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// 会话列表的排序方式（用户 2026-11-06；口径照 DSH）。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OrderBy {
    /// 最近更新：按最近一次使用时间降序。默认值（DSH："浏览器默认采用最近更新"）。
    #[default]
    Updated,
    /// 手动排序：按用户拖出来的顺序。
    Manual,
}

/// 侧栏偏好。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct SidebarPrefs {
    /// **会话**列表的排序方式（项目顺序不归它管：项目始终可拖）。
    #[serde(default)]
    pub order_by: OrderBy,
    /// 手动排序下的项目顺序。没列到的项目按后端顺序排在后面（新项目不会被旧顺序吃掉）。
    #[serde(default)]
    pub project_order: Vec<String>,
    /// 每个项目里会话的顺序（`project_id → [session_id]`）。
    ///
    /// 按项目各存一份（侧栏本来就是按项目分组）；没列到的会话按后端顺序补在后面。
    /// **归档的会话也留在这条序列里**（只是不显示）—— 取消归档时回到原位。
    #[serde(default)]
    pub session_order: BTreeMap<String, Vec<String>>,
    /// 收起了子项（会话）的项目 id。
    #[serde(default)]
    pub collapsed_projects: Vec<String>,
    /// 置顶的项目 id。
    #[serde(default)]
    pub pinned_projects: Vec<String>,
}

impl SidebarPrefs {
    /// 没有任何用户改动 = 从没改过（前端拿到它就用默认排序 / 全部展开）。
    pub fn is_empty(&self) -> bool {
        self.order_by == OrderBy::Updated
            && self.project_order.is_empty()
            && self.session_order.is_empty()
            && self.collapsed_projects.is_empty()
            && self.pinned_projects.is_empty()
    }
}
