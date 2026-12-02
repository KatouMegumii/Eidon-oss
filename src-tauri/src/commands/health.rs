use crate::error::CommandResult;
use crate::services::health::{HealthService, HealthStatus};
use crate::state::AppState;
use tauri::State;

/// Returns the application health status.
/// No file/db I/O — delegates entirely to `HealthService`.
#[tauri::command]
pub fn health_check(_state: State<'_, AppState>) -> CommandResult<HealthStatus> {
    HealthService::check()
}
