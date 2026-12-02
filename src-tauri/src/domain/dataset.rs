use serde::{Deserialize, Serialize};

/// 数据集的来源。**开放的**：内核只认下面三种，其余由来源插件注册
/// （`services::datasource`）。库里存的、IPC 上传的都是纯字符串。
///
/// 读路径不看注册表：插件没装（公开版打开内部版的工作区）时，那个数据集照常可读可查，
/// 只是新建 / 记来源这类要插件干活的操作会被拒。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(from = "String", into = "String")]
pub enum SourceKind {
    File,
    Manual,
    /// 复合（派生）：数据不是从外部导进来的，而是**由别的数据集的版本算出来的**
    /// （§4A：加工/复合的产物落成一个普通数据集，于是它能被项目引用、被分析、上页面）。
    Derived,
    /// 插件来源（或插件没装时读到的未知来源）：原样保留字符串。
    Other(String),
}

impl SourceKind {
    pub fn as_str(&self) -> &str {
        match self {
            SourceKind::File => "file",
            SourceKind::Manual => "manual",
            SourceKind::Derived => "derived",
            SourceKind::Other(s) => s,
        }
    }

    /// 内核自己能处理的来源（不需要任何插件）。
    pub fn is_core(&self) -> bool {
        !matches!(self, SourceKind::Other(_))
    }
}

impl From<&str> for SourceKind {
    fn from(s: &str) -> Self {
        match s {
            "file" => SourceKind::File,
            "manual" => SourceKind::Manual,
            "derived" => SourceKind::Derived,
            other => SourceKind::Other(other.to_string()),
        }
    }
}

impl From<String> for SourceKind {
    fn from(s: String) -> Self {
        SourceKind::from(s.as_str())
    }
}

impl From<SourceKind> for String {
    fn from(k: SourceKind) -> Self {
        k.as_str().to_string()
    }
}

impl std::fmt::Display for SourceKind {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

/// A workspace-level dataset. Projects reference it through `ProjectDatasetLink`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Dataset {
    pub id: String,
    pub name: String,
    pub source_kind: SourceKind,
    pub latest_version_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    /// Import configuration (sheet, header row, field overrides) persisted as JSON.
    pub import_config_json: String,
    /// Soft-delete flag — archived datasets are hidden from lists but their
    /// data is preserved. (Not yet exposed in the UI; delete is blocked while
    /// references exist.)
    pub archived: bool,
}

#[derive(Debug, Clone)]
pub struct CreateDataset {
    pub name: String,
    pub source_kind: SourceKind,
}

/// A project's reference to a workspace dataset (many-to-many).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectDatasetLink {
    pub id: String,
    pub project_id: String,
    pub dataset_id: String,
    pub alias: Option<String>,
    pub description: Option<String>,
    pub added_at: String,
}

/// Input for adding a dataset reference to a project.
#[derive(Debug, Clone)]
pub struct AddProjectDatasetLink {
    pub project_id: String,
    pub dataset_id: String,
    pub alias: Option<String>,
    pub description: Option<String>,
}

/// Typed usage/dependency summary returned before a dataset delete.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatasetUsage {
    pub dataset_id: String,
    pub reference_count: u64,
    /// project_ids referencing this dataset (workspace / link ownership).
    pub referenced_by_projects: Vec<String>,
    /// Names of the referencing projects (for display).
    pub referenced_by_project_names: Vec<String>,
    pub has_versions: bool,
    pub version_count: u64,
    pub ready_version_count: u64,
    pub has_import_jobs: bool,
    pub import_job_count: u64,
}
