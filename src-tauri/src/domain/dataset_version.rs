use crate::error::AppError;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VersionStatus {
    Creating,
    Ready,
    Failed,
}

impl VersionStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            VersionStatus::Creating => "creating",
            VersionStatus::Ready => "ready",
            VersionStatus::Failed => "failed",
        }
    }
}

impl TryFrom<&str> for VersionStatus {
    type Error = String;
    fn try_from(s: &str) -> Result<Self, String> {
        match s {
            "creating" => Ok(VersionStatus::Creating),
            "ready" => Ok(VersionStatus::Ready),
            "failed" => Ok(VersionStatus::Failed),
            other => Err(format!("unknown version status: {other}")),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatasetVersion {
    pub id: String,
    pub dataset_id: String,
    pub version_num: u32,
    pub status: VersionStatus,
    pub row_count: Option<i64>,
    pub file_path: Option<String>,
    pub error_message: Option<String>,
    pub created_at: String,
    pub ready_at: Option<String>,
}

impl DatasetVersion {
    /// Guard: returns Err if any core field of a ready version is about to be mutated.
    pub fn assert_mutable(&self) -> Result<(), AppError> {
        if self.status == VersionStatus::Ready {
            return Err(AppError::InvalidInput(format!(
                "dataset version {} is ready and cannot be modified",
                self.id
            )));
        }
        Ok(())
    }
}

#[derive(Debug, Clone)]
pub struct CreateDatasetVersion {
    pub dataset_id: String,
    pub version_num: u32,
}

/// Used to transition a `creating` version to `ready`.
#[derive(Debug, Clone)]
pub struct FinalizeVersion {
    pub id: String,
    pub row_count: i64,
    pub file_path: String,
}

/// Used to transition a `creating` version to `failed`.
#[derive(Debug, Clone)]
pub struct FailVersion {
    pub id: String,
    pub error_message: String,
}
