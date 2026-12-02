//! 项目导出 / 导入（2026-11-17，Step 08）。
//!
//! 一个 `.eidon-project` = zip：
//!
//! ```text
//! manifest.json                 # 格式版本 / 项目行 / 数据集引用 / 每份数据是否带上
//! project/project.json          # 原项目目录（pages / sessions / assets 一起）
//! project/pages/*.page.json
//! project/sessions/*.session.jsonl
//! project/assets/*
//! datasets/<id>/...             # 可选：被引用的数据集（parquet 一起）
//! ```
//!
//! 导入时**所有身份都重新发**（项目 / 页面 / 会话各拿新 uuid），这样"同一个包导两次"
//! 不会撞 id；数据集保持原 id（它是工作区级资产：同 id 存在就复用，不存在才按包里的文件重建）。
//! 数据集引用只认 manifest 里那一份（包内 `dataset.json` 的旧 project 链接会被清掉）。
//!
//! 安全：zip 条目一律走 `enclosed_name()`（挡 `..` / 绝对路径），单条与总量都有上限。

use std::fs::{self, File};
use std::io::{self, Write};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::domain::project::Project;
use crate::domain::dataset::ProjectDatasetLink;
use crate::error::AppError;
use crate::repo::dataset::{DatasetRepository, SqliteDatasetRepo};
use crate::repo::project::{ProjectRepository, SqliteProjectRepo};
use crate::repo::project_dataset_link::{ProjectDatasetLinkRepository, SqliteProjectDatasetLinkRepo};
use crate::services::{dataset_store, page_store, project_paths, session_store};

const FORMAT: &str = "eidon-project";
const FORMAT_VERSION: u32 = 1;
const MANIFEST: &str = "manifest.json";
/// 单条解压上限（够放一个 parquet / 图片，挡住 zip 炸弹的"一条 10 GB"）。
const MAX_ENTRY_BYTES: u64 = 2 * 1024 * 1024 * 1024;
/// 解压总量上限。
const MAX_TOTAL_BYTES: u64 = 8 * 1024 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
struct PackageLink {
    dataset_id: String,
    #[serde(default)]
    alias: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    added_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
struct PackageDataset {
    id: String,
    name: String,
    included: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
struct PackageManifest {
    format: String,
    format_version: u32,
    exported_at: i64,
    project: Project,
    links: Vec<PackageLink>,
    datasets: Vec<PackageDataset>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct ExportSummary {
    pub path: String,
    pub bytes: u64,
    pub datasets: usize,
    pub include_data: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct ImportSummary {
    pub project: Project,
    pub pages: usize,
    pub sessions: usize,
    pub datasets_imported: usize,
    /// 包里没有、工作区也没有的数据集：引用没有恢复，页面照样能用。
    pub missing_dataset_ids: Vec<String>,
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn zip_file(path: &Path) -> Result<File, AppError> {
    File::create(path).map_err(AppError::from)
}

fn add_dir(
    zip: &mut zip::ZipWriter<File>,
    root: &Path,
    prefix: &str,
    skip_trash: bool,
) -> Result<(), AppError> {
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if skip_trash && name == ".trash" {
                continue;
            }
            if path.is_dir() {
                stack.push(path);
                continue;
            }
            let rel = path
                .strip_prefix(root)
                .map_err(|_| AppError::Internal("zip 路径计算失败".into()))?;
            let arc = format!("{prefix}/{}", rel.to_string_lossy().replace('\\', "/"));
            zip.start_file(arc, zip::write::SimpleFileOptions::default())
                .map_err(|e| AppError::Internal(format!("写 zip 失败：{e}")))?;
            let mut file = File::open(&path)?;
            io::copy(&mut file, zip).map_err(|e| AppError::Internal(format!("写 zip 失败：{e}")))?;
        }
    }
    Ok(())
}

/// 导出项目；`include_data = false` 时只带项目骨架（页面 / 会话 / 图片），数据集引用记在 manifest。
pub fn export_project(
    conn: &Connection,
    projects_dir: &Path,
    datasets_dir: &Path,
    project_id: &str,
    dest: &Path,
    include_data: bool,
) -> Result<ExportSummary, AppError> {
    let project = SqliteProjectRepo(conn)
        .get(project_id)?
        .ok_or_else(|| AppError::NotFound(format!("project {project_id}")))?;
    let links = SqliteProjectDatasetLinkRepo(conn).list_for_project(project_id)?;
    let project_dir = project_paths::resolve(projects_dir, project_id);
    if !project_dir.is_dir() {
        return Err(AppError::NotFound(format!(
            "项目目录不存在：{}",
            project_dir.display()
        )));
    }
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }

    let tmp = dest.with_extension(format!("tmp-{}", Uuid::new_v4()));
    let mut datasets = Vec::new();
    {
        let file = zip_file(&tmp)?;
        let mut zip = zip::ZipWriter::new(file);

        let mut package_links = Vec::new();
        for link in &links {
            let included = include_data
                && datasets_dir
                    .join(&link.dataset_id)
                    .is_dir();
            let name = SqliteDatasetRepo(conn)
                .get(&link.dataset_id)?
                .map(|d| d.name)
                .unwrap_or_else(|| link.dataset_id.clone());
            datasets.push(PackageDataset {
                id: link.dataset_id.clone(),
                name,
                included,
            });
            package_links.push(PackageLink {
                dataset_id: link.dataset_id.clone(),
                alias: link.alias.clone(),
                description: link.description.clone(),
                added_at: Some(link.added_at.clone()),
            });
        }

        let manifest = PackageManifest {
            format: FORMAT.to_string(),
            format_version: FORMAT_VERSION,
            exported_at: now_secs(),
            project: project.clone(),
            links: package_links,
            datasets: datasets.clone(),
        };
        let manifest_json = serde_json::to_string_pretty(&manifest)
            .map_err(|e| AppError::Internal(format!("manifest 序列化失败：{e}")))?;
        zip.start_file(MANIFEST, zip::write::SimpleFileOptions::default())
            .map_err(|e| AppError::Internal(format!("写 zip 失败：{e}")))?;
        zip.write_all(manifest_json.as_bytes())?;

        add_dir(&mut zip, &project_dir, "project", true)?;
        if include_data {
            for dataset in &datasets {
                if !dataset.included {
                    continue;
                }
                let dir = datasets_dir.join(&dataset.id);
                add_dir(&mut zip, &dir, &format!("datasets/{}", dataset.id), false)?;
            }
        }
        zip.finish()
            .map_err(|e| AppError::Internal(format!("收尾 zip 失败：{e}")))?;
    }

    if dest.exists() {
        let _ = fs::remove_file(dest);
    }
    fs::rename(&tmp, dest)?;
    let bytes = fs::metadata(dest)?.len();
    tracing::info!(project_id, path = %dest.display(), bytes, "project exported");
    Ok(ExportSummary {
        path: dest.to_string_lossy().to_string(),
        bytes,
        datasets: datasets.iter().filter(|d| d.included).count(),
        include_data,
    })
}

fn read_manifest(temp: &Path) -> Result<PackageManifest, AppError> {
    let path = temp.join(MANIFEST);
    let raw = fs::read_to_string(&path).map_err(|e| {
        if e.kind() == io::ErrorKind::NotFound {
            AppError::InvalidInput("不是 Eidon 项目包（缺少 manifest.json）".into())
        } else {
            AppError::from(e)
        }
    })?;
    let manifest: PackageManifest = serde_json::from_str(&raw)
        .map_err(|e| AppError::InvalidInput(format!("不是有效的项目包（manifest 解析失败）：{e}")))?;
    if manifest.format != FORMAT {
        return Err(AppError::InvalidInput("不是 Eidon 项目包".into()));
    }
    if manifest.format_version > FORMAT_VERSION {
        return Err(AppError::InvalidInput(format!(
            "项目包由更新版本的 Eidon 导出（v{}，本机支持 v{}）",
            manifest.format_version, FORMAT_VERSION
        )));
    }
    Ok(manifest)
}

fn extract_zip(source: &Path, dest: &Path) -> Result<(), AppError> {
    let file = File::open(source)?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| AppError::InvalidInput(format!("无法打开项目包：{e}")))?;
    let mut total = 0u64;
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| AppError::Internal(format!("读 zip 条目失败：{e}")))?;
        let Some(rel) = entry.enclosed_name() else {
            return Err(AppError::InvalidInput("项目包里有越界路径（../）".into()));
        };
        if entry.is_dir() {
            fs::create_dir_all(dest.join(&rel))?;
            continue;
        }
        if entry.size() > MAX_ENTRY_BYTES {
            return Err(AppError::InvalidInput(format!(
                "项目包里有超大文件（{} 字节）",
                entry.size()
            )));
        }
        total = total.saturating_add(entry.size());
        if total > MAX_TOTAL_BYTES {
            return Err(AppError::InvalidInput("项目包解压后过大".into()));
        }
        let path = dest.join(&rel);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut out = File::create(&path)?;
        io::copy(&mut entry, &mut out)?;
    }
    Ok(())
}

/// 把包里的一个数据集装进工作区：同 id 已有就复用；否则拷文件 + 清掉旧链接 + 按文件重建行。
fn import_dataset(
    conn: &Connection,
    datasets_dir: &Path,
    temp: &Path,
    dataset_id: &str,
) -> Result<bool, AppError> {
    let source = temp.join("datasets").join(dataset_id);
    let target = datasets_dir.join(dataset_id);
    if !source.is_dir() {
        // 包没带数据：工作区里已有同 id 就复用，否则交给调用方记 missing。
        return Ok(SqliteDatasetRepo(conn).get(dataset_id)?.is_some());
    }
    if !target.exists() {
        fs::rename(&source, &target)?;
    }
    // 包内 dataset.json 的 links 指向导出方的项目；导入后由项目 manifest 重新建链接。
    let dataset_json = target.join(dataset_store::DATASET_FILE);
    if dataset_json.is_file() {
        let raw = fs::read_to_string(&dataset_json)?;
        let mut value: serde_json::Value = serde_json::from_str(&raw)
            .map_err(|e| AppError::InvalidInput(format!("dataset.json 解析失败：{e}")))?;
        if let Some(obj) = value.as_object_mut() {
            obj.insert("links".into(), serde_json::Value::Array(Vec::new()));
        }
        fs::write(&dataset_json, serde_json::to_string_pretty(&value).unwrap())?;
        dataset_store::rebuild_one(conn, datasets_dir, dataset_id)?;
        Ok(true)
    } else {
        Ok(false)
    }
}

fn remap_project_tree(
    conn: &Connection,
    projects_dir: &Path,
    project_root: &Path,
    project_id: &str,
) -> Result<(usize, usize), AppError> {
    // 页面：新 uuid + 新 project_id + 新文件名。
    let pages_dir = project_root.join("pages");
    let mut page_names = Vec::new();
    if let Ok(entries) = fs::read_dir(&pages_dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.ends_with(crate::domain::page_file::FILE_EXTENSION) {
                page_names.push(name);
            }
        }
    }
    let mut pages = 0usize;
    for name in page_names {
        let path = pages_dir.join(&name);
        let raw = fs::read_to_string(&path)?;
        let mut file: crate::domain::page_file::PageFile = serde_json::from_str(&raw)
            .map_err(|e| AppError::InvalidInput(format!("页面文件解析失败：{e}")))?;
        file.id = Uuid::new_v4().to_string();
        file.project_id = project_id.to_string();
        let new_name = page_store::file_name_for(&file.name, &file.id);
        let new_path = pages_dir.join(&new_name);
        fs::write(
            &new_path,
            serde_json::to_string_pretty(&file)
                .map_err(|e| AppError::Internal(format!("页面文件序列化失败：{e}")))?,
        )?;
        if new_path != path {
            fs::remove_file(&path)?;
        }
        pages += 1;
    }

    // 对话：改头行身份 + 文件名；消息原样保留。
    let sessions_dir = project_root.join("sessions");
    let mut session_names = Vec::new();
    if let Ok(entries) = fs::read_dir(&sessions_dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.ends_with(session_store::SESSION_EXT) {
                session_names.push(name);
            }
        }
    }
    let mut sessions = 0usize;
    for name in session_names {
        let path = sessions_dir.join(&name);
        let new_id = Uuid::new_v4().to_string();
        let title = session_store::rewrite_identity(&path, &new_id, Some(project_id))?;
        let target = sessions_dir.join(session_store::file_name(&title, &new_id));
        fs::rename(&path, &target)?;
        sessions += 1;
    }

    // 页面索引是缓存：整项目重建一遍。
    page_store::reindex_project(conn, projects_dir, project_id)?;
    Ok((pages, sessions))
}

/// 导入一个 `.eidon-project`。所有身份重新发，所以同一个包可以重复导入。
pub fn import_project(
    conn: &Connection,
    workspace_root: &Path,
    projects_dir: &Path,
    datasets_dir: &Path,
    source: &Path,
) -> Result<ImportSummary, AppError> {
    let import_root = workspace_root.join(".eidon").join("import");
    fs::create_dir_all(&import_root)?;
    let temp = import_root.join(Uuid::new_v4().to_string());
    fs::create_dir_all(&temp)?;

    let result = import_inner(conn, projects_dir, datasets_dir, source, &temp);
    if let Err(e) = fs::remove_dir_all(&temp) {
        tracing::warn!(path = %temp.display(), error = %e, "import temp cleanup failed");
    }
    result
}

fn import_inner(
    conn: &Connection,
    projects_dir: &Path,
    datasets_dir: &Path,
    source: &Path,
    temp: &Path,
) -> Result<ImportSummary, AppError> {
    extract_zip(source, temp)?;
    let manifest = read_manifest(temp)?;
    let package_project = temp.join("project");
    if !package_project.join("project.json").is_file() {
        return Err(AppError::InvalidInput("项目包里缺少 project/project.json".into()));
    }

    let project_id = Uuid::new_v4().to_string();
    let target = project_paths::target_dir(projects_dir, &project_id, &manifest.project.name);
    if target.exists() {
        return Err(AppError::Conflict(format!(
            "目标目录已存在：{}",
            target.display()
        )));
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(&package_project, &target)?;

    // 项目清单里的 id 换成新的（其余字段保持导出时的名字 / 时间）。
    let manifest_path = target.join("project.json");
    let mut project_json: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&manifest_path)?)
            .map_err(|e| AppError::InvalidInput(format!("project.json 解析失败：{e}")))?;
    if let Some(obj) = project_json.as_object_mut() {
        obj.insert("id".into(), serde_json::Value::String(project_id.clone()));
    }
    fs::write(
        &manifest_path,
        serde_json::to_string_pretty(&project_json).unwrap(),
    )?;

    let (pages, sessions) = remap_project_tree(conn, projects_dir, &target, &project_id)?;

    let now = now_timestamp();
    let project = Project {
        id: project_id.clone(),
        name: manifest.project.name.clone(),
        description: manifest.project.description.clone(),
        created_at: if manifest.project.created_at.is_empty() {
            now.clone()
        } else {
            manifest.project.created_at.clone()
        },
        updated_at: now,
        last_opened_at: None,
    };
    let project_repo = SqliteProjectRepo(conn);
    if let Err(e) = project_repo.restore(&project) {
        let _ = fs::remove_dir_all(&target);
        return Err(e);
    }

    let mut datasets_imported = 0usize;
    let mut missing = Vec::new();
    let link_repo = SqliteProjectDatasetLinkRepo(conn);
    for link in &manifest.links {
        let existed = SqliteDatasetRepo(conn).get(&link.dataset_id)?.is_some();
        if !existed {
            if !import_dataset(conn, datasets_dir, temp, &link.dataset_id)? {
                missing.push(link.dataset_id.clone());
                continue;
            }
            datasets_imported += 1;
        }
        link_repo.restore(&ProjectDatasetLink {
            id: Uuid::new_v4().to_string(),
            project_id: project_id.clone(),
            dataset_id: link.dataset_id.clone(),
            alias: link.alias.clone(),
            description: link.description.clone(),
            added_at: link.added_at.clone().unwrap_or_else(now_timestamp),
        })?;
    }

    page_store::reindex_project(conn, projects_dir, &project_id)?;
    tracing::info!(project_id = %project.id, pages, sessions, "project imported");
    Ok(ImportSummary {
        project,
        pages,
        sessions,
        datasets_imported,
        missing_dataset_ids: missing,
    })
}

fn now_timestamp() -> String {
    let secs = now_secs();
    // 与 SQLite `datetime('now')` 同格式（UTC）。这里只用于展示 / 排序，精确到秒足够。
    let days = secs / 86_400;
    let rem = secs % 86_400;
    let (y, m, d) = civil_from_days(days);
    format!(
        "{y:04}-{m:02}-{d:02} {:02}:{:02}:{:02}",
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

/// Howard Hinnant 的 civil_from_days（不引 chrono，只为一个时间字符串）。
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;
    use crate::db::migrations::tests::in_memory;
    use crate::domain::dataset::{AddProjectDatasetLink, CreateDataset, SourceKind};
    use crate::domain::page::CreatePage;
    use crate::domain::project::CreateProject;
    use crate::repo::dataset::{DatasetRepository, SqliteDatasetRepo};
    use crate::repo::project_dataset_link::{ProjectDatasetLinkRepository, SqliteProjectDatasetLinkRepo};
    use crate::services::page::PageService;
    use crate::services::project::ProjectService;
    use crate::services::session_store;
    use serde_json::json;
    use std::io::Write;
    use std::path::PathBuf;
    use tempfile::TempDir;

    struct Ws {
        conn: Connection,
        root: TempDir,
        projects: PathBuf,
        datasets: PathBuf,
    }

    fn workspace() -> Ws {
        let mut conn = in_memory();
        migrations::run(&mut conn).unwrap();
        let root = TempDir::new().unwrap();
        let projects = root.path().join("projects");
        let datasets = root.path().join("datasets");
        fs::create_dir_all(&projects).unwrap();
        fs::create_dir_all(&datasets).unwrap();
        Ws {
            conn,
            root,
            projects,
            datasets,
        }
    }

    fn project_svc(ws: &Ws) -> ProjectService<'_> {
        ProjectService::new(
            &ws.conn,
            &ws.projects,
            ws.root.path().join(".eidon/trash"),
        )
    }

    fn page_svc(ws: &Ws) -> PageService<'_> {
        PageService::new(
            &ws.conn,
            &ws.projects,
            ws.root.path().join(".eidon/trash"),
        )
    }

    fn seed(ws: &Ws) -> (String, String, String) {
        let project = project_svc(ws)
            .create(CreateProject {
                name: "导出项目".into(),
                description: "说明".into(),
            })
            .unwrap()
            .id;
        let page = page_svc(ws)
            .create(CreatePage {
                project_id: project.clone(),
                name: Some("首页".into()),
            })
            .unwrap()
            .id;
        session_store::save(
            ws.root.path(),
            "s1",
            "对话",
            Some(&project),
            &[json!({ "role": "user", "content": "hi" })],
            None,
            None,
            None,
            None,
            1,
        )
        .unwrap();

        let dataset = SqliteDatasetRepo(&ws.conn)
            .create(CreateDataset {
                name: "订单".into(),
                source_kind: SourceKind::File,
            })
            .unwrap();
        dataset_store::sync_dataset(&ws.conn, &ws.datasets, &dataset.id).unwrap();
        SqliteProjectDatasetLinkRepo(&ws.conn)
            .add(AddProjectDatasetLink {
                project_id: project.clone(),
                dataset_id: dataset.id.clone(),
                alias: Some("别名".into()),
                description: None,
            })
            .unwrap();
        (project, page, dataset.id)
    }

    #[test]
    fn export_then_import_remaps_ids_and_keeps_links() {
        let ws = workspace();
        let (project, page, dataset) = seed(&ws);
        let package = ws.root.path().join("p.eidon-project");
        let exported = export_project(
            &ws.conn,
            &ws.projects,
            &ws.datasets,
            &project,
            &package,
            true,
        )
        .unwrap();
        assert!(package.is_file());
        assert!(exported.bytes > 0);
        assert_eq!(exported.datasets, 1);

        let summary = import_project(
            &ws.conn,
            ws.root.path(),
            &ws.projects,
            &ws.datasets,
            &package,
        )
        .unwrap();
        assert_ne!(summary.project.id, project);
        assert_eq!(summary.project.description, "说明");
        assert_eq!(summary.pages, 1);
        assert_eq!(summary.sessions, 1);
        assert_eq!(summary.datasets_imported, 0, "数据集同 id 已存在，应复用");
        assert!(summary.missing_dataset_ids.is_empty());

        // 页面 / 会话都换了身份，且指向新项目。
        let pages = page_svc(&ws).list(&summary.project.id).unwrap();
        assert_eq!(pages.len(), 1);
        assert_ne!(pages[0].id, page);
        let sessions = session_store::list(&ws.conn, ws.root.path(), 10, Some(&summary.project.id))
            .unwrap();
        assert_eq!(sessions.len(), 1);
        assert_ne!(sessions[0].id, "s1");
        assert_eq!(sessions[0].project_id.as_deref(), Some(summary.project.id.as_str()));

        // 数据集引用恢复（同 id、别名保留）。
        let links = SqliteProjectDatasetLinkRepo(&ws.conn)
            .list_for_project(&summary.project.id)
            .unwrap();
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].dataset_id, dataset);
        assert_eq!(links[0].alias.as_deref(), Some("别名"));
    }

    #[test]
    fn import_without_data_reports_missing_datasets() {
        let source = workspace();
        let (project, _, dataset) = seed(&source);
        let package = source.root.path().join("p.eidon-project");
        export_project(
            &source.conn,
            &source.projects,
            &source.datasets,
            &project,
            &package,
            false,
        )
        .unwrap();

        let target = workspace();
        let summary = import_project(
            &target.conn,
            target.root.path(),
            &target.projects,
            &target.datasets,
            &package,
        )
        .unwrap();
        assert_eq!(summary.missing_dataset_ids, vec![dataset]);
        assert_eq!(
            SqliteProjectDatasetLinkRepo(&target.conn)
                .list_for_project(&summary.project.id)
                .unwrap()
                .len(),
            0
        );
    }

    #[test]
    fn import_brings_dataset_files_when_included() {
        let source = workspace();
        let (project, _, dataset) = seed(&source);
        let package = source.root.path().join("p.eidon-project");
        export_project(
            &source.conn,
            &source.projects,
            &source.datasets,
            &project,
            &package,
            true,
        )
        .unwrap();

        let target = workspace();
        let summary = import_project(
            &target.conn,
            target.root.path(),
            &target.projects,
            &target.datasets,
            &package,
        )
        .unwrap();
        assert_eq!(summary.datasets_imported, 1);
        assert!(SqliteDatasetRepo(&target.conn).get(&dataset).unwrap().is_some());
        assert!(target.datasets.join(&dataset).join("dataset.json").is_file());
        // 包内旧链接不会把项目指回导出方。
        let rows = SqliteProjectDatasetLinkRepo(&target.conn)
            .list_for_dataset(&dataset)
            .unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].project_id, summary.project.id);
    }

    #[test]
    fn a_zip_entry_that_escapes_the_temp_dir_is_rejected() {
        let ws = workspace();
        let package = ws.root.path().join("evil.eidon-project");
        let file = File::create(&package).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        zip.start_file("../evil.txt", zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(b"oops").unwrap();
        zip.finish().unwrap();

        let err = import_project(
            &ws.conn,
            ws.root.path(),
            &ws.projects,
            &ws.datasets,
            &package,
        )
        .unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)), "got {err:?}");
        assert!(!ws.root.path().join("evil.txt").exists());
    }

    #[test]
    fn a_non_eidon_zip_is_rejected() {
        let ws = workspace();
        let package = ws.root.path().join("other.zip");
        let file = File::create(&package).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        zip.start_file("readme.txt", zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(b"not a project").unwrap();
        zip.finish().unwrap();

        let err = import_project(
            &ws.conn,
            ws.root.path(),
            &ws.projects,
            &ws.datasets,
            &package,
        )
        .unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)), "got {err:?}");
    }
}
