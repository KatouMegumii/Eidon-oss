//! 项目目录的命名与定位。
//!
//! 目录名 = `<名字 slug>--<id 前 8 位>`（与页面文件、会话文件同一套配方）：
//! Finder 里一眼能认出是哪个项目，id 又保证改名 / 重名都不会撞。
//!
//! 老工作区里目录名是裸 UUID（P1/P2 布局），`resolve` 两代都认：
//! 先按 `--<id8>` 后缀找，再按裸 id 找；启动时 `ensure_named_dirs` 把老的改成新名字。

use std::fs;
use std::path::{Path, PathBuf};

use crate::error::AppError;

/// 文件名 / 目录名里那段人类可读部分的长度上限（按字符，不切半个汉字）。
const MAX_SLUG_CHARS: usize = 40;

pub fn short_id(id: &str) -> String {
    id.chars().take(8).collect()
}

/// 把名字压成能进文件名的形式：保留字母、数字、汉字、`-`、`_`，其余换成 `-`。
pub fn slug(name: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    let mut chars = 0usize;
    for ch in name.trim().chars() {
        if chars >= MAX_SLUG_CHARS {
            break;
        }
        if ch.is_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch);
            last_dash = ch == '-';
            chars += 1;
        } else if !last_dash {
            out.push('-');
            last_dash = true;
            chars += 1;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "project".to_string()
    } else {
        trimmed
    }
}

/// `测试项目2--b2aa57fb`
pub fn dir_name(name: &str, id: &str) -> String {
    format!("{}--{}", slug(name), short_id(id))
}

/// 这个目录名是不是这个项目的（新命名 / 裸 id 两代都认）。
fn matches_id(dir_name: &str, id: &str) -> bool {
    if dir_name == id {
        return true;
    }
    match dir_name.rsplit_once("--") {
        Some((_, suffix)) => suffix == short_id(id),
        None => false,
    }
}

/// 找一个项目已有的目录（可能是新命名，也可能是老的裸 UUID）。
pub fn find_existing(projects_dir: &Path, id: &str) -> Option<PathBuf> {
    let exact = projects_dir.join(id);
    if exact.is_dir() {
        return Some(exact);
    }
    for entry in fs::read_dir(projects_dir).ok()?.flatten() {
        if !entry.path().is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if matches_id(&name, id) {
            return Some(entry.path());
        }
    }
    None
}

/// 解析成目录路径：已存在就返回它，否则返回新命名下的**预期**路径（建目录时用）。
///
/// 不缓存：`projects/` 只有几十个目录，读一次目录远比维护一份会因改名 / 删除
/// 而失效的缓存便宜（P2 的 `page_index` 才是需要缓存的那一层）。
pub fn resolve(projects_dir: &Path, id: &str) -> PathBuf {
    find_existing(projects_dir, id).unwrap_or_else(|| projects_dir.join(id))
}

/// 改名 / 新建时算出目标目录；已存在同名目录时保持原样（避免无谓 rename）。
pub fn target_dir(projects_dir: &Path, id: &str, name: &str) -> PathBuf {
    projects_dir.join(dir_name(name, id))
}

/// 把一个项目目录改成 `<名字>--<id8>`；已经是这个名字就什么都不做。
///
/// 目录正在被读写时 rename 也安全（同一文件系统上原子），返回新路径。
pub fn rename_to(projects_dir: &Path, id: &str, name: &str) -> Result<PathBuf, AppError> {
    let Some(current) = find_existing(projects_dir, id) else {
        // 目录还没建（老工作区里可能压根没有）：交给调用方按需创建。
        return Ok(target_dir(projects_dir, id, name));
    };
    let target = target_dir(projects_dir, id, name);
    if current == target {
        return Ok(current);
    }
    if target.exists() {
        return Err(AppError::Internal(format!(
            "项目目录目标已存在，拒绝覆盖：{}",
            target.display()
        )));
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(&current, &target).map_err(|e| {
        AppError::Internal(format!(
            "项目目录改名失败（{} → {}）：{e}",
            current.display(),
            target.display()
        ))
    })?;
    tracing::info!(project_id = %id, from = %current.display(), to = %target.display(), "project dir renamed");
    Ok(target)
}

/// 启动时把所有项目目录改成可读名字（幂等）。返回改了几个。
pub fn ensure_named_dirs(
    projects_dir: &Path,
    projects: &[(String, String)],
) -> Result<usize, AppError> {
    let mut renamed = 0;
    for (id, name) in projects {
        let Some(current) = find_existing(projects_dir, id) else {
            continue;
        };
        let target = target_dir(projects_dir, id, name);
        if current == target {
            continue;
        }
        match rename_to(projects_dir, id, name) {
            Ok(_) => renamed += 1,
            Err(e) => tracing::warn!(project_id = %id, error = %e, "project dir rename skipped"),
        }
    }
    Ok(renamed)
}

/// 清掉工作区里的历史垃圾（P1 之前 `projects/data/versions/` 那套布局留下的 parquet，
/// 以及 Finder 写进来的 `.DS_Store`）。挪进 `.eidon/trash/`，不直接删。
///
/// 安全判据：`projects/data` 只有在**不是**某个项目目录时才动它
/// （正常情况下项目目录名是 `<名字>--<id8>`，不会恰好叫 `data`）。
pub fn sweep_workspace_litter(projects_dir: &Path) -> Result<usize, AppError> {
    let mut moved = 0usize;
    let trash = projects_dir
        .parent()
        .map(|root| root.join(".eidon").join("trash"))
        .unwrap_or_else(|| PathBuf::from(".eidon/trash"));

    let legacy = projects_dir.join("data");
    if legacy.is_dir() && !legacy.join("project.json").exists() {
        fs::create_dir_all(&trash)?;
        let dest = trash.join(format!("legacy-projects-data-{}", now_secs()));
        match fs::rename(&legacy, &dest) {
            Ok(()) => {
                moved += 1;
                tracing::info!(from = %legacy.display(), to = %dest.display(), "legacy projects/data moved to trash");
            }
            Err(e) => {
                tracing::warn!(from = %legacy.display(), error = %e, "legacy dir move failed")
            }
        }
    }

    for dir in [
        projects_dir.to_path_buf(),
        projects_dir
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_default(),
    ] {
        let ds = dir.join(".DS_Store");
        if ds.is_file() {
            let _ = fs::remove_file(&ds);
        }
    }
    Ok(moved)
}

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn slug_keeps_readable_parts_and_caps_length() {
        assert_eq!(slug("测试项目2"), "测试项目2");
        assert_eq!(slug("My Project / v2"), "My-Project-v2");
        assert_eq!(slug("   "), "project");
        assert_eq!(slug("///"), "project");
        assert_eq!(slug(&"长".repeat(100)).chars().count(), MAX_SLUG_CHARS);
    }

    #[test]
    fn dir_name_carries_the_short_id() {
        assert_eq!(
            dir_name("测试项目2", "b2aa57fb-5089-4e4c"),
            "测试项目2--b2aa57fb"
        );
    }

    #[test]
    fn resolves_both_naming_generations() {
        let dir = TempDir::new().unwrap();
        let id = "b2aa57fb-5089-4e4c-90cd-5ba707e560f2";

        // 老布局：裸 UUID
        fs::create_dir_all(dir.path().join(id)).unwrap();
        assert_eq!(resolve(dir.path(), id), dir.path().join(id));

        // 新布局
        let new_dir = dir.path().join("测试项目2--b2aa57fb");
        fs::create_dir_all(&new_dir).unwrap();
        fs::remove_dir(dir.path().join(id)).unwrap();
        assert_eq!(resolve(dir.path(), id), new_dir);
    }

    #[test]
    fn rename_moves_the_directory_and_is_idempotent() {
        let dir = TempDir::new().unwrap();
        let id = "aaaa1111-2222-3333-4444-555566667777";
        fs::create_dir_all(dir.path().join(id).join("pages")).unwrap();

        let moved = rename_to(dir.path(), id, "经营看板").unwrap();
        assert_eq!(moved, dir.path().join("经营看板--aaaa1111"));
        assert!(moved.join("pages").is_dir());
        assert!(!dir.path().join(id).exists());

        // 再跑一次不动
        let again = rename_to(dir.path(), id, "经营看板").unwrap();
        assert_eq!(again, moved);
    }

    #[test]
    fn sweep_moves_legacy_data_dir_to_trash_but_keeps_a_real_project() {
        let dir = TempDir::new().unwrap();
        let projects = dir.path().join("projects");
        fs::create_dir_all(projects.join("data/versions")).unwrap();
        fs::write(dir.path().join(".DS_Store"), b"x").unwrap();

        assert_eq!(sweep_workspace_litter(&projects).unwrap(), 1);
        assert!(!projects.join("data").exists());
        assert!(!dir.path().join(".DS_Store").exists());
        assert!(dir.path().join(".eidon/trash").is_dir());

        // 真的项目目录叫 data 也不会被搬走（有 project.json）
        fs::create_dir_all(projects.join("data")).unwrap();
        fs::write(projects.join("data/project.json"), b"{}").unwrap();
        assert_eq!(sweep_workspace_litter(&projects).unwrap(), 0);
        assert!(projects.join("data/project.json").exists());
    }

    #[test]
    fn ensure_named_dirs_renames_only_what_needs_it() {
        let dir = TempDir::new().unwrap();
        let a = (
            "aaaa1111-2222-3333-4444-555566667777".to_string(),
            "甲".to_string(),
        );
        let b = (
            "bbbb1111-2222-3333-4444-555566667777".to_string(),
            "乙".to_string(),
        );
        fs::create_dir_all(dir.path().join(&a.0)).unwrap();
        fs::create_dir_all(dir.path().join("乙--bbbb1111")).unwrap();

        let renamed = ensure_named_dirs(dir.path(), &[a.clone(), b.clone()]).unwrap();
        assert_eq!(renamed, 1);
        assert!(dir.path().join("甲--aaaa1111").is_dir());
        assert!(dir.path().join("乙--bbbb1111").is_dir());
    }
}
