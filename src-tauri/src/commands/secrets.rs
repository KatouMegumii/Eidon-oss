//! 密钥存储的状态（设置页据此决定要不要提示「密钥未受系统保护」）。

use crate::error::CommandResult;
use crate::services::keychain::{self, Protection};

#[tauri::command(rename_all = "snake_case")]
pub fn secret_storage_status() -> CommandResult<Protection> {
    Ok(keychain::protection()?)
}
