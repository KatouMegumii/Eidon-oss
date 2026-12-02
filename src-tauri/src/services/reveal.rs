//! 在系统文件管理器里"显示"某个路径。
//!
//! 工作区是用户可见的文件夹（`services::workspace`），所以"显示工作区"是真的打开那个目录。
//! 页面 / 会话目前仍落在工作区库里，它们的"在 Finder 中显示"暂时指向那个库文件；
//! P2 把页面落成文件之后，页面那条会改成显示页面文件本身。
//!
//! 会话与页面两条入口共用这一份（原来它写在 `services/agent_session.rs` 里）。

use crate::error::AppError;

/// 在系统文件管理器里显示这份共享的数据库文件（`open -R` / `explorer /select` / `xdg-open`）。
pub fn reveal_database_file(path: &std::path::Path) -> Result<(), AppError> {
    reveal_in_file_manager(path)
}

/// 在 Finder / 资源管理器里选中这个路径（目录就是打开它）。
pub fn reveal_in_file_manager(path: &std::path::Path) -> Result<(), AppError> {
    if !path.exists() {
        return Err(AppError::Internal("路径不存在".into()));
    }
    let shown = path.display().to_string();
    let (cmd, args) = if cfg!(target_os = "macos") {
        ("open", vec!["-R".to_string(), shown])
    } else if cfg!(target_os = "windows") {
        ("explorer.exe", vec![format!("/select,{shown}")])
    } else {
        // Linux 的文件管理器没有统一的"选中某个文件"参数，退到打开父目录
        // （目录本身就打开它自己）。
        let parent = path.parent().unwrap_or(path).display().to_string();
        ("xdg-open", vec![parent])
    };
    std::process::Command::new(cmd)
        .args(&args)
        .spawn()
        .map_err(|e| AppError::Internal(format!("打开文件管理器失败：{e}")))?;
    Ok(())
}
