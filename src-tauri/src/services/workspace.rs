//! 工作区（Workspace）：本地优先桌面应用里"一个能整个拷走的文件夹"。
//!
//! ## 落盘布局
//!
//! ```text
//! <workspace>/
//! ├── eidon.workspace.json       # 身份清单（domain::workspace）
//! ├── projects/<project_id>/     # 项目目录（project.json + assets/；P2 起页面也在这里）
//! ├── datasets/<dataset_id>/     # 数据集与不可变的 Parquet 版本
//! ├── sql/                       # SQL 文件（工作台）
//! └── .eidon/
//!     ├── workspace.db            # 本工作区的元数据库
//!     └── backups/                # 迁移 / 保存前的备份
//! ```
//!
//! ## 为什么有两个库
//!
//! `<app_data>/Eidon/app.db` 放**跨工作区**的状态：AI 端点、本机资料、插件的身份会话。
//! 它们跟着用户走，不跟着某个工作区走 —— 换工作区不该把 API 端点与登录态换没。
//! （侧栏偏好不在里面：它引用的项目 / 会话 id 属于某个工作区。）
//! `app.db` 只跑全局那几条迁移（`db::migrations::run_global`）；工作区库跑全部迁移。
//!
//! ## 迁移
//!
//! 升级后第一次启动：旧 `<app_data>/Eidon/eidon.db` 通过 `VACUUM INTO` 复制成
//! `<workspace>/.eidon/workspace.db`（**不会**只拷主库 —— WAL 里有已提交的页，
//! 见 `docs/ENGINEERING.md` §8.2），`datasets/` `projects/` `sql/` 三个目录整目录搬进工作区。
//! 旧 `eidon.db` 原地保留，作为迁移前的备份；搬目录失败会逐个回滚，清单最后才写，
//! 所以"没有 `eidon.workspace.json`" = "这次迁移没有成功"，下次启动可以重来。
//!
//! ## 切换
//!
//! 进程启动时工作区句柄是固定的（命令层到处直接拿 `state.projects_dir` 这类路径）。
//! 因此切换工作区 = 写好配置 + 重启应用，而不是假装可以热切换；重启后 `bootstrap()`
//! 读配置打开新工作区。等命令层全部改成"取当前句柄"之后，这条限制可以撤掉。

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection};

use crate::db;
use crate::domain::workspace::{
    AppConfig, RecentWorkspace, RecentWorkspaceInfo, WorkspaceInfo, WorkspaceManifest,
    CONFIG_SCHEMA_VERSION, DB_FILE, MANIFEST_FILE, MAX_RECENT, META_DIR, SCHEMA_VERSION,
};
use crate::error::AppError;

/// 工作区目录的路径推导。**唯一一处**把"根目录"翻译成各子目录。
#[derive(Debug, Clone)]
pub struct WorkspaceLayout {
    root: PathBuf,
}

impl WorkspaceLayout {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        WorkspaceLayout { root: root.into() }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn manifest_path(&self) -> PathBuf {
        self.root.join(MANIFEST_FILE)
    }

    pub fn meta_dir(&self) -> PathBuf {
        self.root.join(META_DIR)
    }

    pub fn db_path(&self) -> PathBuf {
        self.meta_dir().join(DB_FILE)
    }

    pub fn projects_dir(&self) -> PathBuf {
        self.root.join("projects")
    }

    pub fn datasets_dir(&self) -> PathBuf {
        self.root.join("datasets")
    }

    pub fn sql_dir(&self) -> PathBuf {
        self.root.join("sql")
    }

    pub fn backups_dir(&self) -> PathBuf {
        self.meta_dir().join("backups")
    }

    /// 建出布局需要的目录（幂等）。**不写清单**：清单是"这个目录是一个工作区"的标记，
    /// 迁移途中失败必须让它是缺席的。
    pub fn ensure_dirs(&self) -> Result<(), AppError> {
        for dir in [
            self.root.clone(),
            self.projects_dir(),
            self.datasets_dir(),
            self.sql_dir(),
            self.meta_dir(),
            self.backups_dir(),
        ] {
            fs::create_dir_all(&dir)?;
        }
        Ok(())
    }
}

/// 启动时拿到的东西。
pub struct Bootstrap {
    /// 工作区库（全部迁移）。
    pub conn: Connection,
    /// 应用级库（只有跨工作区那几张表）。
    pub global: Connection,
    pub info: WorkspaceInfo,
    pub app_dir: PathBuf,
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// `<app_data>/Eidon`（不存在就建）。密钥文件、配置、应用级库都在这里。
pub fn app_data_dir() -> Result<PathBuf, AppError> {
    let dir = platform_app_data()?.join("Eidon");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn platform_app_data() -> Result<PathBuf, AppError> {
    #[cfg(target_os = "windows")]
    {
        let appdata =
            std::env::var("APPDATA").map_err(|_| AppError::Internal("APPDATA not set".into()))?;
        Ok(PathBuf::from(appdata))
    }
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME").map_err(|_| AppError::Internal("HOME not set".into()))?;
        Ok(PathBuf::from(home)
            .join("Library")
            .join("Application Support"))
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let home = std::env::var("HOME").map_err(|_| AppError::Internal("HOME not set".into()))?;
        Ok(PathBuf::from(home).join(".local").join("share"))
    }
}

pub fn home_dir() -> Result<PathBuf, AppError> {
    #[cfg(target_os = "windows")]
    {
        std::env::var("USERPROFILE")
            .map(PathBuf::from)
            .map_err(|_| AppError::Internal("USERPROFILE not set".into()))
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::env::var("HOME")
            .map(PathBuf::from)
            .map_err(|_| AppError::Internal("HOME not set".into()))
    }
}

/// 新装时的默认位置：`~/Eidon`。**故意放在用户主目录而不是 `~/Documents`**：
/// 后者会触发 macOS 的 TCC 授权弹窗，首次启动就卡在一个与功能无关的系统框上。
/// 已经有同名文件夹（且不是工作区）时用 `Eidon 2`、`Eidon 3`…，绝不覆盖。
pub fn default_workspace_root(home: &Path) -> PathBuf {
    let base = home.join("Eidon");
    if !base.exists()
        || read_manifest(&base).ok().flatten().is_some()
        || looks_like_unfinished(&base)
    {
        return base;
    }
    for i in 2..1000 {
        let candidate = home.join(format!("Eidon {i}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    home.join("Eidon Workspace")
}

pub fn read_manifest(root: &Path) -> Result<Option<WorkspaceManifest>, AppError> {
    let path = WorkspaceLayout::new(root).manifest_path();
    if !path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&path)?;
    let manifest = serde_json::from_str::<WorkspaceManifest>(&raw).map_err(|e| {
        AppError::InvalidInput(format!(
            "工作区清单无法解析（{}）：{e}。请确认这个目录是 Eidon 创建的工作区。",
            path.display()
        ))
    })?;
    Ok(Some(manifest))
}

fn write_manifest(layout: &WorkspaceLayout, manifest: &WorkspaceManifest) -> Result<(), AppError> {
    let json = serde_json::to_string_pretty(manifest)
        .map_err(|e| AppError::Internal(format!("工作区清单序列化失败：{e}")))?;
    write_atomic(&layout.manifest_path(), &json)
}

/// 二进制版本的原子写（图片附件用；内容按内容寻址，写一次就不再改）。
pub(crate) fn write_bytes_atomic(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    let parent = path
        .parent()
        .ok_or_else(|| AppError::Internal(format!("{} 没有父目录", path.display())))?;
    fs::create_dir_all(parent)?;
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "eidon".to_string());
    let tmp = parent.join(format!(".{file_name}.tmp-{}", std::process::id()));
    fs::write(&tmp, bytes)?;
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(e.into());
    }
    Ok(())
}

pub(crate) fn write_atomic(path: &Path, contents: &str) -> Result<(), AppError> {
    let parent = path
        .parent()
        .ok_or_else(|| AppError::Internal(format!("{} 没有父目录", path.display())))?;
    fs::create_dir_all(parent)?;
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "eidon".to_string());
    let tmp = parent.join(format!(".{file_name}.tmp-{}", std::process::id()));
    // Windows 上 `rename` 不覆盖已存在的目标：先把旧文件挪成 `.bak`，失败再挪回来。
    // Unix 上这条路径同样成立（只是多一次 rename），不需要分平台写两套。
    let backup = parent.join(format!(".{file_name}.bak"));
    fs::write(&tmp, contents)?;
    if path.exists() {
        fs::rename(path, &backup)?;
    }
    if let Err(e) = fs::rename(&tmp, path) {
        if backup.exists() {
            let _ = fs::rename(&backup, path);
        }
        let _ = fs::remove_file(&tmp);
        return Err(e.into());
    }
    let _ = fs::remove_file(&backup);
    Ok(())
}

pub fn info_for(root: &Path, manifest: &WorkspaceManifest) -> WorkspaceInfo {
    let layout = WorkspaceLayout::new(root);
    WorkspaceInfo {
        schema_version: manifest.schema_version,
        id: manifest.id.clone(),
        name: manifest.name.clone(),
        created_at: manifest.created_at,
        root: layout.root().to_string_lossy().to_string(),
        db_path: layout.db_path().to_string_lossy().to_string(),
        projects_dir: layout.projects_dir().to_string_lossy().to_string(),
        datasets_dir: layout.datasets_dir().to_string_lossy().to_string(),
        sql_dir: layout.sql_dir().to_string_lossy().to_string(),
    }
}

/// 目录里有任何文件 / 非空子目录就算"有内容"。
/// 为什么不是 `read_dir().next().is_some()`：失败重试会留下空目录，
/// 那种目录对用户来说仍然是空的，不该让"新建工作区"永远失败。
/// 上一次迁移中途失败留下的目录：没有清单，但已经有了 `.eidon/` 这一层，
/// 并且根下只有工作区自己的那几个目录。**必须复用它**（不能因为"非空"就换 `Eidon 2`），
/// 否则重试会把数据迁到新目录、失败那次留下的半套目录永远没人清。
fn looks_like_unfinished(root: &Path) -> bool {
    if !root.join(META_DIR).exists() {
        return false;
    }
    let Ok(entries) = fs::read_dir(root) else {
        return false;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !matches!(name.as_str(), META_DIR | "projects" | "datasets" | "sql") {
            return false;
        }
    }
    true
}

fn has_content(dir: &Path) -> Result<bool, AppError> {
    if !dir.exists() {
        return Ok(false);
    }
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        if path.is_dir() {
            if has_content(&path)? {
                return Ok(true);
            }
        } else {
            return Ok(true);
        }
    }
    Ok(false)
}

/// 在一个目录里新建工作区。目录必须不存在或为空。
pub fn create_at(
    root: &Path,
    name: &str,
    migrated_from: Option<String>,
) -> Result<WorkspaceInfo, AppError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::InvalidInput("工作区名称不能为空".into()));
    }
    let layout = WorkspaceLayout::new(root);
    if read_manifest(root)?.is_some() {
        return Err(AppError::InvalidInput(format!(
            "{} 已经是一个工作区，直接打开它即可",
            root.display()
        )));
    }
    if has_content(root)? {
        return Err(AppError::InvalidInput(format!(
            "{} 不是空文件夹，不能在这里新建工作区（选一个新文件夹）",
            root.display()
        )));
    }
    let root_existed = root.exists();
    let manifest = WorkspaceManifest {
        schema_version: SCHEMA_VERSION,
        id: uuid::Uuid::new_v4().to_string(),
        name: name.to_string(),
        created_at: now_secs(),
        migrated_from,
    };

    let result = (|| -> Result<WorkspaceInfo, AppError> {
        layout.ensure_dirs()?;
        // 先把库建出来（跑完全部迁移）再写清单：清单是"完成"的标记。
        let conn = db::open(&layout.db_path())?;
        conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")?;
        drop(conn);
        write_manifest(&layout, &manifest)?;
        Ok(info_for(root, &manifest))
    })();

    if result.is_err() {
        // 失败回滚：根目录是这次新建的就连根删；原来就有的话只清掉这一次建的元数据层。
        if root_existed {
            let _ = fs::remove_dir_all(layout.meta_dir());
        } else {
            let _ = fs::remove_dir_all(root);
        }
    }
    result
}

/// 打开一个已有工作区：校验清单版本、补齐目录、跑迁移。
pub fn open_workspace(root: &Path) -> Result<(WorkspaceInfo, Connection), AppError> {
    let manifest = read_manifest(root)?.ok_or_else(|| {
        AppError::NotFound(format!("工作区 {}（缺少 {MANIFEST_FILE}）", root.display()))
    })?;
    if manifest.schema_version > SCHEMA_VERSION {
        return Err(AppError::InvalidInput(format!(
            "这个工作区由更新版本的 Eidon 创建（schema {}，本机支持 {SCHEMA_VERSION}）。请先升级。",
            manifest.schema_version
        )));
    }
    let layout = WorkspaceLayout::new(root);
    layout.ensure_dirs()?;
    let conn = db::open(&layout.db_path())?;
    Ok((info_for(root, &manifest), conn))
}

pub fn config_path(app_dir: &Path) -> PathBuf {
    app_dir.join("config.json")
}

pub fn global_db_path(app_dir: &Path) -> PathBuf {
    app_dir.join("app.db")
}

pub fn load_config(app_dir: &Path) -> Result<AppConfig, AppError> {
    let path = config_path(app_dir);
    if !path.exists() {
        return Ok(AppConfig::default());
    }
    let raw = fs::read_to_string(&path)?;
    let mut config = serde_json::from_str::<AppConfig>(&raw).map_err(|e| {
        AppError::InvalidInput(format!(
            "应用配置无法解析（{}）：{e}。可以删掉这个文件让 Eidon 重新生成（工作区数据不受影响）。",
            path.display()
        ))
    })?;
    if config.schema_version == 0 {
        config.schema_version = CONFIG_SCHEMA_VERSION;
    }
    Ok(config)
}

pub fn save_config(app_dir: &Path, config: &AppConfig) -> Result<(), AppError> {
    let json = serde_json::to_string_pretty(config)
        .map_err(|e| AppError::Internal(format!("应用配置序列化失败：{e}")))?;
    write_atomic(&config_path(app_dir), &json)
}

fn remember(config: &mut AppConfig, info: &WorkspaceInfo, now: i64) {
    config.schema_version = CONFIG_SCHEMA_VERSION;
    config.current_workspace = Some(info.root.clone());
    config
        .recent_workspaces
        .retain(|recent| recent.root != info.root);
    config.recent_workspaces.insert(
        0,
        RecentWorkspace {
            root: info.root.clone(),
            name: info.name.clone(),
            last_opened_at: now,
        },
    );
    config.recent_workspaces.truncate(MAX_RECENT);
}

pub fn recent(app_dir: &Path) -> Result<Vec<RecentWorkspace>, AppError> {
    Ok(load_config(app_dir)?.recent_workspaces)
}

/// 切换工作区：先确认能打开（跑迁移），再写配置；进程重启后生效。
/// 最近工作区（带"还能不能打开"）。
pub fn recent_info(app_dir: &Path) -> Result<Vec<RecentWorkspaceInfo>, AppError> {
    let config = load_config(app_dir)?;
    Ok(config
        .recent_workspaces
        .into_iter()
        .map(|r| RecentWorkspaceInfo {
            exists: read_manifest(Path::new(&r.root)).ok().flatten().is_some(),
            root: r.root,
            name: r.name,
            last_opened_at: r.last_opened_at,
        })
        .collect())
}

/// 从"最近打开"里移除一条（**不动文件夹**）。用于路径已失效的记录。
pub fn forget(app_dir: &Path, root: &str) -> Result<bool, AppError> {
    let mut config = load_config(app_dir)?;
    let before = config.recent_workspaces.len();
    config.recent_workspaces.retain(|r| r.root != root);
    let removed = config.recent_workspaces.len() != before;
    if removed {
        save_config(app_dir, &config)?;
    }
    Ok(removed)
}

/// 重命名工作区：只改清单与最近列表里的名字，**不改文件夹名**。
///
/// 文件夹是用户自己的（可能被 Finder 改名 / 搬家），应用只把它当成"装数据的目录"。
/// `AppState.workspace` 是启动时快照，所以返回值给前端先更新界面；重启后读到的就是新名字。
pub fn rename(app_dir: &Path, root: &Path, name: &str) -> Result<WorkspaceInfo, AppError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::InvalidInput("工作区名称不能为空".into()));
    }
    if name.chars().count() > 60 {
        return Err(AppError::InvalidInput("工作区名称最长 60 个字符".into()));
    }
    let mut manifest = read_manifest(root)?
        .ok_or_else(|| AppError::NotFound(format!("工作区 {}", root.display())))?;
    manifest.name = name.to_string();
    write_manifest(&WorkspaceLayout::new(root), &manifest)?;
    let info = info_for(root, &manifest);

    let mut config = load_config(app_dir)?;
    for recent in &mut config.recent_workspaces {
        if recent.root == info.root {
            recent.name = info.name.clone();
        }
    }
    save_config(app_dir, &config)?;
    Ok(info)
}

pub fn switch(app_dir: &Path, root: &Path) -> Result<WorkspaceInfo, AppError> {
    let (info, conn) = open_workspace(root)?;
    drop(conn);
    let mut config = load_config(app_dir)?;
    remember(&mut config, &info, now_secs());
    save_config(app_dir, &config)?;
    Ok(info)
}

/// 启动恢复用：把选中的目录设为当前工作区。
///
/// 与 [`switch`] 的区别只有一处：`config.json` 本身坏了也照样走下去
/// （`unwrap_or_default`）—— 用户已经明确选了一个工作区，不能因为一份偏好文件
/// 就把应用卡死在启动失败上。最近列表会重置，工作区数据不受影响。
pub fn adopt(app_dir: &Path, root: &Path) -> Result<WorkspaceInfo, AppError> {
    let (info, conn) = open_workspace(root)?;
    drop(conn);
    let mut config = match load_config(app_dir) {
        Ok(config) => config,
        Err(e) => {
            tracing::warn!(error = %e, "config unreadable — resetting it during startup recovery");
            AppConfig::default()
        }
    };
    remember(&mut config, &info, now_secs());
    save_config(app_dir, &config)?;
    Ok(info)
}

/// 从旧的单库布局迁到工作区。失败时不留清单，下次启动可以重来。
pub fn migrate_legacy(
    app_dir: &Path,
    target_root: &Path,
    global: &Connection,
) -> Result<WorkspaceInfo, AppError> {
    if read_manifest(target_root)?.is_some() {
        return Err(AppError::InvalidInput(format!(
            "{} 已经是一个工作区",
            target_root.display()
        )));
    }
    let legacy_db = app_dir.join("eidon.db");
    if !legacy_db.exists() {
        return Err(AppError::NotFound(format!(
            "旧数据库 {}",
            legacy_db.display()
        )));
    }

    let layout = WorkspaceLayout::new(target_root);
    layout.ensure_dirs()?;

    // 1) 复制库：VACUUM INTO 会读出 WAL 里已提交的内容，且产出一个干净的库。
    let workspace_db = layout.db_path();
    if workspace_db.exists() {
        fs::remove_file(&workspace_db)?;
    }
    {
        let legacy = Connection::open(&legacy_db)?;
        legacy.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")?;
        legacy.execute("VACUUM INTO ?1", params![workspace_db.to_string_lossy()])?;
    }

    // 2) 把跨工作区那几张表拷进应用级库（迁移前的端点 / 登录态不能丢）。
    copy_global_tables(global, &workspace_db)?;

    // 3) 三个内容目录整体搬进工作区；任一步失败把已搬的搬回去。
    let pairs = [
        (app_dir.join("datasets"), layout.datasets_dir()),
        (app_dir.join("projects"), layout.projects_dir()),
        (app_dir.join("sql"), layout.sql_dir()),
    ];
    let mut moved: Vec<(PathBuf, PathBuf)> = Vec::new();
    for (from, to) in pairs {
        if !from.exists() {
            continue;
        }
        if let Err(e) = move_dir(&from, &to) {
            for (moved_from, moved_to) in moved.iter().rev() {
                let _ = fs::rename(moved_to, moved_from);
            }
            return Err(e);
        }
        moved.push((from, to));
    }

    // 4) 清单最后写 —— 它是"迁移完成"的唯一标记。
    let manifest = WorkspaceManifest {
        schema_version: SCHEMA_VERSION,
        id: uuid::Uuid::new_v4().to_string(),
        name: "我的工作区".to_string(),
        created_at: now_secs(),
        migrated_from: Some(format!("legacy:{}", legacy_db.display())),
    };
    write_manifest(&layout, &manifest)?;
    tracing::info!(
        root = %target_root.display(),
        source = %legacy_db.display(),
        "legacy data migrated into workspace"
    );
    Ok(info_for(target_root, &manifest))
}

fn move_dir(from: &Path, to: &Path) -> Result<(), AppError> {
    if to.exists() {
        let mut entries = fs::read_dir(to)?;
        if entries.next().is_some() {
            return Err(AppError::Internal(format!(
                "目标目录非空，拒绝覆盖：{}",
                to.display()
            )));
        }
        fs::remove_dir(to)?;
    }
    fs::rename(from, to).map_err(|e| {
        AppError::Internal(format!(
            "把 {} 搬进工作区失败：{e}（原目录还在，可以重试）",
            from.display()
        ))
    })
}

/// 跨工作区那几张表。列不在这里写死：按"老库与新库都有的列"现读（迁移历史同源，
/// 两边列名一致；老库比新库少的列留默认值）。
const GLOBAL_TABLES: &[&str] = &[
    "connections",
    "account_sessions",
    "ai_session_snapshot",
    "ai_endpoints",
];

/// `schema.table` 的列名（按定义顺序）。
fn table_columns(conn: &Connection, schema: &str, table: &str) -> Result<Vec<String>, AppError> {
    let mut stmt = conn.prepare(&format!("PRAGMA {schema}.table_info({table});"))?;
    let names = stmt.query_map([], |row| row.get::<_, String>(1))?;
    Ok(names.collect::<Result<Vec<_>, _>>()?)
}

fn copy_global_tables(global: &Connection, source_db: &Path) -> Result<(), AppError> {
    global.execute(
        "ATTACH DATABASE ?1 AS legacy",
        params![source_db.to_string_lossy()],
    )?;
    let result = (|| -> Result<(), AppError> {
        for table in GLOBAL_TABLES {
            let legacy = table_columns(global, "legacy", table)?;
            if legacy.is_empty() {
                continue; // 老库没有这张表
            }
            let shared: Vec<String> = table_columns(global, "main", table)?
                .into_iter()
                .filter(|c| legacy.contains(c))
                .collect();
            if shared.is_empty() {
                continue;
            }
            let columns = shared.join(", ");
            global.execute_batch(&format!(
                "INSERT OR REPLACE INTO main.{table} ({columns}) \
                 SELECT {columns} FROM legacy.{table};"
            ))?;
        }
        Ok(())
    })();
    let detach = global.execute_batch("DETACH DATABASE legacy;");
    result?;
    detach?;
    Ok(())
}

/// 进程启动：读配置 → 打开工作区（必要时迁移旧数据）→ 更新最近列表。
pub fn bootstrap() -> Result<Bootstrap, AppError> {
    let app_dir = app_data_dir()?;
    let home = home_dir()?;
    bootstrap_at(&app_dir, &home)
}

pub fn bootstrap_at(app_dir: &Path, home: &Path) -> Result<Bootstrap, AppError> {
    fs::create_dir_all(app_dir)?;
    let mut config = load_config(app_dir)?;
    let global = db::open_global(&global_db_path(app_dir))?;

    // 配置里记着上次的工作区时，**只认它**：找不到 / 清单坏了就如实报错，
    // 绝不悄悄落到默认工作区 —— 那会让用户在另一个库里编辑，还以为数据丢了。
    // 打不开的恢复路径在 `startup::bootstrap_or_recover`（原生对话框里换一个）。
    let root = match config.current_workspace.as_deref() {
        Some(raw) => {
            let root = PathBuf::from(raw);
            if !root.exists() {
                return Err(AppError::InvalidInput(format!(
                    "上次打开的工作区不见了：{}\n（移动硬盘没挂载，或者文件夹被改名 / 删除）",
                    root.display()
                )));
            }
            match read_manifest(&root) {
                Ok(Some(manifest)) => {
                    if manifest.schema_version > SCHEMA_VERSION {
                        return Err(AppError::InvalidInput(format!(
                            "工作区由更新版本的 Eidon 创建（v{}，本机支持 v{}）：{}",
                            manifest.schema_version,
                            SCHEMA_VERSION,
                            root.display()
                        )));
                    }
                    root
                }
                Ok(None) => {
                    return Err(AppError::InvalidInput(format!(
                        "{} 不是 Eidon 工作区（缺少 {}）",
                        root.display(),
                        MANIFEST_FILE
                    )))
                }
                Err(e) => return Err(e),
            }
        }
        None => {
            let candidate = default_workspace_root(home);
            let legacy_db = app_dir.join("eidon.db");
            let already_workspace = read_manifest(&candidate)?.is_some();
            if legacy_db.exists() && !already_workspace {
                migrate_legacy(app_dir, &candidate, &global)?;
            } else if !already_workspace {
                create_at(&candidate, "我的工作区", None)?;
            }
            candidate
        }
    };

    let (info, conn) = open_workspace(&root)?;
    remember(&mut config, &info, now_secs());
    save_config(app_dir, &config)?;
    tracing::info!(
        root = %info.root,
        name = %info.name,
        "workspace opened"
    );
    Ok(Bootstrap {
        conn,
        global,
        info,
        app_dir: app_dir.to_path_buf(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::workspace::{DB_FILE, MANIFEST_FILE};

    fn tempdir() -> tempfile::TempDir {
        tempfile::TempDir::new().expect("tempdir")
    }

    #[test]
    fn creates_layout_and_manifest() {
        let dir = tempdir();
        let root = dir.path().join("ws");
        let info = create_at(&root, "测试工作区", None).expect("create");
        assert_eq!(info.name, "测试工作区");
        assert!(root.join(MANIFEST_FILE).exists());
        assert!(root.join(META_DIR).join(DB_FILE).exists());
        assert!(root.join("projects").is_dir());
        assert!(root.join("datasets").is_dir());
        assert!(root.join("sql").is_dir());

        let manifest = read_manifest(&root).unwrap().unwrap();
        assert_eq!(manifest.schema_version, SCHEMA_VERSION);
        assert_eq!(manifest.migrated_from, None);
    }

    #[test]
    fn refuses_to_create_inside_a_folder_with_files() {
        let dir = tempdir();
        let root = dir.path().join("not-empty");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("notes.md"), "hello").unwrap();
        let err = create_at(&root, "x", None).unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)));
    }

    #[test]
    fn allows_retry_when_only_empty_dirs_were_left() {
        let dir = tempdir();
        let root = dir.path().join("ws");
        fs::create_dir_all(root.join("datasets")).unwrap();
        let info = create_at(&root, "retry", None).expect("empty subdirs are fine");
        assert_eq!(info.name, "retry");
    }

    #[test]
    fn config_roundtrip_and_recent_dedupe() {
        let dir = tempdir();
        let app_dir = dir.path().join("app");
        let mut config = AppConfig::default();
        let info = WorkspaceInfo {
            schema_version: SCHEMA_VERSION,
            id: "id".into(),
            name: "ws".into(),
            created_at: 1,
            root: "/tmp/ws".into(),
            db_path: "/tmp/ws/.eidon/workspace.db".into(),
            projects_dir: "/tmp/ws/projects".into(),
            datasets_dir: "/tmp/ws/datasets".into(),
            sql_dir: "/tmp/ws/sql".into(),
        };
        remember(&mut config, &info, 10);
        remember(&mut config, &info, 20);
        assert_eq!(config.recent_workspaces.len(), 1);
        assert_eq!(config.recent_workspaces[0].last_opened_at, 20);
        save_config(&app_dir, &config).unwrap();
        let loaded = load_config(&app_dir).unwrap();
        assert_eq!(loaded, config);
    }

    #[test]
    fn migrates_legacy_db_dirs_and_global_tables() {
        let dir = tempdir();
        let app_dir = dir.path().join("app");
        fs::create_dir_all(&app_dir).unwrap();

        // 旧库：一个项目 + 一条侧栏偏好 + 一个旧端点。
        let legacy = db::open(&app_dir.join("eidon.db")).expect("legacy db");
        legacy
            .execute(
                "INSERT INTO projects (id, name, description) VALUES ('p1', '旧项目', '');",
                [],
            )
            .unwrap();
        legacy
            .execute(
                "INSERT INTO app_settings (key, value_json) VALUES ('sidebar_prefs', '{\"x\":1}');",
                [],
            )
            .unwrap();
        legacy
            .execute(
                "INSERT INTO ai_endpoints (id, label, base_url, secret_account, created_at) \
                 VALUES ('default', '旧端点', 'https://old.example.com', 'ai:token', 1);",
                [],
            )
            .unwrap();
        drop(legacy);

        // 旧的内容目录。
        fs::create_dir_all(app_dir.join("datasets/ds1/v1")).unwrap();
        fs::write(app_dir.join("datasets/ds1/v1/data.parquet"), b"parquet").unwrap();
        fs::create_dir_all(app_dir.join("projects/p1/assets")).unwrap();
        fs::write(app_dir.join("projects/p1/assets/a.png"), b"png").unwrap();
        fs::create_dir_all(app_dir.join("sql")).unwrap();
        fs::write(app_dir.join("sql/q.sql"), "select 1").unwrap();

        let global = db::open_global(&app_dir.join("app.db")).expect("global db");
        let root = dir.path().join("ws");
        let info = migrate_legacy(&app_dir, &root, &global).expect("migrate");

        assert_eq!(info.name, "我的工作区");
        assert!(root.join(MANIFEST_FILE).exists());
        let manifest = read_manifest(&root).unwrap().unwrap();
        assert!(manifest.migrated_from.is_some());

        // 库复制过来了，旧库原地保留。
        assert!(app_dir.join("eidon.db").exists());
        let copied = Connection::open(root.join(META_DIR).join(DB_FILE)).unwrap();
        let projects: i64 = copied
            .query_row("SELECT COUNT(*) FROM projects;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(projects, 1);

        // 目录整体搬走（旧位置不再存在）。
        assert!(!app_dir.join("datasets").exists());
        assert!(root.join("datasets/ds1/v1/data.parquet").exists());
        assert!(root.join("projects/p1/assets/a.png").exists());
        assert!(root.join("sql/q.sql").exists());

        // 跨工作区的端点搬进了 app.db；侧栏偏好留在工作区库（它引用项目 / 会话 id）。
        let endpoint: String = global
            .query_row(
                "SELECT base_url FROM ai_endpoints WHERE id = 'default';",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(endpoint, "https://old.example.com");
        let pref: String = copied
            .query_row(
                "SELECT value_json FROM app_settings WHERE key = 'sidebar_prefs';",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(pref, "{\"x\":1}");
    }

    #[test]
    fn bootstrap_opens_configured_workspace() {
        let dir = tempdir();
        let app_dir = dir.path().join("app");
        let root = dir.path().join("ws");
        create_at(&root, "已存在", None).unwrap();

        let config = AppConfig {
            current_workspace: Some(root.to_string_lossy().to_string()),
            ..AppConfig::default()
        };
        save_config(&app_dir, &config).unwrap();

        let boot = bootstrap_at(&app_dir, dir.path()).expect("bootstrap");
        assert_eq!(boot.info.root, root.to_string_lossy());
        let loaded = load_config(&app_dir).unwrap();
        assert_eq!(loaded.recent_workspaces.len(), 1);
    }

    #[test]
    fn bootstrap_migrates_when_config_is_missing() {
        let dir = tempdir();
        let app_dir = dir.path().join("app");
        fs::create_dir_all(&app_dir).unwrap();
        let legacy = db::open(&app_dir.join("eidon.db")).unwrap();
        drop(legacy);

        let boot = bootstrap_at(&app_dir, dir.path()).expect("bootstrap");
        let expected = dir.path().join("Eidon");
        assert_eq!(boot.info.root, expected.to_string_lossy());
        assert!(expected.join(MANIFEST_FILE).exists());
    }

    #[test]
    fn default_root_avoids_an_existing_non_workspace_folder() {
        let dir = tempdir();
        let home = dir.path();
        fs::create_dir_all(home.join("Eidon")).unwrap();
        fs::write(home.join("Eidon/readme.md"), "x").unwrap();
        assert_eq!(default_workspace_root(home), home.join("Eidon 2"));
    }

    #[test]
    fn default_root_reuses_an_unfinished_migration_target() {
        let dir = tempdir();
        let home = dir.path();
        fs::create_dir_all(home.join("Eidon/.eidon")).unwrap();
        fs::create_dir_all(home.join("Eidon/projects")).unwrap();
        assert_eq!(default_workspace_root(home), home.join("Eidon"));
    }

    #[test]
    fn bootstrap_refuses_to_silently_fall_back_when_the_configured_workspace_is_gone() {
        let dir = tempdir();
        let app_dir = dir.path().join("app");
        // 默认位置有一个能开的工作区：旧行为会悄悄落到它上面。
        create_at(&dir.path().join("Eidon"), "默认", None).unwrap();
        let config = AppConfig {
            current_workspace: Some(dir.path().join("unmounted/Eidon").to_string_lossy().to_string()),
            ..AppConfig::default()
        };
        save_config(&app_dir, &config).unwrap();

        let err = match bootstrap_at(&app_dir, dir.path()) {
            Ok(_) => panic!("must fail instead of falling back"),
            Err(e) => e,
        };
        assert!(matches!(err, AppError::InvalidInput(_)), "got {err:?}");
        assert!(err.to_string().contains("上次打开的工作区不见了"), "{err}");
    }

    #[test]
    fn bootstrap_refuses_a_corrupt_manifest_instead_of_falling_back() {
        let dir = tempdir();
        let app_dir = dir.path().join("app");
        let root = dir.path().join("ws");
        create_at(&root, "坏了", None).unwrap();
        fs::write(root.join(MANIFEST_FILE), "{not json").unwrap();
        let config = AppConfig {
            current_workspace: Some(root.to_string_lossy().to_string()),
            ..AppConfig::default()
        };
        save_config(&app_dir, &config).unwrap();

        let err = match bootstrap_at(&app_dir, dir.path()) {
            Ok(_) => panic!("must fail on a corrupt manifest"),
            Err(e) => e,
        };
        assert!(err.to_string().contains("无法解析"), "{err}");
    }

    #[test]
    fn adopt_rewrites_a_broken_config_instead_of_failing() {
        let dir = tempdir();
        let app_dir = dir.path().join("app");
        let root = dir.path().join("ws");
        create_at(&root, "选中的", None).unwrap();
        fs::create_dir_all(&app_dir).unwrap();
        fs::write(config_path(&app_dir), "{not json").unwrap();

        let info = adopt(&app_dir, &root).expect("adopt should reset the config");
        assert_eq!(info.root, root.to_string_lossy());
        let config = load_config(&app_dir).unwrap();
        assert_eq!(
            config.current_workspace.as_deref(),
            Some(root.to_string_lossy().as_ref())
        );
    }

    #[test]
    fn rename_updates_the_manifest_and_recent_list() {
        let dir = tempdir();
        let app_dir = dir.path().join("app");
        let root = dir.path().join("ws");
        create_at(&root, "旧名字", None).unwrap();
        adopt(&app_dir, &root).unwrap();

        let info = rename(&app_dir, &root, "  新名字  ").unwrap();
        assert_eq!(info.name, "新名字");
        let manifest = read_manifest(&root).unwrap().unwrap();
        assert_eq!(manifest.name, "新名字");
        let config = load_config(&app_dir).unwrap();
        assert_eq!(config.recent_workspaces[0].name, "新名字");
        assert_eq!(config.current_workspace.as_deref(), Some(info.root.as_str()));
        // 文件夹名不动（用户自己的目录）
        assert!(root.is_dir());
    }

    #[test]
    fn rename_rejects_an_empty_name() {
        let dir = tempdir();
        let app_dir = dir.path().join("app");
        let root = dir.path().join("ws");
        create_at(&root, "名字", None).unwrap();
        let err = rename(&app_dir, &root, "   ").unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)));
    }

    #[test]
    fn forget_removes_only_the_recent_row() {
        let dir = tempdir();
        let app_dir = dir.path().join("app");
        let root = dir.path().join("ws");
        create_at(&root, "工作区", None).unwrap();
        adopt(&app_dir, &root).unwrap();
        assert!(forget(&app_dir, &root.to_string_lossy()).unwrap());
        assert!(!forget(&app_dir, &root.to_string_lossy()).unwrap());
        assert!(load_config(&app_dir).unwrap().recent_workspaces.is_empty());
        assert!(root.join(MANIFEST_FILE).is_file(), "只移除记录，不动数据");
    }

    #[test]
    fn recent_info_marks_missing_workspaces() {
        let dir = tempdir();
        let app_dir = dir.path().join("app");
        let root = dir.path().join("ws");
        create_at(&root, "在的", None).unwrap();
        adopt(&app_dir, &root).unwrap();

        let mut config = load_config(&app_dir).unwrap();
        config.recent_workspaces.insert(
            0,
            RecentWorkspace {
                root: dir.path().join("gone").to_string_lossy().to_string(),
                name: "没了的".into(),
                last_opened_at: 1,
            },
        );
        save_config(&app_dir, &config).unwrap();

        let rows = recent_info(&app_dir).unwrap();
        assert_eq!(rows.len(), 2);
        assert!(!rows[0].exists, "不存在的路径要标出来");
        assert!(rows[1].exists);
    }

    #[test]
    fn default_root_reuses_an_existing_workspace() {
        let dir = tempdir();
        let home = dir.path();
        create_at(&home.join("Eidon"), "已有", None).unwrap();
        assert_eq!(default_workspace_root(home), home.join("Eidon"));
    }
}
