//! 工作区（Workspace）与它的落盘清单。
//!
//! 一次 2026-11-17 的重构：在此之前，项目 / 页面 / 数据集 / 会话全挤在
//! `<app_data>/Eidon/eidon.db` 一个文件里，"工作区"只是文档里的一个说法。
//! 现在工作区是**用户可见、可整个拷走**的文件夹，这一份文件定义它的身份与清单。
//!
//! 清单只放**身份**（id / name / schema_version）：路径推导在 `services::workspace`，
//! 页面与数据集的内容在 P2/P3 才逐个落成文件 —— 这一步先把容器立起来。

use serde::{Deserialize, Serialize};

/// 工作区清单文件名（放在工作区根目录）。
pub const MANIFEST_FILE: &str = "eidon.workspace.json";

/// 工作区里由应用托管的那一层目录（库 / 备份）。用户平时不用进去。
pub const META_DIR: &str = ".eidon";

/// 每个工作区自己的元数据库（相对 `.eidon/`）。
pub const DB_FILE: &str = "workspace.db";

/// 当前工作区布局的版本。**只增不改**：读到比它大的版本，说明工作区是更新版本的
/// Eidon 写的，必须拒绝打开，而不是猜着读（写回去会把新字段抹掉）。
pub const SCHEMA_VERSION: u32 = 1;

/// 最近工作区列表最多留这么多条。
pub const MAX_RECENT: usize = 10;

/// `eidon.workspace.json` 的内容。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorkspaceManifest {
    pub schema_version: u32,
    /// UUID v4 —— 工作区身份。文件夹可以改名 / 搬家，id 不变。
    pub id: String,
    pub name: String,
    /// unix 秒。工作区清单走整数，和会话那批表一致（页面那批 TEXT 是历史包袱）。
    pub created_at: i64,
    /// 从哪儿迁来的（例如 `legacy:eidon.db`）。原生新建的工作区没有这一项。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub migrated_from: Option<String>,
}

/// 前端拿到的当前工作区（路径都是绝对路径字符串，前端只显示 / 复制）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct WorkspaceInfo {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub created_at: i64,
    pub root: String,
    pub db_path: String,
    pub projects_dir: String,
    pub datasets_dir: String,
    pub sql_dir: String,
}

/// 切换工作区前的前置检查：这些任务会随进程重启被中断。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct WorkspacePreflight {
    /// 导入 / 建模等后台任务。
    pub import_jobs: usize,
    /// 数据连接与插件的完整结果下载。
    pub downloads: usize,
    /// 正在流式输出的对话（agent / 旧 ai_chat）。
    pub agent_streams: usize,
}

impl WorkspacePreflight {
    pub fn total(&self) -> usize {
        self.import_jobs + self.downloads + self.agent_streams
    }
}

/// 最近工作区的**展示**信息（命令返回值）：比配置里那条多一个 `exists`，
/// 让前端能标明"已移动 / 不可用"而不是点了没反应。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct RecentWorkspaceInfo {
    pub root: String,
    pub name: String,
    pub last_opened_at: i64,
    /// 目录还在、且清单能读出来（能直接打开）。
    pub exists: bool,
}

/// 最近打开过的工作区（应用级配置里的一条）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecentWorkspace {
    pub root: String,
    pub name: String,
    pub last_opened_at: i64,
}

/// `<app_data>/Eidon/config.json`。**只放跨工作区的偏好**：
/// 当前 / 最近工作区。AI 端点、身份会话、侧栏偏好仍在应用级 `app.db`（见 services::workspace 的模块注释）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AppConfig {
    pub schema_version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_workspace: Option<String>,
    #[serde(default)]
    pub recent_workspaces: Vec<RecentWorkspace>,
}

pub const CONFIG_SCHEMA_VERSION: u32 = 1;

impl Default for AppConfig {
    fn default() -> Self {
        AppConfig {
            schema_version: CONFIG_SCHEMA_VERSION,
            current_workspace: None,
            recent_workspaces: Vec::new(),
        }
    }
}

/// 打开 / 新建工作区之后的返回。切换需要重启进程（工作区句柄在启动时固定），
/// `restart_scheduled` 让前端能诚实地说"正在重启"，而不是假装热切换。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct WorkspaceOpenResult {
    pub workspace: WorkspaceInfo,
    pub restart_scheduled: bool,
}
