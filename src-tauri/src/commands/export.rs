use crate::error::{AppError, CommandResult};

/// Write a UTF-8 text file to a user-chosen path (e.g. CSV export via the
/// native save dialog). The path comes from the dialog plugin, so it is
/// user-consented; we just persist the given content.
#[tauri::command]
pub fn write_text_file(path: String, content: String) -> CommandResult<()> {
    std::fs::write(&path, content).map_err(AppError::from)?;
    Ok(())
}
