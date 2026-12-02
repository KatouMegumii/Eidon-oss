use serde::{Deserialize, Serialize};

/// Snapshot of where a dataset's data came from, captured at import time.
/// The lineage graph renders this instead of reading the source live, so
/// the origin stays visible even after the file moved or was deleted.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub struct DatasetSourceDetail {
    pub id: String,
    pub dataset_id: String,
    pub source_kind: String,
    pub file_path: Option<String>,
    pub file_name: Option<String>,
    pub file_size_bytes: Option<i64>,
    pub file_modified_at: Option<String>,
    pub encoding: Option<String>,
    pub sheet_name: Option<String>,
    pub delimiter: Option<String>,
    pub paste_preview: Option<String>,
    pub mcp_query: Option<String>,
    pub mcp_connection: Option<String>,
    /// 插件来源自己的快照（报表、筛选…），由插件在读的时候给出；内核不认识里面是什么。
    /// 插件没装、或内核来源 → `None`。不落在内核的列里（见 `services::datasource::OriginSnapshot`）。
    #[serde(default)]
    pub origin: Option<serde_json::Value>,
    /// 源端按自身上限截断过：这个数据集不是全量，事实要比导入弹窗活得久。由插件给出。
    #[serde(default)]
    pub source_truncated: bool,
    pub created_at: String,
    pub updated_at: String,
}

/// Input for upserting a source snapshot (all optional fields default to None).
#[derive(Debug, Clone, Default)]
pub struct UpsertSourceDetail {
    pub dataset_id: String,
    pub source_kind: String,
    pub file_path: Option<String>,
    pub file_name: Option<String>,
    pub file_size_bytes: Option<i64>,
    pub file_modified_at: Option<String>,
    pub encoding: Option<String>,
    pub sheet_name: Option<String>,
    pub delimiter: Option<String>,
    pub paste_preview: Option<String>,
    pub mcp_query: Option<String>,
    pub mcp_connection: Option<String>,
}
