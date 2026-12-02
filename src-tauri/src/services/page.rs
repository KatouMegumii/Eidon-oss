//! 页面的业务规则：项目存在性、名字解析与自动编号。
//!
//! 页面内容（文件读写 / 索引）在 `services::page_store`；这一层只回答"能不能建、
//! 叫什么名字、删的是哪一页"，命令层只做 DTO 解包与 DB 锁。

use std::path::{Path, PathBuf};

use rusqlite::Connection;

use crate::domain::page::{CreatePage, RenamePage};
use crate::domain::page_file::PageSummary;
use crate::error::AppError;
use crate::repo::project::{ProjectRepository, SqliteProjectRepo};
use crate::services::page_store;

/// 默认名的前缀：`未命名页面 1`、`未命名页面 2`…
/// 与"新建字段"的 `未命名字段N` 同一套做法（用户要的"真给自动变号"）。
const UNTITLED_PREFIX: &str = "未命名页面 ";

/// 页面名的长度上限。名字会进侧栏行与顶栏 context，两个地方都是单行省略，
/// 但留一个上限能挡住"整段话当名字"这类粘贴事故。
const MAX_NAME_LEN: usize = 60;

pub struct PageService<'a> {
    conn: &'a Connection,
    projects_dir: &'a Path,
    /// 工作区回收站根（`<workspace>/.eidon/trash`）：删页面时整份挪进去。
    trash_root: PathBuf,
}

impl<'a> PageService<'a> {
    pub fn new(
        conn: &'a Connection,
        projects_dir: &'a Path,
        trash_root: impl Into<PathBuf>,
    ) -> Self {
        PageService {
            conn,
            projects_dir,
            trash_root: trash_root.into(),
        }
    }

    /// 新建页面。
    ///
    /// - `name` 为空 → 按「未命名页面 N」自动编号，**取最小空号**（删掉 1 之后再建还是 1：
    ///   与 SQL 标签页的「未命名N」同一套语义，用户明确要过这个行为）。
    /// - 项目必须存在：外键也会拦住，但那样用户看到的是 `database error`，
    ///   对"项目不存在"这件事没有任何信息量。
    pub fn create(&self, input: CreatePage) -> Result<PageSummary, AppError> {
        if SqliteProjectRepo(self.conn)
            .get(&input.project_id)?
            .is_none()
        {
            return Err(AppError::NotFound(format!("project {}", input.project_id)));
        }

        let existing = self.list(&input.project_id)?;
        let name = match input
            .name
            .as_deref()
            .map(str::trim)
            .filter(|n| !n.is_empty())
        {
            Some(n) => validate_name(n)?.to_string(),
            None => next_untitled_name(&existing),
        };

        let page = page_store::create(self.conn, self.projects_dir, &input.project_id, &name)?;
        tracing::info!(page_id = %page.id, project_id = %page.project_id, "page created");
        Ok(page)
    }

    /// 项目下的页面列表（按创建顺序）。
    /// 项目不存在时返回空列表而不是报错：侧栏可能拿着一个刚被删掉的项目 id，
    /// 那时"没有页面"就是事实，不该把整条侧栏打成错误。
    pub fn list(&self, project_id: &str) -> Result<Vec<PageSummary>, AppError> {
        page_store::list(self.conn, self.projects_dir, project_id)
    }

    /// 页面还在不在（"在 Finder 中显示"这类动作前先认一下，别对着已删的页面开菜单）。
    pub fn exists(&self, id: &str) -> Result<bool, AppError> {
        page_store::exists(self.conn, self.projects_dir, id)
    }

    pub fn rename(&self, input: RenamePage) -> Result<PageSummary, AppError> {
        let name = validate_name(input.name.trim())?.to_string();
        page_store::rename(self.conn, self.projects_dir, &input.id, &name)
    }

    /// 删除页面（文件挪进工作区回收站）。
    /// 分析是项目级资产，删页面不动它。
    pub fn delete(&self, id: &str) -> Result<(), AppError> {
        page_store::delete(self.conn, self.projects_dir, &self.trash_root, id)
    }

    /// 这一页的文件路径（"在 Finder 中显示"）。
    pub fn reveal_path(&self, id: &str) -> Result<PathBuf, AppError> {
        page_store::reveal_path(self.conn, self.projects_dir, id)
    }
}

fn validate_name(name: &str) -> Result<&str, AppError> {
    if name.is_empty() {
        return Err(AppError::InvalidInput("页面名不能为空".into()));
    }
    if name.chars().count() > MAX_NAME_LEN {
        return Err(AppError::InvalidInput(format!(
            "页面名最长 {MAX_NAME_LEN} 个字符"
        )));
    }
    Ok(name)
}

/// 最小空号：已用的 `未命名页面 N` 里最小的那个没用到的 N。
fn next_untitled_name(existing: &[PageSummary]) -> String {
    let mut used = std::collections::BTreeSet::new();
    for p in existing {
        if let Some(rest) = p.name.strip_prefix(UNTITLED_PREFIX) {
            if let Ok(n) = rest.trim().parse::<u32>() {
                used.insert(n);
            }
        }
    }
    let mut n = 1u32;
    while used.contains(&n) {
        n += 1;
    }
    format!("{UNTITLED_PREFIX}{n}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;
    use crate::db::migrations::tests::in_memory;
    use crate::domain::project::CreateProject;
    use tempfile::TempDir;

    fn setup() -> (Connection, TempDir) {
        let mut conn = in_memory();
        migrations::run(&mut conn).unwrap();
        (conn, TempDir::new().unwrap())
    }

    fn seeded_project(conn: &Connection, name: &str) -> String {
        SqliteProjectRepo(conn)
            .create(CreateProject {
                name: name.into(),
                description: String::new(),
            })
            .unwrap()
            .id
    }

    fn create_named(svc: &PageService<'_>, project_id: &str, name: &str) -> PageSummary {
        svc.create(CreatePage {
            project_id: project_id.to_string(),
            name: Some(name.to_string()),
        })
        .unwrap()
    }

    fn page_files(dir: &TempDir, project_id: &str) -> Vec<String> {
        let pages = page_store::pages_dir(dir.path(), project_id);
        let mut out: Vec<String> = std::fs::read_dir(pages)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        out.sort();
        out
    }

    #[test]
    fn blank_name_gets_untitled_numbering() {
        let (conn, dir) = setup();
        let svc = PageService::new(&conn, dir.path(), dir.path().join("trash"));
        let pid = seeded_project(&conn, "P");

        let a = svc
            .create(CreatePage {
                project_id: pid.clone(),
                name: None,
            })
            .unwrap();
        let b = svc
            .create(CreatePage {
                project_id: pid.clone(),
                name: Some("   ".into()),
            })
            .unwrap();

        assert_eq!(a.name, "未命名页面 1");
        assert_eq!(b.name, "未命名页面 2");
    }

    /// 用户明确要过的语义（SQL 标签页那条）：**最小空号**，不是最大号 +1。
    #[test]
    fn untitled_numbering_reuses_the_smallest_free_slot() {
        let (conn, dir) = setup();
        let svc = PageService::new(&conn, dir.path(), dir.path().join("trash"));
        let pid = seeded_project(&conn, "P");

        let a = svc
            .create(CreatePage {
                project_id: pid.clone(),
                name: None,
            })
            .unwrap();
        svc.create(CreatePage {
            project_id: pid.clone(),
            name: None,
        })
        .unwrap();
        svc.delete(&a.id).unwrap();

        let c = svc
            .create(CreatePage {
                project_id: pid.clone(),
                name: None,
            })
            .unwrap();
        assert_eq!(c.name, "未命名页面 1");
    }

    /// 自动编号只看**默认名**：用户改过的名字不参与占位。
    #[test]
    fn numbering_ignores_renamed_pages() {
        let (conn, dir) = setup();
        let svc = PageService::new(&conn, dir.path(), dir.path().join("trash"));
        let pid = seeded_project(&conn, "P");

        let a = create_named(&svc, &pid, "经营看板");
        svc.rename(RenamePage {
            id: a.id,
            name: "销售总览".into(),
        })
        .unwrap();

        let b = svc
            .create(CreatePage {
                project_id: pid,
                name: None,
            })
            .unwrap();
        assert_eq!(b.name, "未命名页面 1");
    }

    #[test]
    fn create_rejects_unknown_project() {
        let (conn, dir) = setup();
        let svc = PageService::new(&conn, dir.path(), dir.path().join("trash"));
        let err = svc
            .create(CreatePage {
                project_id: "nope".into(),
                name: None,
            })
            .unwrap_err();
        assert!(matches!(err, AppError::NotFound(_)), "got {err:?}");
    }

    #[test]
    fn rename_trims_and_rejects_empty() {
        let (conn, dir) = setup();
        let svc = PageService::new(&conn, dir.path(), dir.path().join("trash"));
        let pid = seeded_project(&conn, "P");
        let p = svc
            .create(CreatePage {
                project_id: pid.clone(),
                name: None,
            })
            .unwrap();

        let renamed = svc
            .rename(RenamePage {
                id: p.id.clone(),
                name: "  经营看板  ".into(),
            })
            .unwrap();
        assert_eq!(renamed.name, "经营看板");

        let err = svc
            .rename(RenamePage {
                id: p.id,
                name: "   ".into(),
            })
            .unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)), "got {err:?}");
    }

    #[test]
    fn rename_rejects_overlong_name() {
        let (conn, dir) = setup();
        let svc = PageService::new(&conn, dir.path(), dir.path().join("trash"));
        let pid = seeded_project(&conn, "P");
        let p = svc
            .create(CreatePage {
                project_id: pid,
                name: None,
            })
            .unwrap();
        let err = svc
            .rename(RenamePage {
                id: p.id,
                name: "长".repeat(MAX_NAME_LEN + 1),
            })
            .unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(_)), "got {err:?}");
    }

    #[test]
    fn list_is_scoped_to_project_and_ordered_by_creation() {
        let (conn, dir) = setup();
        let svc = PageService::new(&conn, dir.path(), dir.path().join("trash"));
        let p1 = seeded_project(&conn, "P1");
        let p2 = seeded_project(&conn, "P2");

        let a = create_named(&svc, &p1, "第一张");
        let b = create_named(&svc, &p1, "第二张");
        create_named(&svc, &p2, "别的项目的");

        let list = svc.list(&p1).unwrap();
        let ids: Vec<&str> = list.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids, vec![a.id.as_str(), b.id.as_str()]);
        assert_eq!(svc.list(&p2).unwrap().len(), 1);
        // 项目不存在 → 空列表（不是错误：侧栏可能拿着刚被删掉的项目 id）。
        assert!(svc.list("nope").unwrap().is_empty());
    }

    #[test]
    fn delete_removes_only_the_page_and_keeps_a_trash_copy() {
        let (conn, dir) = setup();
        let svc = PageService::new(&conn, dir.path(), dir.path().join("trash"));
        let pid = seeded_project(&conn, "P");
        let a = create_named(&svc, &pid, "A");
        let b = create_named(&svc, &pid, "B");

        svc.delete(&a.id).unwrap();
        let list = svc.list(&pid).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, b.id);

        let trash = dir.path().join("trash").join("pages");
        let trashed = std::fs::read_dir(trash).unwrap().count();
        assert_eq!(trashed, 1, "删掉的页面要留一份在工作区回收站里");

        // 再删一次 → NotFound（不是静默成功）
        let err = svc.delete(&a.id).unwrap_err();
        assert!(matches!(err, AppError::NotFound(_)), "got {err:?}");
    }

    /// 改文件名：内容里的 id 不变，文件名跟着人看得懂的名字走。
    #[test]
    fn rename_renames_the_file_but_keeps_the_id() {
        let (conn, dir) = setup();
        let svc = PageService::new(&conn, dir.path(), dir.path().join("trash"));
        let pid = seeded_project(&conn, "P");
        let p = create_named(&svc, &pid, "旧名字");
        assert!(page_files(&dir, &pid)
            .iter()
            .any(|f| f.starts_with("旧名字--")));

        svc.rename(RenamePage {
            id: p.id.clone(),
            name: "新名字".into(),
        })
        .unwrap();
        let files = page_files(&dir, &pid);
        assert_eq!(files.len(), 1);
        assert!(files[0].starts_with("新名字--"), "{files:?}");
        assert!(files[0].contains(&p.id[..8]), "{files:?}");
    }
}
