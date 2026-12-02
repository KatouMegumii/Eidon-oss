use crate::error::AppError;
use serde::{Deserialize, Serialize};

/// Terminal and non-terminal states of an import job.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum JobStatus {
    /// Queued, not yet picked up by the executor.
    Pending,
    /// Actively running in a background thread.
    Running,
    /// Successfully wrote a DatasetVersion.
    Completed,
    /// Permanent failure; error_code / error_message populated.
    Failed,
    /// User requested cancellation before completion.
    Cancelled,
    /// App was killed while the job was running; requires retry.
    Interrupted,
}

impl JobStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            JobStatus::Pending => "pending",
            JobStatus::Running => "running",
            JobStatus::Completed => "completed",
            JobStatus::Failed => "failed",
            JobStatus::Cancelled => "cancelled",
            JobStatus::Interrupted => "interrupted",
        }
    }

    pub fn is_terminal(&self) -> bool {
        matches!(
            self,
            JobStatus::Completed
                | JobStatus::Failed
                | JobStatus::Cancelled
                | JobStatus::Interrupted
        )
    }
}

impl TryFrom<&str> for JobStatus {
    type Error = String;
    fn try_from(s: &str) -> Result<Self, String> {
        match s {
            "pending" => Ok(JobStatus::Pending),
            "running" => Ok(JobStatus::Running),
            "completed" => Ok(JobStatus::Completed),
            "failed" => Ok(JobStatus::Failed),
            "cancelled" => Ok(JobStatus::Cancelled),
            "interrupted" => Ok(JobStatus::Interrupted),
            other => Err(format!("unknown job status: {other}")),
        }
    }
}

/// Full persisted representation of an import job.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportJob {
    pub id: String,
    pub dataset_id: String,
    pub version_id: String,
    pub source_kind: String,
    pub status: JobStatus,
    pub progress: u8,
    pub current_step: Option<String>,
    pub rows_processed: i64,
    pub total_rows: Option<i64>,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub created_at: String,
    pub started_at: Option<String>,
    pub finished_at: Option<String>,
    pub cancelled_at: Option<String>,
}

impl ImportJob {
    pub fn assert_cancellable(&self) -> Result<(), AppError> {
        if self.status.is_terminal() {
            return Err(AppError::InvalidInput(format!(
                "job {} is already in terminal state {:?}",
                self.id, self.status
            )));
        }
        Ok(())
    }
}

/// Input for creating a new job row.
#[derive(Debug, Clone)]
pub struct CreateImportJob {
    pub dataset_id: String,
    pub version_id: String,
    pub source_kind: String,
}

/// Progress update emitted by the background worker.
#[derive(Debug, Clone)]
pub struct UpdateJobProgress {
    pub id: String,
    pub progress: u8,
    pub current_step: String,
    pub rows_processed: i64,
}

/// Successful terminal transition.
#[derive(Debug, Clone)]
pub struct CompleteJob {
    pub id: String,
    pub rows_processed: i64,
}

/// Failure terminal transition.
#[derive(Debug, Clone)]
pub struct FailJob {
    pub id: String,
    pub error_code: String,
    pub error_message: String,
}
