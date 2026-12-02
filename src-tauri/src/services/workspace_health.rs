//! 工作区自检（2026-11-17，Step 02）。
//!
//! 只**报告**，不修数据：启动时不再因为一个坏页面 / 坏 JSONL 就 panic；
//! 前端在「设置 → 工作区」里能看到计数与问题清单，再决定去修哪一个。
//!
//! 检查范围（都能在几十毫秒内跑完一个普通工作区）：
//! - 清单：`eidon.workspace.json` 可解析、schema 不超过本机；
//! - 库：`PRAGMA quick_check(1)`；
//! - 项目：DB 行 ↔ 目录是否对得上；
//! - 页面：每个 `.page.json` 能解析、`schema_version` 不超前；索引与文件数是否一致；
//! - 对话：每个 `.session.jsonl` 的头行能解析；
//! - 数据集：`dataset.json` / `version.json` 能解析，id 与目录名一致。
//!
//! **不读整份对话**（只读头行），否则大工作区会在启动时读掉几百 MB。

use std::collections::BTreeSet;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::domain::workspace::{WorkspaceInfo, MANIFEST_FILE, SCHEMA_VERSION};
use crate::repo::page_index::SqlitePageIndexRepo;

/// 问题清单最多带这么多条：前端出到这一屏就够定位了，剩下只给数量。
const MAX_ISSUES: usize = 100;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct WorkspaceIssue {
    /// `manifest` / `database` / `project` / `page` / `index` / `session` / `dataset`
    pub kind: String,
    pub path: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct WorkspaceHealth {
    pub root: String,
    pub name: String,
    pub schema_version: u32,
    pub projects: usize,
    pub pages: usize,
    pub versions: usize,
    pub sessions: usize,
    pub datasets: usize,
    pub issues: Vec<WorkspaceIssue>,
    /// 问题超过 `MAX_ISSUES` 时置真：界面写"还有 N 项没列"。
    pub issues_truncated: bool,
    pub checked_at: i64,
}

impl WorkspaceHealth {
    fn new(info: &WorkspaceInfo) -> Self {
        WorkspaceHealth {
            root: info.root.clone(),
            name: info.name.clone(),
            schema_version: info.schema_version,
            projects: 0,
            pages: 0,
            versions: 0,
            sessions: 0,
            datasets: 0,
            issues: Vec::new(),
            issues_truncated: false,
            checked_at: now_secs(),
        }
    }
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn issue(out: &mut WorkspaceHealth, kind: &str, path: &Path, message: impl Into<String>) {
    if out.issues.len() >= MAX_ISSUES {
        out.issues_truncated = true;
        return;
    }
    out.issues.push(WorkspaceIssue {
        kind: kind.to_string(),
        path: path.to_string_lossy().to_string(),
        message: message.into(),
    });
}

/// 全套自检。**永远返回一份报告**：库坏了也要能告诉用户坏在哪。
pub fn check(conn: &Connection, info: &WorkspaceInfo) -> WorkspaceHealth {
    let mut out = WorkspaceHealth::new(info);
    let root = Path::new(&info.root);
    let projects_dir = Path::new(&info.projects_dir);
    let datasets_dir = Path::new(&info.datasets_dir);

    // 1) 清单：bootstrap 已经读过一次，但文件可能在这之后被外部改掉。
    match crate::services::workspace::read_manifest(root) {
        Ok(Some(manifest)) => {
            if manifest.schema_version > SCHEMA_VERSION {
                issue(
                    &mut out,
                    "manifest",
                    &root.join(MANIFEST_FILE),
                    format!(
                        "工作区版本 {} 比本机支持的 {} 新",
                        manifest.schema_version, SCHEMA_VERSION
                    ),
                );
            }
        }
        Ok(None) => issue(
            &mut out,
            "manifest",
            &root.join(MANIFEST_FILE),
            "工作区清单不见了（这个文件夹可能不是工作区）",
        ),
        Err(e) => issue(
            &mut out,
            "manifest",
            &root.join(MANIFEST_FILE),
            format!("清单无法解析：{e}"),
        ),
    }

    // 2) 库：quick_check 只做结构检查，不扫全表。
    match conn.query_row("PRAGMA quick_check(1);", [], |r| r.get::<_, String>(0)) {
        Ok(result) if result == "ok" => {}
        Ok(result) => issue(
            &mut out,
            "database",
            &root.join(".eidon/workspace.db"),
            format!("数据库自检失败：{result}"),
        ),
        Err(e) => issue(
            &mut out,
            "database",
            &root.join(".eidon/workspace.db"),
            format!("数据库无法自检：{e}"),
        ),
    }

    // 3) 项目：DB 行 ↔ 目录。
    let mut known_ids = BTreeSet::new();
    match conn.prepare("SELECT id, name FROM projects ORDER BY id;") {
        Ok(mut stmt) => match stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        {
            Ok(rows) => {
                for row in rows.flatten() {
                    let (id, name) = row;
                    known_ids.insert(id.clone());
                    out.projects += 1;
                    if crate::services::project_paths::find_existing(projects_dir, &id).is_none() {
                        issue(
                            &mut out,
                            "project",
                            &projects_dir.join(&id),
                            format!("项目「{name}」在库里，但目录不见了"),
                        );
                    }
                }
            }
            Err(e) => issue(&mut out, "database", &root.join(".eidon/workspace.db"), format!("项目表读取失败：{e}")),
        },
        Err(e) => issue(
            &mut out,
            "database",
            &root.join(".eidon/workspace.db"),
            format!("项目表无法准备：{e}"),
        ),
    }

    // 4) 遍历项目目录：孤儿目录 + 页面。
    let mut page_files = 0usize;
    let mut index_rows = 0usize;
    if let Ok(entries) = fs::read_dir(projects_dir) {
        for entry in entries.flatten() {
            let dir = entry.path();
            if !dir.is_dir() {
                continue;
            }
            let manifest = dir.join("project.json");
            if !manifest.is_file() {
                continue;
            }
            match fs::read_to_string(&manifest)
                .ok()
                .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
            {
                Some(value) => {
                    let id = value.get("id").and_then(|v| v.as_str()).unwrap_or_default();
                    if !id.is_empty() && !known_ids.contains(id) {
                        issue(
                            &mut out,
                            "project",
                            &manifest,
                            "目录里有 project.json，但库里没有对应项目（可能是删除中途崩溃）",
                        );
                    }
                }
                None => issue(&mut out, "project", &manifest, "project.json 无法解析"),
            }

            let pages_dir = dir.join("pages");
            if let Ok(files) = fs::read_dir(&pages_dir) {
                for file in files.flatten() {
                    let path = file.path();
                    if !path
                        .file_name()
                        .is_some_and(|n| n.to_string_lossy().ends_with(".page.json"))
                    {
                        continue;
                    }
                    match crate::services::page_store::read_page_file(&path) {
                        Ok(_) => page_files += 1,
                        Err(e) => issue(&mut out, "page", &path, e.to_string()),
                    }
                }
            }
        }
    }

    // 5) 页面索引：只数数，不重建。少一两条会在下一次打开列表时自愈。
    match SqlitePageIndexRepo(conn).list_all() {
        Ok(rows) => index_rows = rows.len(),
        Err(e) => issue(
            &mut out,
            "index",
            &root.join(".eidon/workspace.db"),
            format!("页面索引读取失败：{e}"),
        ),
    }
    out.pages = page_files;
    if index_rows != page_files {
        issue(
            &mut out,
            "index",
            &root.join(".eidon/workspace.db"),
            format!(
                "页面索引 {index_rows} 条、文件 {page_files} 个，不一致（打开页面列表会自动对齐）"
            ),
        );
    }

    // 6) 对话：只读头行；全局 sessions/ 与每个项目的 sessions/。
    let mut session_dirs = vec![root.join("sessions")];
    if let Ok(entries) = fs::read_dir(projects_dir) {
        for entry in entries.flatten() {
            let dir = entry.path();
            if dir.is_dir() {
                session_dirs.push(dir.join("sessions"));
            }
        }
    }
    for dir in session_dirs {
        let Ok(files) = fs::read_dir(&dir) else {
            continue;
        };
        for file in files.flatten() {
            let path = file.path();
            if !path
                .file_name()
                .is_some_and(|n| n.to_string_lossy().ends_with(".session.jsonl"))
            {
                continue;
            }
            match read_header_line(&path) {
                Ok(Some(line)) => match serde_json::from_str::<serde_json::Value>(&line) {
                    Ok(value) if value.get("t").and_then(|v| v.as_str()) == Some("hdr") => {
                        out.sessions += 1;
                    }
                    Ok(_) => issue(&mut out, "session", &path, "第一行不是 hdr"),
                    Err(e) => issue(&mut out, "session", &path, format!("头行无法解析：{e}")),
                },
                Ok(None) => issue(&mut out, "session", &path, "会话文件是空的"),
                Err(e) => issue(&mut out, "session", &path, format!("会话文件读不出来：{e}")),
            }
        }
    }

    // 7) 数据集：dataset.json / version.json。
    if let Ok(entries) = fs::read_dir(datasets_dir) {
        for entry in entries.flatten() {
            let dir = entry.path();
            if !dir.is_dir() {
                continue;
            }
            let id = dir
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default();
            let dataset_file = dir.join(crate::services::dataset_store::DATASET_FILE);
            if !dataset_file.is_file() {
                issue(&mut out, "dataset", &dataset_file, "缺少 dataset.json");
            } else {
                match read_json(&dataset_file) {
                    Ok(value) => {
                        let file_id = value
                            .get("dataset")
                            .and_then(|v| v.get("id"))
                            .and_then(|v| v.as_str())
                            .unwrap_or_default();
                        if file_id != id {
                            issue(
                                &mut out,
                                "dataset",
                                &dataset_file,
                                format!("dataset.json 里的 id（{file_id}）与目录名不一致"),
                            );
                        }
                        out.datasets += 1;
                    }
                    Err(e) => issue(&mut out, "dataset", &dataset_file, e),
                }
            }
            if let Ok(versions) = fs::read_dir(&dir) {
                for version in versions.flatten() {
                    let version_dir = version.path();
                    if !version_dir.is_dir() {
                        continue;
                    }
                    let version_file = version_dir.join(crate::services::dataset_store::VERSION_FILE);
                    if !version_file.is_file() {
                        continue;
                    }
                    match read_json(&version_file) {
                        Ok(_) => out.versions += 1,
                        Err(e) => issue(&mut out, "dataset", &version_file, e),
                    }
                }
            }
        }
    }

    out
}

fn read_json(path: &Path) -> Result<serde_json::Value, String> {
    let raw = fs::read_to_string(path).map_err(|e| format!("读不出来：{e}"))?;
    serde_json::from_str(&raw).map_err(|e| format!("无法解析：{e}"))
}

fn read_header_line(path: &Path) -> std::io::Result<Option<String>> {
    let file = fs::File::open(path)?;
    let mut reader = BufReader::new(file);
    let mut line = String::new();
    loop {
        line.clear();
        if reader.read_line(&mut line)? == 0 {
            return Ok(None);
        }
        if !line.trim().is_empty() {
            return Ok(Some(line));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::dataset::{CreateDataset, SourceKind};
    use crate::domain::page::CreatePage;
    use crate::domain::project::CreateProject;
    use crate::repo::dataset::{DatasetRepository, SqliteDatasetRepo};
    use crate::services::page::PageService;
    use crate::services::project::ProjectService;
    use crate::services::session_store;
    use crate::services::workspace;
    use serde_json::json;
    use tempfile::TempDir;

    struct Ctx {
        conn: Connection,
        info: WorkspaceInfo,
        root: std::path::PathBuf,
        /// 只为保活临时目录（字段名带下划线：测试里不直接读）。
        _dir: TempDir,
    }

    fn ctx() -> Ctx {
        let dir = TempDir::new().unwrap();
        let root = dir.path().join("ws");
        let info = workspace::create_at(&root, "自检工作区", None).unwrap();
        let conn = crate::db::open(std::path::Path::new(&info.db_path)).unwrap();
        Ctx {
            conn,
            info,
            root,
            _dir: dir,
        }
    }

    fn seed_project(ctx: &Ctx, name: &str) -> String {
        ProjectService::new(
            &ctx.conn,
            std::path::Path::new(&ctx.info.projects_dir),
            ctx.root.join(".eidon").join("trash"),
        )
        .create(CreateProject {
            name: name.into(),
            description: String::new(),
        })
        .unwrap()
        .id
    }

    fn seed_page(ctx: &Ctx, project_id: &str) -> String {
        PageService::new(
            &ctx.conn,
            std::path::Path::new(&ctx.info.projects_dir),
            ctx.root.join(".eidon").join("trash"),
        )
        .create(CreatePage {
            project_id: project_id.into(),
            name: Some("首页".into()),
        })
        .unwrap()
        .id
    }

    fn seed_dataset(ctx: &Ctx) -> String {
        let dataset = SqliteDatasetRepo(&ctx.conn)
            .create(CreateDataset {
                name: "订单".into(),
                source_kind: SourceKind::File,
            })
            .unwrap();
        crate::services::dataset_store::sync_dataset(
            &ctx.conn,
            std::path::Path::new(&ctx.info.datasets_dir),
            &dataset.id,
        )
        .unwrap();
        dataset.id
    }

    #[test]
    fn a_healthy_workspace_reports_zero_issues() {
        let ctx = ctx();
        let pid = seed_project(&ctx, "P");
        seed_page(&ctx, &pid);
        session_store::save(
            &ctx.root,
            "s1",
            "对话",
            Some(&pid),
            &[json!({ "role": "user", "content": "hi" })],
            None,
            None,
            None,
            None,
            1,
        )
        .unwrap();
        seed_dataset(&ctx);

        let health = check(&ctx.conn, &ctx.info);
        assert!(health.issues.is_empty(), "{:?}", health.issues);
        assert_eq!(health.projects, 1);
        assert_eq!(health.pages, 1);
        assert_eq!(health.sessions, 1);
        assert_eq!(health.datasets, 1);
        assert!(!health.issues_truncated);
    }

    #[test]
    fn broken_page_and_session_files_are_reported_not_fatal() {
        let ctx = ctx();
        let pid = seed_project(&ctx, "P");
        let page_id = seed_page(&ctx, &pid);

        // 把一个页面文件改坏、再塞一个空对话。
        let page_path = crate::services::page_store::page_path(
            std::path::Path::new(&ctx.info.projects_dir),
            &pid,
            &crate::services::page_store::file_name_for("首页", &page_id),
        );
        std::fs::write(&page_path, "{not json").unwrap();
        let project_dir = crate::services::project_paths::find_existing(
            std::path::Path::new(&ctx.info.projects_dir),
            &pid,
        )
        .unwrap();
        let sessions = project_dir.join("sessions");
        std::fs::create_dir_all(&sessions).unwrap();
        std::fs::write(sessions.join("空--abcd1234.session.jsonl"), "").unwrap();

        let health = check(&ctx.conn, &ctx.info);
        assert!(health.issues.iter().any(|i| i.kind == "page"), "{:?}", health.issues);
        assert!(
            health.issues.iter().any(|i| i.kind == "session"),
            "{:?}",
            health.issues
        );
        // 坏页面不计入"可读页面数"。
        assert_eq!(health.pages, 0);
    }

    #[test]
    fn missing_project_directory_and_stale_index_are_reported() {
        let ctx = ctx();
        let pid = seed_project(&ctx, "P");
        let page_id = seed_page(&ctx, &pid);

        // 页面文件被外部删掉：索引还在 → 索引与文件数不一致。
        let page_path = crate::services::page_store::page_path(
            std::path::Path::new(&ctx.info.projects_dir),
            &pid,
            &crate::services::page_store::file_name_for("首页", &page_id),
        );
        std::fs::remove_file(&page_path).unwrap();

        // 项目目录整个消失（库行还在）。
        let project_dir = crate::services::project_paths::find_existing(
            std::path::Path::new(&ctx.info.projects_dir),
            &pid,
        )
        .unwrap();
        std::fs::remove_dir_all(&project_dir).unwrap();

        let health = check(&ctx.conn, &ctx.info);
        assert!(
            health.issues.iter().any(|i| i.kind == "project"),
            "{:?}",
            health.issues
        );
        assert!(
            health.issues.iter().any(|i| i.kind == "index"),
            "{:?}",
            health.issues
        );
        assert_eq!(health.projects, 1);
    }

    #[test]
    fn a_project_directory_without_a_db_row_is_reported() {
        let ctx = ctx();
        let projects_dir = std::path::Path::new(&ctx.info.projects_dir);
        let orphan = projects_dir.join("孤儿--deadbeef");
        std::fs::create_dir_all(&orphan).unwrap();
        std::fs::write(
            orphan.join("project.json"),
            r#"{"id":"deadbeef-0000","name":"孤儿","schema_version":1,"created_at":""}"#,
        )
        .unwrap();

        let health = check(&ctx.conn, &ctx.info);
        assert!(
            health
                .issues
                .iter()
                .any(|i| i.kind == "project" && i.message.contains("没有对应项目")),
            "{:?}",
            health.issues
        );
        // 孤儿目录不该被算成一个项目（项目数按库里的行算）。
        assert_eq!(health.projects, 0);
    }
}
