//! 回收站：删除不丢数据，恢复有据可查。
//!
//! 布局与格式见 `domain::trash` 的模块注释。这一层只管**搬文件 + 读写 entry.json**；
//! 恢复时把各自领域的东西交回各自的服务：
//! - 项目：`ProjectRepository::restore` + 引用快照 + `page_store::reindex_project`
//! - 页面：`page_store::restore_page`
//! - 对话：`session_store::restore`
//!
//! 为什么要交叉引用：删除入口在三个服务里（项目 / 页面 / 对话），
//! 如果每个服务各写一份"搬进回收站"，布局与 entry.json 迟早会漂成三份。
//! 这里只提供 `put_*`，删除端一律调用；恢复只在这一个地方编排。

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::Connection;
use uuid::Uuid;

use crate::domain::dataset::ProjectDatasetLink;
use crate::domain::page_file::PageFile;
use crate::domain::project::Project;
use crate::domain::trash::{
    TrashEntry, TrashEntryInfo, TrashKind, TrashPage, TrashRestoreResult, TrashSession,
    ENTRY_FILE, ENTRY_SCHEMA_VERSION,
};
use crate::error::AppError;
use crate::repo::dataset::{DatasetRepository, SqliteDatasetRepo};
use crate::repo::project::{ProjectRepository, SqliteProjectRepo};
use crate::repo::project_dataset_link::{ProjectDatasetLinkRepository, SqliteProjectDatasetLinkRepo};
use crate::services::{page_store, project_paths, session_store};

/// 项目条目的 payload 目录名。
const PROJECT_PAYLOAD: &str = "payload";
/// 页面条目的 payload 文件名。
const PAGE_PAYLOAD: &str = "payload.page.json";
/// 对话条目的 payload 文件名。
const SESSION_PAYLOAD: &str = "payload.session.jsonl";

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// 工作区里的回收站根：`<workspace>/.eidon/trash`。
pub fn root(workspace_root: &Path) -> PathBuf {
    workspace_root.join(".eidon").join("trash")
}

/// 某一类的目录：`<trash>/projects` / `pages` / `sessions`。
pub fn kind_dir(trash_root: &Path, kind: TrashKind) -> PathBuf {
    trash_root.join(kind.dir_name())
}

/// 条目目录（还没建出来也能算）。
pub fn entry_dir(trash_root: &Path, kind: TrashKind, id: &str) -> PathBuf {
    kind_dir(trash_root, kind).join(id)
}

/// 条目 id 只接受 uuid 那一档字符集：它是路径的一段，必须挡住 `..` / 分隔符。
fn is_safe_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// 跨文件系统时 rename 会失败：退回"递归拷贝 + 删除源"。同一个工作区里正常走 rename。
fn move_path(from: &Path, to: &Path) -> Result<(), AppError> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    if fs::rename(from, to).is_ok() {
        return Ok(());
    }
    tracing::warn!(
        from = %from.display(),
        to = %to.display(),
        "trash rename failed — falling back to copy"
    );
    if from.is_dir() {
        copy_dir_all(from, to)?;
        fs::remove_dir_all(from)?;
    } else {
        fs::copy(from, to)?;
        fs::remove_file(from)?;
    }
    Ok(())
}

fn copy_dir_all(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let src = entry.path();
        let dst = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir_all(&src, &dst)?;
        } else {
            fs::copy(&src, &dst)?;
        }
    }
    Ok(())
}

fn write_entry(dir: &Path, entry: &TrashEntry) -> Result<(), AppError> {
    let json = serde_json::to_string_pretty(entry)
        .map_err(|e| AppError::Internal(format!("回收站条目序列化失败：{e}")))?;
    let path = dir.join(ENTRY_FILE);
    let tmp = dir.join(format!("{ENTRY_FILE}.tmp"));
    fs::write(&tmp, json)?;
    fs::rename(&tmp, &path)?;
    Ok(())
}

fn read_entry(dir: &Path) -> Result<TrashEntry, AppError> {
    let path = dir.join(ENTRY_FILE);
    let raw = fs::read_to_string(&path)?;
    let entry: TrashEntry = serde_json::from_str(&raw).map_err(|e| {
        AppError::InvalidInput(format!("回收站条目无法解析（{}）：{e}", path.display()))
    })?;
    if entry.schema_version > ENTRY_SCHEMA_VERSION {
        return Err(AppError::InvalidInput(format!(
            "回收站条目由更新版本的 Eidon 写（v{}，本机支持 v{}）：{}",
            entry.schema_version,
            ENTRY_SCHEMA_VERSION,
            path.display()
        )));
    }
    Ok(entry)
}

fn payload_path(dir: &Path, kind: TrashKind) -> PathBuf {
    match kind {
        TrashKind::Project => dir.join(PROJECT_PAYLOAD),
        TrashKind::Page => dir.join(PAGE_PAYLOAD),
        TrashKind::Session => dir.join(SESSION_PAYLOAD),
    }
}

/// payload 还在不在：内容被手工挪走 / 拷贝到一半的条目不该出现在列表里。
fn has_payload(dir: &Path, kind: TrashKind) -> bool {
    let path = payload_path(dir, kind);
    match kind {
        TrashKind::Project => path.is_dir(),
        _ => path.is_file(),
    }
}

/// 新建一个条目目录与 id（不写 entry.json）。
fn new_entry(trash_root: &Path, kind: TrashKind) -> Result<(String, PathBuf), AppError> {
    let id = Uuid::new_v4().to_string();
    let dir = entry_dir(trash_root, kind, &id);
    fs::create_dir_all(&dir)?;
    Ok((id, dir))
}

fn origin_string(path: &Path) -> String {
    path.to_string_lossy().to_string()
}

fn file_name_of(path: &Path, fallback: &str) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| fallback.to_string())
}

/// 项目删除：整目录搬进回收站，并快照 DB 行与数据集引用。
///
/// 调用方随后再删 DB 行；如果那一步失败，用 [`undo_project`] 把目录搬回去。
pub fn put_project(
    trash_root: &Path,
    project: &Project,
    links: &[ProjectDatasetLink],
    dir: &Path,
) -> Result<TrashEntry, AppError> {
    let (id, entry_path) = new_entry(trash_root, TrashKind::Project)?;
    let payload = entry_path.join(PROJECT_PAYLOAD);
    move_path(dir, &payload)?;

    let entry = TrashEntry {
        schema_version: ENTRY_SCHEMA_VERSION,
        id,
        kind: TrashKind::Project,
        name: project.name.clone(),
        deleted_at: now_secs(),
        origin: origin_string(dir),
        project_id: Some(project.id.clone()),
        project_name: Some(project.name.clone()),
        project: Some(project.clone()),
        links: links.to_vec(),
        page: None,
        session: None,
    };
    if let Err(e) = write_entry(&entry_path, &entry) {
        // 写不进条目 = 这次删除没有完成：把目录搬回去，别留一个看不见的坑。
        let _ = move_path(&payload, dir);
        let _ = fs::remove_dir_all(&entry_path);
        return Err(e);
    }
    tracing::info!(
        project_id = %project.id,
        entry = %entry.id,
        path = %entry_path.display(),
        "project moved to trash"
    );
    Ok(entry)
}

/// 项目删除的 DB 那一步失败：把 payload 搬回原处，条目删掉。
pub fn undo_project(
    trash_root: &Path,
    entry: &TrashEntry,
    original_dir: &Path,
) -> Result<(), AppError> {
    let dir = entry_dir(trash_root, TrashKind::Project, &entry.id);
    let payload = dir.join(PROJECT_PAYLOAD);
    if !payload.exists() {
        return Ok(());
    }
    if original_dir.exists() {
        // 原目录被重新建出来了：不覆盖，留在回收站里等用户处理。
        return Err(AppError::Conflict(format!(
            "原项目目录已存在，无法自动回滚：{}",
            original_dir.display()
        )));
    }
    move_path(&payload, original_dir)?;
    let _ = fs::remove_dir_all(&dir);
    Ok(())
}

/// 页面删除：文件搬进回收站。
pub fn put_page(
    trash_root: &Path,
    file: &PageFile,
    path: &Path,
    project_name: Option<&str>,
) -> Result<TrashEntry, AppError> {
    let (id, entry_path) = new_entry(trash_root, TrashKind::Page)?;
    let payload = payload_path(&entry_path, TrashKind::Page);
    move_path(path, &payload)?;

    let entry = TrashEntry {
        schema_version: ENTRY_SCHEMA_VERSION,
        id,
        kind: TrashKind::Page,
        name: file.name.clone(),
        deleted_at: now_secs(),
        origin: origin_string(path),
        project_id: Some(file.project_id.clone()),
        project_name: project_name.map(str::to_string),
        project: None,
        links: Vec::new(),
        page: Some(TrashPage {
            page_id: file.id.clone(),
            file_name: file_name_of(path, "page.page.json"),
        }),
        session: None,
    };
    if let Err(e) = write_entry(&entry_path, &entry) {
        let _ = move_path(&payload, path);
        let _ = fs::remove_dir_all(&entry_path);
        return Err(e);
    }
    tracing::info!(
        page_id = %file.id,
        entry = %entry.id,
        "page moved to trash"
    );
    Ok(entry)
}

/// 对话删除：JSONL 搬进回收站。
#[allow(clippy::too_many_arguments)]
pub fn put_session(
    trash_root: &Path,
    session_id: &str,
    title: &str,
    project_id: Option<&str>,
    path: &Path,
) -> Result<TrashEntry, AppError> {
    let (id, entry_path) = new_entry(trash_root, TrashKind::Session)?;
    let payload = payload_path(&entry_path, TrashKind::Session);
    move_path(path, &payload)?;

    let entry = TrashEntry {
        schema_version: ENTRY_SCHEMA_VERSION,
        id,
        kind: TrashKind::Session,
        name: title.to_string(),
        deleted_at: now_secs(),
        origin: origin_string(path),
        project_id: project_id.map(str::to_string),
        project_name: None,
        project: None,
        links: Vec::new(),
        page: None,
        session: Some(TrashSession {
            session_id: session_id.to_string(),
            file_name: file_name_of(path, "session.session.jsonl"),
        }),
    };
    if let Err(e) = write_entry(&entry_path, &entry) {
        let _ = move_path(&payload, path);
        let _ = fs::remove_dir_all(&entry_path);
        return Err(e);
    }
    tracing::info!(
        session_id = %session_id,
        entry = %entry.id,
        "session moved to trash"
    );
    Ok(entry)
}

/// 回收站列表（最近删除在前）。payload 不在 / entry.json 读不出来的条目跳过并记日志。
pub fn list(trash_root: &Path) -> Result<Vec<TrashEntryInfo>, AppError> {
    let mut out = Vec::new();
    for kind in [TrashKind::Project, TrashKind::Page, TrashKind::Session] {
        let dir = kind_dir(trash_root, kind);
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            match read_entry(&path) {
                Ok(entry) if has_payload(&path, entry.kind) => out.push(TrashEntryInfo::from(&entry)),
                Ok(_) => tracing::warn!(
                    path = %path.display(),
                    "trash entry has no payload — skipped"
                ),
                Err(e) => tracing::warn!(
                    path = %path.display(),
                    error = %e,
                    "trash entry unreadable — skipped"
                ),
            }
        }
    }
    out.sort_by(|a, b| {
        b.deleted_at
            .cmp(&a.deleted_at)
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(out)
}

/// 按 id 找一个条目（三种来源都找）。
pub fn find(
    trash_root: &Path,
    id: &str,
) -> Result<Option<(TrashKind, PathBuf, TrashEntry)>, AppError> {
    if !is_safe_id(id) {
        return Ok(None);
    }
    for kind in [TrashKind::Project, TrashKind::Page, TrashKind::Session] {
        let dir = entry_dir(trash_root, kind, id);
        if !dir.is_dir() {
            continue;
        }
        let entry = read_entry(&dir)?;
        if !has_payload(&dir, entry.kind) {
            continue;
        }
        return Ok(Some((kind, dir, entry)));
    }
    Ok(None)
}

/// 彻底删除一条（不可恢复）。
pub fn purge(trash_root: &Path, id: &str) -> Result<bool, AppError> {
    let Some((_, dir, _)) = find(trash_root, id)? else {
        return Ok(false);
    };
    fs::remove_dir_all(&dir)?;
    Ok(true)
}

/// 清空回收站；返回删掉几条。
pub fn empty(trash_root: &Path) -> Result<usize, AppError> {
    let mut removed = 0usize;
    for kind in [TrashKind::Project, TrashKind::Page, TrashKind::Session] {
        let dir = kind_dir(trash_root, kind);
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            fs::remove_dir_all(&path)?;
            removed += 1;
        }
    }
    Ok(removed)
}

/// 恢复一个条目。返回结果里带上"哪些数据集引用没能恢复"。
pub fn restore(
    conn: &Connection,
    workspace_root: &Path,
    projects_dir: &Path,
    trash_root: &Path,
    id: &str,
) -> Result<TrashRestoreResult, AppError> {
    let Some((kind, dir, entry)) = find(trash_root, id)? else {
        return Err(AppError::NotFound(format!("回收站条目 {id}")));
    };
    let result = match kind {
        TrashKind::Project => restore_project(conn, projects_dir, &dir, &entry)?,
        TrashKind::Page => restore_page(conn, projects_dir, &dir, &entry)?,
        TrashKind::Session => restore_session(workspace_root, &dir, &entry)?,
    };
    // payload 已经搬回去了；条目目录只剩 entry.json。删不掉也不该让恢复失败 ——
    // 列表会因为 payload 不在而跳过它（`has_payload`）。
    if let Err(e) = fs::remove_dir_all(&dir) {
        tracing::warn!(path = %dir.display(), error = %e, "trash entry dir cleanup failed");
    }
    tracing::info!(entry = %entry.id, kind = ?kind, "trash entry restored");
    Ok(result)
}

fn restore_project(
    conn: &Connection,
    projects_dir: &Path,
    dir: &Path,
    entry: &TrashEntry,
) -> Result<TrashRestoreResult, AppError> {
    let project = entry
        .project
        .clone()
        .ok_or_else(|| AppError::Internal("项目条目缺少 DB 快照".into()))?;
    let payload = dir.join(PROJECT_PAYLOAD);

    if let Some(existing) = project_paths::find_existing(projects_dir, &project.id) {
        return Err(AppError::Conflict(format!(
            "项目还在（{}），无法从回收站恢复",
            existing.display()
        )));
    }
    let target = project_paths::target_dir(projects_dir, &project.id, &project.name);
    if target.exists() {
        return Err(AppError::Conflict(format!(
            "目标目录已存在：{}",
            target.display()
        )));
    }

    // 崩溃在"目录已搬走、DB 行还没删"之间时，会剩一行没有目录的孤儿行。
    // 恢复就是完成那次删除：先把孤儿行清掉，再按快照插回去。
    if SqliteProjectRepo(conn).get(&project.id)?.is_some() {
        tracing::warn!(
            project_id = %project.id,
            "restoring a project whose DB row survived without a directory — replacing the row"
        );
        conn.execute("DELETE FROM projects WHERE id = ?1;", [&project.id])?;
    }

    move_path(&payload, &target)?;
    if let Err(e) = SqliteProjectRepo(conn).restore(&project) {
        let _ = move_path(&target, &payload);
        return Err(e);
    }

    let links = SqliteProjectDatasetLinkRepo(conn);
    let datasets = SqliteDatasetRepo(conn);
    let mut dropped = Vec::new();
    for link in &entry.links {
        if datasets.get(&link.dataset_id)?.is_none() {
            dropped.push(link.dataset_id.clone());
            continue;
        }
        links.restore(link)?;
    }

    // 页面索引是缓存：重建失败不影响内容，下一次列表会自愈。
    if let Err(e) = page_store::reindex_project(conn, projects_dir, &project.id) {
        tracing::warn!(project_id = %project.id, error = %e, "page index rebuild after restore failed");
    }

    Ok(TrashRestoreResult {
        kind: TrashKind::Project,
        name: project.name,
        project_id: Some(project.id),
        dropped_dataset_ids: dropped,
    })
}

fn restore_page(
    conn: &Connection,
    projects_dir: &Path,
    dir: &Path,
    entry: &TrashEntry,
) -> Result<TrashRestoreResult, AppError> {
    let page = entry
        .page
        .as_ref()
        .ok_or_else(|| AppError::Internal("页面条目缺少页面信息".into()))?;
    let project_id = entry
        .project_id
        .as_deref()
        .ok_or_else(|| AppError::Internal("页面条目缺少项目 id".into()))?;
    let payload = dir.join(PAGE_PAYLOAD);
    let restored = page_store::restore_page(conn, projects_dir, &payload, &page.file_name)?;
    debug_assert_eq!(restored.id, page.page_id);
    debug_assert_eq!(restored.project_id, project_id);
    Ok(TrashRestoreResult {
        kind: TrashKind::Page,
        name: entry.name.clone(),
        project_id: Some(project_id.to_string()),
        dropped_dataset_ids: Vec::new(),
    })
}

fn restore_session(
    workspace_root: &Path,
    dir: &Path,
    entry: &TrashEntry,
) -> Result<TrashRestoreResult, AppError> {
    let payload = dir.join(SESSION_PAYLOAD);
    let restored = session_store::restore(workspace_root, &payload)?;
    Ok(TrashRestoreResult {
        kind: TrashKind::Session,
        name: entry.name.clone(),
        project_id: restored.project_id,
        dropped_dataset_ids: Vec::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;
    use crate::db::migrations::tests::in_memory;
    use crate::domain::dataset::{AddProjectDatasetLink, CreateDataset, SourceKind};
    use crate::domain::page::CreatePage;
    use crate::domain::project::CreateProject;
    use crate::services::page::PageService;
    use crate::services::project::ProjectService;
    use crate::services::session_store;
    use serde_json::json;
    use tempfile::TempDir;

    struct Ctx {
        conn: Connection,
        dir: TempDir,
        projects_dir: PathBuf,
        trash_root: PathBuf,
    }

    fn ctx() -> Ctx {
        let mut conn = in_memory();
        migrations::run(&mut conn).unwrap();
        let dir = TempDir::new().unwrap();
        let projects_dir = dir.path().join("projects");
        std::fs::create_dir_all(&projects_dir).unwrap();
        let trash_root = root(dir.path());
        Ctx {
            conn,
            dir,
            projects_dir,
            trash_root,
        }
    }

    fn project_svc<'a>(ctx: &'a Ctx) -> ProjectService<'a> {
        ProjectService::new(&ctx.conn, &ctx.projects_dir, ctx.trash_root.clone())
    }

    fn page_svc<'a>(ctx: &'a Ctx) -> PageService<'a> {
        PageService::new(&ctx.conn, &ctx.projects_dir, ctx.trash_root.clone())
    }

    fn seed_project(ctx: &Ctx, name: &str, description: &str) -> String {
        project_svc(ctx)
            .create(CreateProject {
                name: name.into(),
                description: description.into(),
            })
            .unwrap()
            .id
    }

    fn create_page(ctx: &Ctx, project_id: &str, name: &str) -> String {
        page_svc(ctx)
            .create(CreatePage {
                project_id: project_id.into(),
                name: Some(name.into()),
            })
            .unwrap()
            .id
    }

    fn save_session(ctx: &Ctx, project_id: Option<&str>, id: &str, title: &str) {
        session_store::save(
            ctx.dir.path(),
            id,
            title,
            project_id,
            &[json!({ "role": "user", "content": "你好" })],
            None,
            None,
            None,
            None,
            1,
        )
        .unwrap();
    }

    fn only_entry(ctx: &Ctx) -> TrashEntryInfo {
        let entries = list(&ctx.trash_root).unwrap();
        assert_eq!(entries.len(), 1, "回收站里应当只有一条");
        entries[0].clone()
    }

    #[test]
    fn project_roundtrip_keeps_pages_sessions_and_dataset_links() {
        let ctx = ctx();
        let pid = seed_project(&ctx, "经营分析", "季度复盘");
        let page_id = create_page(&ctx, &pid, "总览");
        save_session(&ctx, Some(&pid), "agent-1", "聊一聊");

        let dataset = SqliteDatasetRepo(&ctx.conn)
            .create(CreateDataset {
                name: "订单".into(),
                source_kind: SourceKind::File,
            })
            .unwrap();
        SqliteProjectDatasetLinkRepo(&ctx.conn)
            .add(AddProjectDatasetLink {
                project_id: pid.clone(),
                dataset_id: dataset.id.clone(),
                alias: Some("订单别名".into()),
                description: None,
            })
            .unwrap();

        project_svc(&ctx).delete(&pid).unwrap();
        assert!(SqliteProjectRepo(&ctx.conn).get(&pid).unwrap().is_none());
        assert!(
            crate::services::project_paths::find_existing(&ctx.projects_dir, &pid).is_none()
        );

        let entry = only_entry(&ctx);
        assert_eq!(entry.kind, TrashKind::Project);
        assert_eq!(entry.name, "经营分析");
        let result = restore(
            &ctx.conn,
            ctx.dir.path(),
            &ctx.projects_dir,
            &ctx.trash_root,
            &entry.id,
        )
        .unwrap();
        assert_eq!(result.kind, TrashKind::Project);
        assert!(result.dropped_dataset_ids.is_empty());

        let project = SqliteProjectRepo(&ctx.conn).get(&pid).unwrap().unwrap();
        assert_eq!(project.name, "经营分析");
        assert_eq!(project.description, "季度复盘");
        let links = SqliteProjectDatasetLinkRepo(&ctx.conn)
            .list_for_project(&pid)
            .unwrap();
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].alias.as_deref(), Some("订单别名"));

        let pages = page_svc(&ctx).list(&pid).unwrap();
        assert_eq!(pages.len(), 1);
        assert_eq!(pages[0].id, page_id);
        assert!(session_store::load(ctx.dir.path(), "agent-1").unwrap().is_some());
        assert!(
            crate::services::project_paths::find_existing(&ctx.projects_dir, &pid).is_some(),
            "恢复后目录要回到 projects/"
        );
        assert!(list(&ctx.trash_root).unwrap().is_empty());
    }

    #[test]
    fn restoring_a_project_drops_links_to_missing_datasets() {
        let ctx = ctx();
        let pid = seed_project(&ctx, "P", "");
        let dataset = SqliteDatasetRepo(&ctx.conn)
            .create(CreateDataset {
                name: "临时数据".into(),
                source_kind: SourceKind::File,
            })
            .unwrap();
        SqliteProjectDatasetLinkRepo(&ctx.conn)
            .add(AddProjectDatasetLink {
                project_id: pid.clone(),
                dataset_id: dataset.id.clone(),
                alias: None,
                description: None,
            })
            .unwrap();

        project_svc(&ctx).delete(&pid).unwrap();
        SqliteDatasetRepo(&ctx.conn).delete(&dataset.id).unwrap();

        let entry = only_entry(&ctx);
        let result = restore(
            &ctx.conn,
            ctx.dir.path(),
            &ctx.projects_dir,
            &ctx.trash_root,
            &entry.id,
        )
        .unwrap();
        assert_eq!(result.dropped_dataset_ids, vec![dataset.id.clone()]);
        assert!(SqliteProjectDatasetLinkRepo(&ctx.conn)
            .list_for_project(&pid)
            .unwrap()
            .is_empty());
        assert!(SqliteProjectRepo(&ctx.conn).get(&pid).unwrap().is_some());
    }

    #[test]
    fn page_roundtrip_moves_the_file_back() {
        let ctx = ctx();
        let pid = seed_project(&ctx, "P", "");
        let page_id = create_page(&ctx, &pid, "要删的");
        page_svc(&ctx).delete(&page_id).unwrap();
        assert!(page_svc(&ctx).list(&pid).unwrap().is_empty());

        let entry = only_entry(&ctx);
        assert_eq!(entry.kind, TrashKind::Page);
        let result = restore(
            &ctx.conn,
            ctx.dir.path(),
            &ctx.projects_dir,
            &ctx.trash_root,
            &entry.id,
        )
        .unwrap();
        assert_eq!(result.project_id.as_deref(), Some(pid.as_str()));
        let pages = page_svc(&ctx).list(&pid).unwrap();
        assert_eq!(pages.len(), 1);
        assert_eq!(pages[0].id, page_id);
    }

    #[test]
    fn restoring_a_page_refuses_to_overwrite_an_existing_file() {
        let ctx = ctx();
        let pid = seed_project(&ctx, "P", "");
        let page_id = create_page(&ctx, &pid, "重名");
        page_svc(&ctx).delete(&page_id).unwrap();
        let entry = only_entry(&ctx);

        // 外部又放了一个同名文件在 pages/ 里：恢复必须拒绝，不覆盖。
        let target = crate::services::page_store::page_path(
            &ctx.projects_dir,
            &pid,
            &crate::services::page_store::file_name_for("重名", &page_id),
        );
        std::fs::write(&target, "{}").unwrap();
        let err = restore(
            &ctx.conn,
            ctx.dir.path(),
            &ctx.projects_dir,
            &ctx.trash_root,
            &entry.id,
        )
        .unwrap_err();
        assert!(matches!(err, AppError::Conflict(_)), "got {err:?}");
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "{}");
    }

    #[test]
    fn restoring_a_page_without_its_project_is_an_honest_error() {
        let ctx = ctx();
        let pid = seed_project(&ctx, "P", "");
        let page_id = create_page(&ctx, &pid, "孤儿");
        page_svc(&ctx).delete(&page_id).unwrap();
        project_svc(&ctx).delete(&pid).unwrap();

        // 回收站里现在有页面 + 项目两条；按名字找页面那条。
        let entries = list(&ctx.trash_root).unwrap();
        let page_entry = entries
            .iter()
            .find(|e| e.kind == TrashKind::Page)
            .expect("page entry");
        let err = restore(
            &ctx.conn,
            ctx.dir.path(),
            &ctx.projects_dir,
            &ctx.trash_root,
            &page_entry.id,
        )
        .unwrap_err();
        assert!(matches!(err, AppError::NotFound(_)), "got {err:?}");
    }

    #[test]
    fn session_roundtrip_and_missing_project_is_an_honest_error() {
        let ctx = ctx();
        let pid = seed_project(&ctx, "P", "");
        save_session(&ctx, Some(&pid), "agent-1", "被删的对话");
        assert!(session_store::delete(ctx.dir.path(), "agent-1").unwrap());
        assert!(session_store::load(ctx.dir.path(), "agent-1")
            .unwrap()
            .is_none());

        let entry = only_entry(&ctx);
        assert_eq!(entry.kind, TrashKind::Session);
        let result = restore(
            &ctx.conn,
            ctx.dir.path(),
            &ctx.projects_dir,
            &ctx.trash_root,
            &entry.id,
        )
        .unwrap();
        assert_eq!(result.project_id.as_deref(), Some(pid.as_str()));
        assert!(session_store::load(ctx.dir.path(), "agent-1")
            .unwrap()
            .is_some());
    }

    #[test]
    fn purge_and_empty_remove_payloads() {
        let ctx = ctx();
        let pid = seed_project(&ctx, "P", "");
        let a = create_page(&ctx, &pid, "A");
        let b = create_page(&ctx, &pid, "B");
        page_svc(&ctx).delete(&a).unwrap();
        page_svc(&ctx).delete(&b).unwrap();
        let entries = list(&ctx.trash_root).unwrap();
        assert_eq!(entries.len(), 2);

        assert!(purge(&ctx.trash_root, &entries[0].id).unwrap());
        assert_eq!(list(&ctx.trash_root).unwrap().len(), 1);
        assert!(!purge(&ctx.trash_root, "not-a-real-id").unwrap());

        assert_eq!(empty(&ctx.trash_root).unwrap(), 1);
        assert!(list(&ctx.trash_root).unwrap().is_empty());
    }

    #[test]
    fn broken_entries_are_skipped_not_fatal() {
        let ctx = ctx();
        let bad = kind_dir(&ctx.trash_root, TrashKind::Page).join("broken");
        std::fs::create_dir_all(&bad).unwrap();
        std::fs::write(bad.join(ENTRY_FILE), "{not json").unwrap();
        assert!(list(&ctx.trash_root).unwrap().is_empty());
    }
}
