//! 启动失败时的恢复路径（2026-11-17，Step 02）。
//!
//! `workspace::bootstrap` 现在会在"上次的工作区不见了 / 清单坏了 / 版本太新"时
//! 如实报错，而不是悄悄落到默认工作区 —— 但那时 Tauri 还没起来，前端没有地方显示。
//! 所以这一步用**原生对话框**（rfd）接住：
//!
//! - 说明是哪个路径、为什么打不开；
//! - 「打开其他工作区…」让用户选一个目录（里面是工作区就直接用，是空文件夹就问要不要新建）；
//! - 「退出」就退出，绝不在半迁移 / 空库上写数据。
//!
//! 这里不依赖 Tauri 的 AppHandle：对话框必须在 `tauri::Builder::run` 之前就能用。

use std::path::{Path, PathBuf};

use rfd::{FileDialog, MessageButtons, MessageDialog, MessageDialogResult, MessageLevel};

use crate::error::AppError;
use crate::services::workspace;

/// 打开工作区，打不开就进恢复循环。返回时工作区一定已经开好。
pub fn bootstrap_or_recover() -> workspace::Bootstrap {
    let app_dir = match workspace::app_data_dir() {
        Ok(dir) => dir,
        Err(e) => fatal("Eidon 无法启动", &format!("应用数据目录不可用：{e}")),
    };

    loop {
        match workspace::bootstrap() {
            Ok(boot) => return boot,
            Err(err) => {
                let Some(root) = pick_workspace(&err) else {
                    std::process::exit(1);
                };
                if let Err(e) = adopt(&app_dir, &root) {
                    error_dialog(
                        "这个文件夹还是打不开",
                        &format!("{}\n\n{}", root.display(), e),
                    );
                }
            }
        }
    }
}

fn fatal(title: &str, detail: &str) -> ! {
    let _ = MessageDialog::new()
        .set_title(title)
        .set_level(MessageLevel::Error)
        .set_description(detail)
        .set_buttons(MessageButtons::Ok)
        .show();
    std::process::exit(1);
}

fn error_dialog(title: &str, detail: &str) {
    let _ = MessageDialog::new()
        .set_title(title)
        .set_level(MessageLevel::Error)
        .set_description(detail)
        .set_buttons(MessageButtons::Ok)
        .show();
}

/// 把"打不开"讲清楚，并给一次换工作区的机会。`None` = 用户选择退出。
fn pick_workspace(err: &AppError) -> Option<PathBuf> {
    const PICK: &str = "打开其他工作区…";
    const QUIT: &str = "退出";

    let detail = format!(
        "Eidon 打不开上次的工作区。\n\n{err}\n\n\
         可以选另一个工作区文件夹；如果那个文件夹就是你要恢复的数据，\
         先确认它还在（移动硬盘挂载了吗？）。"
    );
    let result = MessageDialog::new()
        .set_title("Eidon 无法打开工作区")
        .set_level(MessageLevel::Error)
        .set_description(&detail)
        .set_buttons(MessageButtons::OkCancelCustom(PICK.into(), QUIT.into()))
        .show();

    let proceed = match &result {
        MessageDialogResult::Ok => true,
        MessageDialogResult::Custom(label) => label == PICK,
        _ => false,
    };
    if !proceed {
        return None;
    }

    FileDialog::new()
        .set_title("选择一个 Eidon 工作区文件夹")
        .pick_folder()
}

/// 用户选了一个目录：是工作区就直接用；是空目录就问要不要新建。
fn adopt(app_dir: &Path, root: &Path) -> Result<(), AppError> {
    if workspace::read_manifest(root)?.is_some() {
        workspace::adopt(app_dir, root)?;
        return Ok(());
    }

    let result = MessageDialog::new()
        .set_title("新建工作区？")
        .set_level(MessageLevel::Warning)
        .set_description(format!(
            "{} 还不是 Eidon 工作区。\n\n要在这个文件夹里新建一个吗？\
             （只能选空文件夹；已有文件时会被拒绝，不会覆盖）",
            root.display()
        ))
        .set_buttons(MessageButtons::YesNo)
        .show();
    if result != MessageDialogResult::Yes {
        return Err(AppError::InvalidInput(
            "没有选择可用的工作区（这个文件夹不是工作区）".into(),
        ));
    }

    let name = root
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| "我的工作区".to_string());
    workspace::create_at(root, &name, None)?;
    workspace::adopt(app_dir, root)?;
    Ok(())
}
