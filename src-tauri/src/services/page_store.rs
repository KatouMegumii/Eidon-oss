//! 页面的**文件存储**（P2）：一页 = 一个 `.page.json`，文件是真相。
//!
//! ```text
//! <workspace>/projects/<project_id>/
//! ├── project.json
//! ├── pages/
//! │   └── 经营概览--1a2b3c4d.page.json
//! └── assets/                 # 画布图片（节点里存相对路径 assets/<uuid>.<ext>）
//! ```
//!
//! 删页面不直接 rm：整份挪进**工作区回收站**（`<workspace>/.eidon/trash/pages/`，
//! 见 `services::trash`），可以在「设置 → 工作区 → 回收站」里恢复。
//!
//! ## 三条规则
//!
//! 1. **文件是真相**：`page_index`（迁移 053）只是可重建的读缓存。索引丢了 / 文件被外部
//!    改过，`list` 会按目录与 mtime 自愈，不丢内容。
//! 2. **整页原子写**：写临时文件再 rename，绝不让外部编辑器 / 崩溃看到"写了一半的 JSON"。
//! 3. **乐观并发**：文件里的 `revision` 每次保存换一个；保存时带上读到的那个，对不上就是
//!    `AppError::Conflict` —— 宁可让用户重新打开一页，也不静默覆盖外部改动。
//!
//! `created_at` / `updated_at` 仍用 SQLite 的 `datetime('now')` 文本（UTC），
//! 与老的 `canvas_pages` 行、前端的 `relativeTime` 解析口径保持一致。

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use rusqlite::Connection;

use crate::domain::page::{CanvasPage, PageSettings};
use crate::domain::page_file::{PageFile, PageSummary, FILE_EXTENSION, SCHEMA_VERSION};
use crate::domain::page_layout::PageNode;
use crate::error::AppError;
use crate::repo::app_settings::SqliteAppSettingsRepo;
use crate::repo::page::{PageRepository, SqlitePageRepo};
use crate::repo::page_index::{PageIndexRow, SqlitePageIndexRepo};
use crate::repo::page_layout::SqlitePageLayoutRepo;
use crate::repo::project::{ProjectRepository, SqliteProjectRepo};

/// 老库里的页面导出成文件之后写下的标记（存在工作区库 `app_settings` 里）。
/// 有它就不再回头读 `canvas_pages`：用户删掉一页文件之后，不该被老行"复活"。
const EXPORT_FLAG_KEY: &str = "page_files_exported_at";

/// 文件名里那段人类可读部分的长度上限（文件名整体还要加 `--id8.page.json`）。
const MAX_SLUG_CHARS: usize = 40;

pub fn project_root(projects_dir: &Path, project_id: &str) -> PathBuf {
    crate::services::project_paths::resolve(projects_dir, project_id)
}

pub fn pages_dir(projects_dir: &Path, project_id: &str) -> PathBuf {
    project_root(projects_dir, project_id).join("pages")
}

pub fn page_path(projects_dir: &Path, project_id: &str, file_name: &str) -> PathBuf {
    pages_dir(projects_dir, project_id).join(file_name)
}

/// 页面文件名：`<名字 slug>--<id 前 8 位>.page.json`。
///
/// 中文保留（macOS / Windows / Linux 都允许），空白与路径分隔符换成 `-`；
/// 截断按**字符**而不是字节，免得把一个汉字切成半个。真正认身份的是文件里的 `id`，
/// 文件名只是给人看的。
pub fn file_name_for(name: &str, id: &str) -> String {
    let mut slug = String::new();
    let mut last_dash = false;
    let mut chars = 0usize;
    for ch in name.trim().chars() {
        if chars >= MAX_SLUG_CHARS {
            break;
        }
        if ch.is_alphanumeric() || ch == '-' || ch == '_' {
            slug.push(ch);
            last_dash = ch == '-';
            chars += 1;
        } else if !last_dash {
            slug.push('-');
            last_dash = true;
            chars += 1;
        }
    }
    let slug = slug.trim_matches('-');
    let slug = if slug.is_empty() { "page" } else { slug };
    let short: String = id.chars().take(8).collect();
    format!("{slug}--{short}{FILE_EXTENSION}")
}

/// 页面时间戳带**毫秒**（`strftime('%f')`）：文件成了排序依据，同一秒建的两页
/// 只靠 `created_at` 分不出先后；老行 / 导出出来的仍是秒精度，混排仍然正确。
/// 前端 `relativeTime` 认 `YYYY-MM-DD HH:MM:SS.SSS`（它按 ISO 解析）。
fn now_sql(conn: &Connection) -> Result<String, AppError> {
    Ok(
        conn.query_row("SELECT strftime('%Y-%m-%d %H:%M:%f','now')", [], |r| {
            r.get(0)
        })?,
    )
}

fn mtime_ms(meta: &fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn index_row(file: &PageFile, file_name: &str, path: &Path) -> Result<PageIndexRow, AppError> {
    let meta = fs::metadata(path)?;
    Ok(PageIndexRow {
        id: file.id.clone(),
        project_id: file.project_id.clone(),
        name: file.name.clone(),
        file_name: file_name.to_string(),
        created_at: file.created_at.clone(),
        updated_at: file.updated_at.clone(),
        revision: file.revision.clone(),
        size: meta.len() as i64,
        mtime_ms: mtime_ms(&meta),
    })
}

fn write_page_file(path: &Path, file: &PageFile) -> Result<(), AppError> {
    let json = serde_json::to_string_pretty(file)
        .map_err(|e| AppError::Internal(format!("页面文件序列化失败：{e}")))?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    crate::services::workspace::write_atomic(path, &json)
}

pub fn read_page_file(path: &Path) -> Result<PageFile, AppError> {
    let raw = fs::read_to_string(path)?;
    let file: PageFile = serde_json::from_str(&raw).map_err(|e| {
        AppError::Internal(format!(
            "页面文件无法解析（{}）：{e}。它可能被手工改坏了，修好或从备份恢复。",
            path.display()
        ))
    })?;
    if file.schema_version > SCHEMA_VERSION {
        return Err(AppError::InvalidInput(format!(
            "页面文件由更新版本的 Eidon 创建（schema {}，本机支持 {SCHEMA_VERSION}）：{}",
            file.schema_version,
            path.display()
        )));
    }
    Ok(file)
}

pub fn create(
    conn: &Connection,
    projects_dir: &Path,
    project_id: &str,
    name: &str,
) -> Result<PageSummary, AppError> {
    let now = now_sql(conn)?;
    let page = CanvasPage::from_settings(
        uuid::Uuid::new_v4().to_string(),
        project_id.to_string(),
        name.to_string(),
        now.clone(),
        now,
        PageSettings::default(),
    );
    let file = PageFile::new(&page, Vec::new());
    let file_name = file_name_for(&page.name, &page.id);
    let path = page_path(projects_dir, project_id, &file_name);
    write_page_file(&path, &file)?;
    SqlitePageIndexRepo(conn).upsert(&index_row(&file, &file_name, &path)?)?;
    tracing::info!(page_id = %file.id, path = %path.display(), "page file created");
    Ok(file.summary())
}

/// 项目下的页面列表（创建顺序）。**顺带自愈索引**：目录里有新文件 / 文件被删 /
/// 文件被外部改过（mtime 变了）都在这里补上，不需要常驻扫描。
pub fn list(
    conn: &Connection,
    projects_dir: &Path,
    project_id: &str,
) -> Result<Vec<PageSummary>, AppError> {
    reconcile_project(conn, projects_dir, project_id)?;
    let rows = SqlitePageIndexRepo(conn).list_by_project(project_id)?;
    Ok(rows
        .into_iter()
        .map(|row| PageSummary {
            id: row.id,
            project_id: row.project_id,
            name: row.name,
            created_at: row.created_at,
            updated_at: row.updated_at,
        })
        .collect())
}

/// 按 id 找一页：先查索引，miss 再扫目录（并补写索引）。
pub fn lookup(
    conn: &Connection,
    projects_dir: &Path,
    page_id: &str,
) -> Result<Option<(PageFile, PathBuf)>, AppError> {
    let repo = SqlitePageIndexRepo(conn);
    if let Some(row) = repo.get(page_id)? {
        let path = page_path(projects_dir, &row.project_id, &row.file_name);
        if path.exists() {
            // 文件在、但内容读不出来：这是真的坏了，**如实报错**而不是当成"页面不存在"
            // （否则用户看到的是"页面没了"，根本不知道该去修哪个文件）。
            let file = read_page_file(&path)?;
            if file.id == page_id && file.project_id == row.project_id {
                return Ok(Some((file, path)));
            }
            // 文件还在、但已经是别的页面：索引这条不可信，删掉再按目录找。
            repo.delete(page_id)?;
        } else {
            // 文件被外部改名 / 删掉了：索引失效，删掉再按目录找。
            repo.delete(page_id)?;
        }
    }

    for (project_id, file_name, path) in iter_page_files(projects_dir)? {
        let Ok(file) = read_page_file(&path) else {
            tracing::warn!(path = %path.display(), "unreadable page file — skipped");
            continue;
        };
        if file.id == page_id && file.project_id == project_id {
            repo.upsert(&index_row(&file, &file_name, &path)?)?;
            return Ok(Some((file, path)));
        }
    }
    Ok(None)
}

pub fn get(
    conn: &Connection,
    projects_dir: &Path,
    page_id: &str,
) -> Result<Option<(PageFile, PathBuf)>, AppError> {
    lookup(conn, projects_dir, page_id)
}

/// 整页保存。`base_revision` 是编辑器**读到**的那个修订号；对不上就冲突。
pub fn save(
    conn: &Connection,
    projects_dir: &Path,
    page_id: &str,
    settings: PageSettings,
    nodes: Vec<PageNode>,
    base_revision: Option<&str>,
) -> Result<PageFile, AppError> {
    let known = SqlitePageIndexRepo(conn).get(page_id)?.is_some();
    let Some((mut file, path)) = lookup(conn, projects_dir, page_id)? else {
        // 索引里有、文件却没找到：外部把文件删了 / 改名了。对编辑器来说这和"修订号对不上"
        // 是同一类事（我的底稿已失效，别写回去），所以也给 Conflict，前端会提示重新打开。
        if known {
            return Err(AppError::Conflict(format!(
                "页面「{page_id}」的文件已不在磁盘上（可能被外部删除或改名）。已停止保存；请重新打开这一页。"
            )));
        }
        return Err(AppError::NotFound(format!("page {page_id}")));
    };

    if let Some(expected) = base_revision {
        if expected != file.revision {
            return Err(AppError::Conflict(format!(
                "页面「{}」的文件已在外部被修改（磁盘修订号与编辑器里的不一致）。\
                 已停止保存以免覆盖；请重新打开这一页再改。",
                file.name
            )));
        }
    }

    file.schema_version = SCHEMA_VERSION;
    file.settings = settings;
    file.nodes = nodes;
    file.updated_at = now_sql(conn)?;
    file.revision = uuid::Uuid::new_v4().to_string();

    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| file_name_for(&file.name, &file.id));
    write_page_file(&path, &file)?;
    SqlitePageIndexRepo(conn).upsert(&index_row(&file, &file_name, &path)?)?;
    Ok(file)
}

pub fn rename(
    conn: &Connection,
    projects_dir: &Path,
    page_id: &str,
    name: &str,
) -> Result<PageSummary, AppError> {
    let (mut file, old_path) = lookup(conn, projects_dir, page_id)?
        .ok_or_else(|| AppError::NotFound(format!("page {page_id}")))?;

    file.name = name.to_string();
    file.updated_at = now_sql(conn)?;
    file.revision = uuid::Uuid::new_v4().to_string();

    let file_name = file_name_for(&file.name, &file.id);
    let new_path = page_path(projects_dir, &file.project_id, &file_name);
    write_page_file(&new_path, &file)?;
    // 大小写不敏感的文件系统（macOS / Windows）上，只改大小写时两个路径指向同一个文件：
    // 先写再删会把刚写的那份删掉。
    let same_file = new_path == old_path
        || new_path.to_string_lossy().to_lowercase() == old_path.to_string_lossy().to_lowercase();
    if !same_file {
        if let Err(e) = fs::remove_file(&old_path) {
            tracing::warn!(path = %old_path.display(), error = %e, "old page file could not be removed");
        }
    }
    SqlitePageIndexRepo(conn).upsert(&index_row(&file, &file_name, &new_path)?)?;
    Ok(file.summary())
}

/// 删页面：整份文件挪进**工作区回收站**（不直接 rm —— 产物文件删错了要能捞回来）。
pub fn delete(
    conn: &Connection,
    projects_dir: &Path,
    trash_root: &Path,
    page_id: &str,
) -> Result<(), AppError> {
    let (file, path) = lookup(conn, projects_dir, page_id)?
        .ok_or_else(|| AppError::NotFound(format!("page {page_id}")))?;
    let project_name = SqliteProjectRepo(conn)
        .get(&file.project_id)?
        .map(|p| p.name);
    crate::services::trash::put_page(trash_root, &file, &path, project_name.as_deref())?;
    // 索引是缓存：删失败也只记日志，下一次 list 会按文件对账。
    if let Err(e) = SqlitePageIndexRepo(conn).delete(page_id) {
        tracing::warn!(page_id = %page_id, error = %e, "page index delete failed after trash move");
    }
    tracing::info!(page_id = %page_id, "page deleted (moved to trash)");
    Ok(())
}

/// 从回收站恢复一页：把 payload 搬回项目的 `pages/`，再补索引。
pub fn restore_page(
    conn: &Connection,
    projects_dir: &Path,
    payload: &Path,
    file_name: &str,
) -> Result<PageSummary, AppError> {
    if file_name.contains('/') || file_name.contains('\\') || !file_name.ends_with(FILE_EXTENSION) {
        return Err(AppError::InvalidInput(format!(
            "不认识的页面文件名：{file_name}"
        )));
    }
    let file = read_page_file(payload)?;
    if crate::services::project_paths::find_existing(projects_dir, &file.project_id).is_none() {
        return Err(AppError::NotFound(
            "原来的项目已经不存在了：先恢复项目，再恢复它下面的页面".into(),
        ));
    }
    let target = page_path(projects_dir, &file.project_id, file_name);
    if target.exists() {
        return Err(AppError::Conflict(format!(
            "页面文件已存在，拒绝覆盖：{}",
            target.display()
        )));
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    if fs::rename(payload, &target).is_err() {
        fs::copy(payload, &target)?;
        fs::remove_file(payload)?;
    }
    let meta = fs::metadata(&target)?;
    SqlitePageIndexRepo(conn).upsert(&PageIndexRow {
        id: file.id.clone(),
        project_id: file.project_id.clone(),
        name: file.name.clone(),
        file_name: file_name.to_string(),
        created_at: file.created_at.clone(),
        updated_at: file.updated_at.clone(),
        revision: file.revision.clone(),
        size: meta.len() as i64,
        mtime_ms: mtime_ms(&meta),
    })?;
    Ok(file.summary())
}

pub fn reveal_path(
    conn: &Connection,
    projects_dir: &Path,
    page_id: &str,
) -> Result<PathBuf, AppError> {
    lookup(conn, projects_dir, page_id)?
        .map(|(_, path)| path)
        .ok_or_else(|| AppError::NotFound(format!("page {page_id}")))
}

pub fn exists(conn: &Connection, projects_dir: &Path, page_id: &str) -> Result<bool, AppError> {
    Ok(lookup(conn, projects_dir, page_id)?.is_some())
}

/// 把老库（`canvas_pages` + `canvas_nodes`）里的页面导出成文件，**只做一次**。
///
/// 幂等：中途失败不会写标记，下次启动会补写缺的文件；已有文件不覆盖。
/// 导出完把 `page_index` 整表重建一遍，索引从此跟着文件走。
pub fn ensure_legacy_exported(conn: &Connection, projects_dir: &Path) -> Result<(), AppError> {
    if SqliteAppSettingsRepo(conn).get(EXPORT_FLAG_KEY)?.is_some() {
        return Ok(());
    }

    let pages = SqlitePageRepo(conn).list_all()?;
    let mut exported = 0usize;
    for page in &pages {
        let nodes = SqlitePageLayoutRepo(conn).list_nodes(&page.id)?;
        let file = PageFile::new(page, nodes);
        let file_name = file_name_for(&page.name, &page.id);
        let path = page_path(projects_dir, &page.project_id, &file_name);
        if path.exists() {
            continue;
        }
        write_page_file(&path, &file)?;
        exported += 1;
    }

    let stamp = now_sql(conn)?;
    SqliteAppSettingsRepo(conn).set(EXPORT_FLAG_KEY, &format!("\"{stamp}\""))?;
    rebuild_index(conn, projects_dir)?;
    tracing::info!(
        pages = pages.len(),
        exported,
        "legacy pages exported to files"
    );
    Ok(())
}

/// 整表重建（启动迁移 / 手工修复用）。索引是缓存，清掉重扫不会丢内容。
pub fn rebuild_index(conn: &Connection, projects_dir: &Path) -> Result<(), AppError> {
    SqlitePageIndexRepo(conn).clear()?;
    let mut project_ids: BTreeSet<String> = BTreeSet::new();
    if let Ok(entries) = fs::read_dir(projects_dir) {
        for entry in entries.flatten() {
            if entry.path().is_dir() {
                project_ids.insert(entry.file_name().to_string_lossy().to_string());
            }
        }
    }
    for project_id in project_ids {
        reconcile_project(conn, projects_dir, &project_id)?;
    }
    Ok(())
}

/// 让一个项目的索引与目录一致（恢复 / 修复入口）。
pub fn reindex_project(
    conn: &Connection,
    projects_dir: &Path,
    project_id: &str,
) -> Result<(), AppError> {
    reconcile_project(conn, projects_dir, project_id)
}

/// 让一个项目的索引与目录一致：新增文件补上、删掉的文件清掉、mtime 变了的重读。
fn reconcile_project(
    conn: &Connection,
    projects_dir: &Path,
    project_id: &str,
) -> Result<(), AppError> {
    let repo = SqlitePageIndexRepo(conn);
    let existing: BTreeMap<String, PageIndexRow> = repo
        .list_by_project(project_id)?
        .into_iter()
        .map(|row| (row.file_name.clone(), row))
        .collect();

    let dir = pages_dir(projects_dir, project_id);
    let mut files: BTreeSet<String> = BTreeSet::new();
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.ends_with(FILE_EXTENSION) {
                files.insert(name);
            }
        }
    }

    // 文件没了 → 索引行也删掉。
    for (file_name, row) in &existing {
        if !files.contains(file_name) {
            repo.delete(&row.id)?;
        }
    }

    for file_name in files {
        let path = dir.join(&file_name);
        let Ok(meta) = fs::metadata(&path) else {
            continue;
        };
        if let Some(row) = existing.get(&file_name) {
            if row.mtime_ms == mtime_ms(&meta) && row.size == meta.len() as i64 {
                continue;
            }
        }
        match read_page_file(&path) {
            Ok(file) if file.project_id == project_id => {
                repo.upsert(&index_row(&file, &file_name, &path)?)?;
            }
            Ok(_) => {
                tracing::warn!(path = %path.display(), "page file belongs to another project — ignored");
            }
            Err(e) => {
                tracing::warn!(path = %path.display(), error = %e, "unreadable page file — not indexed");
                if let Some(row) = existing.get(&file_name) {
                    repo.delete(&row.id)?;
                }
            }
        }
    }
    Ok(())
}

/// 遍历 `<projects>/*/pages/*.page.json`。
fn iter_page_files(projects_dir: &Path) -> Result<Vec<(String, String, PathBuf)>, AppError> {
    let mut out = Vec::new();
    let Ok(projects) = fs::read_dir(projects_dir) else {
        return Ok(out);
    };
    for project in projects.flatten() {
        if !project.path().is_dir() {
            continue;
        }
        let project_id = project.file_name().to_string_lossy().to_string();
        let Ok(entries) = fs::read_dir(pages_dir(projects_dir, &project_id)) else {
            continue;
        };
        for entry in entries.flatten() {
            let file_name = entry.file_name().to_string_lossy().to_string();
            if file_name.ends_with(FILE_EXTENSION) {
                out.push((project_id.clone(), file_name, entry.path()));
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;
    use crate::db::migrations::tests::in_memory;
    use crate::domain::page::PageSettings;
    use crate::domain::project::CreateProject;
    use crate::repo::page::PageRepository;
    use crate::repo::project::{ProjectRepository, SqliteProjectRepo};
    use tempfile::TempDir;

    fn setup() -> (Connection, TempDir, String) {
        let mut conn = in_memory();
        migrations::run(&mut conn).unwrap();
        let dir = TempDir::new().unwrap();
        let project_id = SqliteProjectRepo(&conn)
            .create(CreateProject {
                name: "P".into(),
                description: String::new(),
            })
            .unwrap()
            .id;
        (conn, dir, project_id)
    }

    fn create_page(
        conn: &Connection,
        projects_dir: &Path,
        project_id: &str,
        name: &str,
    ) -> PageFile {
        let summary = create(conn, projects_dir, project_id, name).unwrap();
        let (file, _) = lookup(conn, projects_dir, &summary.id).unwrap().unwrap();
        file
    }

    #[test]
    fn file_name_is_readable_and_carries_the_id() {
        let name = file_name_for("经营 概览/一号", "abcdef123456");
        assert_eq!(name, "经营-概览-一号--abcdef12.page.json");
        // 全是非法字符时兜底成 page
        assert_eq!(
            file_name_for("///", "abcdef123456"),
            "page--abcdef12.page.json"
        );
        // 超长名按字符截断，不切半个汉字
        let long = file_name_for(&"长".repeat(100), "abcdef123456");
        assert!(long.starts_with(&"长".repeat(40)));
    }

    #[test]
    fn create_writes_a_real_file_with_design_defaults() {
        let (conn, dir, pid) = setup();
        let file = create_page(&conn, dir.path(), &pid, "经营概览");

        let path = page_path(dir.path(), &pid, &file_name_for(&file.name, &file.id));
        assert!(path.exists(), "文件要真的落盘");
        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(raw.contains("\"schema_version\": 1"), "{raw}");
        assert!(raw.contains("\"width\": 1200"), "{raw}");
        assert!(raw.contains("\"height\": 840"), "{raw}");
        assert!(raw.contains("\"nodes\": []"), "{raw}");
        assert!(!file.revision.is_empty());

        // 索引也写上了（列表不必解析文件）
        let row = SqlitePageIndexRepo(&conn).get(&file.id).unwrap().unwrap();
        assert_eq!(row.name, "经营概览");
        assert!(row.size > 0);
        assert!(row.mtime_ms > 0);
    }

    #[test]
    fn save_bumps_revision_and_rejects_a_stale_one() {
        let (conn, dir, pid) = setup();
        let file = create_page(&conn, dir.path(), &pid, "页");
        let settings = PageSettings {
            width: 1400,
            ..PageSettings::default()
        };
        let saved = save(
            &conn,
            dir.path(),
            &file.id,
            settings.clone(),
            Vec::new(),
            Some(&file.revision),
        )
        .unwrap();
        assert_ne!(saved.revision, file.revision);

        // 用旧修订号再存 → 冲突，文件内容不动
        let stale = PageSettings {
            width: 1600,
            ..settings.clone()
        };
        let err = save(
            &conn,
            dir.path(),
            &file.id,
            stale,
            Vec::new(),
            Some(&file.revision),
        )
        .unwrap_err();
        assert!(matches!(err, AppError::Conflict(_)), "got {err:?}");
        let (current, _) = lookup(&conn, dir.path(), &file.id).unwrap().unwrap();
        assert_eq!(current.settings.width, 1400);

        // 不带修订号 = 强制写（迁移 / 脚本）
        let forced = save(&conn, dir.path(), &file.id, settings, Vec::new(), None).unwrap();
        assert_ne!(forced.revision, saved.revision);
    }

    #[test]
    fn list_recovers_when_the_index_is_lost_or_stale() {
        let (conn, dir, pid) = setup();
        let a = create_page(&conn, dir.path(), &pid, "第一张");
        create_page(&conn, dir.path(), &pid, "第二张");

        // 索引整个丢了 → 按目录重建，顺序仍是创建顺序
        SqlitePageIndexRepo(&conn).clear().unwrap();
        let pages = list(&conn, dir.path(), &pid).unwrap();
        assert_eq!(pages.len(), 2);
        assert_eq!(pages[0].name, "第一张");

        // 外部删掉一个文件 → 列表跟着少一个
        let path = page_path(dir.path(), &pid, &file_name_for(&a.name, &a.id));
        std::fs::remove_file(path).unwrap();
        let pages = list(&conn, dir.path(), &pid).unwrap();
        assert_eq!(pages.len(), 1);
        assert_eq!(pages[0].name, "第二张");
    }

    /// 外部把文件删掉之后再保存：不能当成"成功"，也不能报一句看不懂的 NotFound。
    #[test]
    fn saving_after_external_delete_is_a_conflict() {
        let (conn, dir, pid) = setup();
        let file = create_page(&conn, dir.path(), &pid, "被删的");
        let path = page_path(dir.path(), &pid, &file_name_for(&file.name, &file.id));
        std::fs::remove_file(path).unwrap();

        let err = save(
            &conn,
            dir.path(),
            &file.id,
            PageSettings::default(),
            Vec::new(),
            Some(&file.revision),
        )
        .unwrap_err();
        assert!(matches!(err, AppError::Conflict(_)), "got {err:?}");
    }

    #[test]
    fn delete_moves_the_file_into_trash() {
        let (conn, dir, pid) = setup();
        let file = create_page(&conn, dir.path(), &pid, "要删的");
        let path = page_path(dir.path(), &pid, &file_name_for(&file.name, &file.id));
        delete(&conn, dir.path(), &dir.path().join("trash"), &file.id).unwrap();
        assert!(!path.exists());
        let trash = dir.path().join("trash").join("pages");
        let entries: Vec<_> = std::fs::read_dir(&trash).unwrap().flatten().collect();
        assert_eq!(entries.len(), 1);
        assert!(entries[0].path().join("entry.json").exists());
        assert!(entries[0].path().join("payload.page.json").exists());
        assert!(lookup(&conn, dir.path(), &file.id).unwrap().is_none());
    }

    /// 老库里的页面只在**第一次**导出；用户后来删掉文件，不会被老行复活。
    #[test]
    fn legacy_pages_are_exported_exactly_once() {
        let (conn, dir, pid) = setup();
        let page = SqlitePageRepo(&conn).create(&pid, "旧页面").unwrap();
        SqlitePageLayoutRepo(&conn)
            .replace_layout(
                &page.id,
                &PageSettings::default(),
                &[crate::domain::page_layout::PageNode {
                    id: "n1".into(),
                    kind: crate::domain::page_layout::NodeKind::Text,
                    props: serde_json::json!({
                        "text": "旧内容", "size": 14, "weight": 400,
                        "color": "#1d1d1f", "align": "left"
                    }),
                    name: None,
                    x: 24.0,
                    y: 24.0,
                    w: 200.0,
                    h: 80.0,
                    hidden: false,
                    locked: false,
                    group_id: None,
                    fill: None,
                }],
            )
            .unwrap();

        ensure_legacy_exported(&conn, dir.path()).unwrap();
        let pages = list(&conn, dir.path(), &pid).unwrap();
        assert_eq!(pages.len(), 1);
        assert_eq!(pages[0].name, "旧页面");
        let (exported, path) = lookup(&conn, dir.path(), &pages[0].id).unwrap().unwrap();
        assert_eq!(exported.nodes.len(), 1);

        // 删掉文件 + 再跑一次：标记已写，不该从老行重新导出
        std::fs::remove_file(path).unwrap();
        ensure_legacy_exported(&conn, dir.path()).unwrap();
        assert!(list(&conn, dir.path(), &pid).unwrap().is_empty());
    }
}
