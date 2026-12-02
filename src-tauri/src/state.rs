use rusqlite::Connection;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

use crate::domain::workspace::WorkspaceInfo;
use crate::services::cancel_registry::CancelRegistry;
use crate::services::datasource::DataSourceRegistry;
use crate::services::file_ingest::ProfileCache;
use crate::services::import_job::JobRegistry;
use crate::services::model_provider::{ModelProviderRegistry, ProviderCtx};

/// Shared application state injected into every Tauri command via `tauri::State`.
pub struct AppState {
    /// Wrapped in Arc so background import tasks can hold a clone.
    pub db: Arc<Mutex<Connection>>,
    /// 应用级库（`<app_data>/Eidon/app.db`）：只装跨工作区的状态
    /// （AI 端点 / 身份会话）。换工作区不会换掉它。
    pub global_db: Arc<Mutex<Connection>>,
    /// 本次进程打开的工作区。路径在启动时固定：切换工作区走"写配置 + 重启"，
    /// 所以命令层可以继续直接读下面那几个路径字段。
    pub workspace: WorkspaceInfo,
    /// 应用数据目录（`<app_data>/Eidon`）：密钥、全局配置、应用级库。
    pub app_dir: PathBuf,
    /// 数据集表被写过（SQLite update hook 置位）。`DbGuard` 在命令结束、放锁之前
    /// 把脏数据集刷成 `dataset.json` / `version.json`（P3a）。
    pub dataset_dirty: Arc<AtomicBool>,
    /// 工作区的数据集根：`<workspace>/datasets/`。每个版本的 parquet 在
    /// `<datasets_dir>/<dataset_id>/<version_id>/data_<version_id>.parquet`。
    pub datasets_dir: PathBuf,
    /// 工作区的项目目录：`<workspace>/projects/<project_id>/`（`project.json` + `assets/`）。
    pub projects_dir: PathBuf,
    /// 工作区里的 SQL 工作台：`<workspace>/sql/`。SQL 文件树只浏览这个目录
    /// （不接受任意路径），目录随工作区一起搬迁。
    pub sql_dir: PathBuf,
    /// 回收站根：`<workspace>/.eidon/trash/`。删项目 / 页面 / 对话都挪到这里。
    pub trash_dir: PathBuf,
    /// Registry of in-flight import jobs; used for cancellation.
    pub job_registry: JobRegistry,
    /// 插件自己的长任务（下载 / 对话流）：一张通用的取消登记表（OS-05）。
    /// 键由插件自己加前缀区分种类；切换工作区前的检查只看总数。
    pub plugin_tasks: CancelRegistry,
    /// Registry of in-flight agent LLM proxy streams (P7); used for cancellation.
    pub ai_proxy_registry: CancelRegistry,
    /// 数据连接取完整结果（OS-04b）；用于取消。
    pub fetch_registry: CancelRegistry,
    /// Per-column profile memo: `version|fingerprint|ordinal|dtype` → stats, so
    /// editing one field only recomputes that column (see `profile_parquet_cached`).
    pub profile_cache: ProfileCache,
    /// 数据源插件表（`services::datasource`）：内核来源不在表里，插件在启动时注册。
    pub sources: Arc<DataSourceRegistry>,
    /// 模型提供方表（`services::model_provider`，OS-04c）：插件在启动时注册。
    pub model_providers: Arc<ModelProviderRegistry>,
}

impl AppState {
    pub fn new(
        conn: Connection,
        global_db: Connection,
        workspace: WorkspaceInfo,
        app_dir: PathBuf,
    ) -> Self {
        let datasets_dir = PathBuf::from(&workspace.datasets_dir);
        let projects_dir = PathBuf::from(&workspace.projects_dir);
        let sql_dir = PathBuf::from(&workspace.sql_dir);
        let trash_dir = PathBuf::from(&workspace.root).join(".eidon").join("trash");

        // 数据集表的任何写（导入 / 字段设置 / 链接 / 版本）都置脏；命令层放锁前统一刷盘。
        let dataset_dirty = Arc::new(AtomicBool::new(false));
        {
            let dirty = dataset_dirty.clone();
            conn.update_hook(Some(move |_action, _db: &str, table: &str, _rowid: i64| {
                if crate::services::dataset_store::WATCHED_TABLES.contains(&table) {
                    dirty.store(true, std::sync::atomic::Ordering::Relaxed);
                }
            }));
        }

        AppState {
            db: Arc::new(Mutex::new(conn)),
            global_db: Arc::new(Mutex::new(global_db)),
            workspace,
            app_dir,
            dataset_dirty,
            datasets_dir,
            projects_dir,
            sql_dir,
            trash_dir,
            job_registry: JobRegistry::new(),
            plugin_tasks: CancelRegistry::new(),
            ai_proxy_registry: CancelRegistry::new(),
            fetch_registry: CancelRegistry::new(),
            profile_cache: crate::services::file_ingest::new_profile_cache(),
            sources: Arc::new(DataSourceRegistry::new()),
            model_providers: Arc::new(ModelProviderRegistry::new()),
        }
    }

    /// 给模型提供方的那份状态（只有全局库）。
    pub fn provider_ctx(&self) -> ProviderCtx {
        ProviderCtx {
            global_db: self.global_db.clone(),
        }
    }
}
