//! 数据库 / MCP / HTTP API 导入的来源快照（OS-04b；HTTP 2026-12-04）：内核自己注册进 `DataSourceRegistry` 的三种来源。
//! HTTP 的「查询」是请求的 JSON 描述（`http::HttpRequest`），存进同一列。
//!
//! 导入复用文件流水线（结果先写成临时 CSV），临时文件不是来源；真正的来源是「哪条连接、哪句查询」。
//! 快照落在 `dataset_source_details` 现成的 `mcp_query` / `mcp_connection` 两列（一直空着没用）：
//! `mcp_query` = 查询原文，`mcp_connection` = `{id, label, connector}` 的 JSON。刷新就是拿它再跑一遍。

use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::domain::data_connection::{
    ConnectorKind, SOURCE_KIND_DATABASE, SOURCE_KIND_HTTP, SOURCE_KIND_MCP,
};
use crate::domain::source_detail::UpsertSourceDetail;
use crate::error::AppError;
use crate::repo::source_detail::{SourceDetailRepository, SqliteSourceDetailRepo};
use crate::services::datasource::{DataSourceAdapter, DataSourceRegistry, PreparedOrigin};

/// 前端在 `start_file_import` 的 `origin.detail` 里带来的东西。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct QueryOrigin {
    pub connection_id: String,
    pub connection_label: String,
    pub connector: ConnectorKind,
    pub query: String,
}

/// 落进 `mcp_connection` 的那份（不含查询原文）。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub struct ConnectionRef {
    pub id: String,
    pub label: String,
    pub connector: ConnectorKind,
}

const MAX_QUERY_CHARS: usize = 100_000;

struct QuerySource {
    kind: &'static str,
}

impl DataSourceAdapter for QuerySource {
    fn kind(&self) -> &'static str {
        self.kind
    }

    fn prepare_origin(&self, detail: serde_json::Value) -> Result<PreparedOrigin, AppError> {
        let origin: QueryOrigin = serde_json::from_value(detail)
            .map_err(|e| AppError::InvalidInput(format!("{} origin: {e}", self.kind)))?;
        if origin.connector.source_kind() != self.kind {
            return Err(AppError::InvalidInput(format!(
                "connector {} does not belong to source {}",
                origin.connector.as_str(),
                self.kind
            )));
        }
        if origin.query.trim().is_empty() || origin.query.chars().count() > MAX_QUERY_CHARS {
            return Err(AppError::InvalidInput("来源查询为空或过长".into()));
        }
        if origin.connector == ConnectorKind::Http {
            // 刷新时要照着再跑：存之前先确认它读得回来
            super::http::HttpRequest::parse(&origin.query)?;
        }
        let kind = self.kind;
        let reference = serde_json::to_string(&ConnectionRef {
            id: origin.connection_id,
            label: origin.connection_label.chars().take(120).collect(),
            connector: origin.connector,
        })
        .map_err(|e| AppError::Internal(format!("serialize origin: {e}")))?;
        let query = origin.query;
        Ok(Box::new(move |conn, dataset_id| {
            SqliteSourceDetailRepo(conn).upsert(UpsertSourceDetail {
                dataset_id: dataset_id.to_string(),
                source_kind: kind.to_string(),
                mcp_query: Some(query),
                mcp_connection: Some(reference),
                ..Default::default()
            })?;
            Ok(())
        }))
    }
}

/// 内核来源：启动时注册（内部插件之前）。
pub fn register(registry: &DataSourceRegistry) -> Result<(), AppError> {
    registry.register(Arc::new(QuerySource {
        kind: SOURCE_KIND_DATABASE,
    }))?;
    registry.register(Arc::new(QuerySource {
        kind: SOURCE_KIND_MCP,
    }))?;
    registry.register(Arc::new(QuerySource {
        kind: SOURCE_KIND_HTTP,
    }))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn workspace_db_with_dataset(id: &str) -> rusqlite::Connection {
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::migrations::run(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO datasets (id, name, source_kind, created_at, updated_at) VALUES (?1, 'd', 'database', datetime('now'), datetime('now'))",
            [id],
        )
        .unwrap();
        conn
    }

    #[test]
    fn records_connection_and_query_as_the_origin() {
        let registry = DataSourceRegistry::new();
        register(&registry).unwrap();
        assert!(registry.creatable("database").is_ok());
        let prepared = registry
            .prepare_origin(
                "database",
                serde_json::json!({
                    "connection_id": "conn-1", "connection_label": "生产库",
                    "connector": "postgres", "query": "SELECT 1"
                }),
            )
            .unwrap();
        let conn = workspace_db_with_dataset("ds1");
        prepared(&conn, "ds1").unwrap();
        let detail = SqliteSourceDetailRepo(&conn)
            .get_for_dataset("ds1")
            .unwrap()
            .unwrap();
        assert_eq!(detail.source_kind, "database");
        assert_eq!(detail.mcp_query.as_deref(), Some("SELECT 1"));
        let reference: ConnectionRef =
            serde_json::from_str(detail.mcp_connection.as_deref().unwrap()).unwrap();
        assert_eq!(reference.id, "conn-1");
        assert_eq!(reference.connector, ConnectorKind::Postgres);
    }

    #[test]
    fn http_origin_keeps_the_request_and_refuses_an_unreadable_one() {
        let registry = DataSourceRegistry::new();
        register(&registry).unwrap();
        assert!(registry.creatable("http").is_ok());
        let request = r#"{"method":"GET","path":"orders","records_path":"data"}"#;
        let prepared = registry
            .prepare_origin(
                "http",
                serde_json::json!({
                    "connection_id": "conn-h", "connection_label": "订单接口",
                    "connector": "http", "query": request
                }),
            )
            .unwrap();
        let conn = workspace_db_with_dataset("ds1");
        prepared(&conn, "ds1").unwrap();
        let detail = SqliteSourceDetailRepo(&conn)
            .get_for_dataset("ds1")
            .unwrap()
            .unwrap();
        assert_eq!(detail.source_kind, "http");
        assert_eq!(detail.mcp_query.as_deref(), Some(request));
        let bad = registry.prepare_origin(
            "http",
            serde_json::json!({
                "connection_id": "c", "connection_label": "x",
                "connector": "http", "query": "{\"path\":\"../admin\"}"
            }),
        );
        assert!(bad.is_err());
    }

    #[test]
    fn refuses_a_connector_from_the_other_source() {
        let registry = DataSourceRegistry::new();
        register(&registry).unwrap();
        let err = registry
            .prepare_origin(
                "mcp",
                serde_json::json!({
                    "connection_id": "c", "connection_label": "x",
                    "connector": "mysql", "query": "SELECT 1"
                }),
            )
            .err()
            .unwrap();
        assert!(err.user_message().contains("does not belong"));
    }
}
