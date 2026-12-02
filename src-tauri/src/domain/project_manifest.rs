use serde::{Deserialize, Serialize};

/// Minimal manifest written to `project.json` inside the project directory.
/// Non-exhaustive — future fields added here, not in `Project` domain type.
#[derive(Debug, Serialize, Deserialize)]
pub struct ProjectManifest {
    pub id: String,
    pub name: String,
    pub schema_version: u32,
    pub created_at: String,
}
