//! Streamable HTTP MCP 客户端（内核，OS-04b）。
//!
//! 只做数据源要的那几步：`initialize` → `tools/list` / `tools/call`。鉴权与额外请求头由调用方给
//! （通用 MCP 连接器给 Bearer；插件的预设可以再加自己的请求头），这里不认识任何具体服务。
//!
//! 响应体可能是 JSON，也可能是 SSE（`data:` 行），两种都认。工具执行失败时 MCP 回的是
//! 200 + `result.isError`，原因是一段纯文本 —— 要如实带出来（见 [`mcp_tool_json`]）。

use serde_json::{json, Value};

use crate::error::{redact_body, AppError};

/// MCP 协议版本：与服务端协商时报的那个（2024-11-05 是 Streamable HTTP 之前最广泛支持的一版）。
pub const PROTOCOL_VERSION: &str = "2024-11-05";

/// Parse a Streamable HTTP MCP response body (JSON or SSE `data:` lines).
pub fn parse_mcp_response(text: &str) -> Result<Value, AppError> {
    let trimmed = text.trim_start();
    if trimmed.starts_with("event:") || trimmed.starts_with("data:") || trimmed.contains("\ndata:")
    {
        let mut data = String::new();
        for line in text.lines() {
            let l = line.trim_start();
            if let Some(rest) = l.strip_prefix("data:") {
                data.push_str(rest.trim());
            }
        }
        if data.is_empty() {
            return Err(AppError::Internal("MCP SSE 响应缺少 data".into()));
        }
        return serde_json::from_str(&data)
            .map_err(|e| AppError::Internal(format!("SSE data 解析失败：{e}")));
    }
    serde_json::from_str(text).map_err(|e| AppError::Internal(format!("MCP 响应解析失败：{e}")))
}

/// 取 MCP **工具调用**的 JSON 结果，把"服务端说了什么"如实带出来。
///
/// JSON-RPC 的 `error`、工具的 `isError`、以及"压根不是 JSON"三种情况分别说清楚，
/// 正文一律过 `redact_body`（可能带 token / 长 id）。
pub fn mcp_tool_json(call: &Value, tool: &str) -> Result<Value, AppError> {
    if let Some(err) = call.get("error") {
        if !err.is_null() {
            let code = err["code"].as_i64().unwrap_or(0);
            let msg = err["message"].as_str().unwrap_or("未知错误");
            let detail = err["data"].as_str().unwrap_or("");
            return Err(AppError::Internal(if detail.is_empty() {
                format!("{tool} 调用失败（{code}）：{msg}")
            } else {
                format!(
                    "{tool} 调用失败（{code}）：{msg} —— {}",
                    redact_body(detail)
                )
            }));
        }
    }
    let text = call["result"]["content"][0]["text"]
        .as_str()
        .ok_or_else(|| AppError::Internal(format!("{tool} 缺少 result.content[0].text")))?;
    match serde_json::from_str::<Value>(text) {
        Ok(v) => Ok(v),
        Err(e) => {
            let is_error = call["result"]["isError"].as_bool().unwrap_or(false);
            let detail = redact_body(text);
            Err(AppError::Internal(if is_error {
                format!("{tool} 执行失败：{detail}")
            } else {
                format!("{tool} 返回的不是 JSON（{e}）：{detail}")
            }))
        }
    }
}

/// 一个 MCP 工具的描述（`tools/list` 的一项）。
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub struct McpToolInfo {
    pub name: String,
    pub description: String,
    pub input_schema: Option<Value>,
}

/// 一次 MCP 会话：同一个地址、同一组请求头；`initialize` 之后记住服务端给的会话 id。
pub struct McpSession<'a> {
    client: &'a reqwest::Client,
    url: &'a str,
    headers: Vec<(String, String)>,
    session_id: Option<String>,
}

impl<'a> McpSession<'a> {
    /// `headers` 里放鉴权（`Authorization: Bearer …`）与服务要的业务头；值是密钥，**不进日志**。
    pub fn new(client: &'a reqwest::Client, url: &'a str, headers: Vec<(String, String)>) -> Self {
        Self {
            client,
            url,
            headers,
            session_id: None,
        }
    }

    /// One MCP JSON-RPC POST. Returns the decoded body and the server's session id (if any).
    pub async fn rpc(&mut self, method: &str, params: Value) -> Result<Value, AppError> {
        let body = json!({ "jsonrpc": "2.0", "id": "eidon", "method": method, "params": params });
        let mut req = self
            .client
            .post(self.url)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json, text/event-stream")
            .json(&body);
        for (k, v) in &self.headers {
            req = req.header(k.as_str(), v.as_str());
        }
        if let Some(sid) = &self.session_id {
            req = req.header("mcp-session-id", sid.as_str());
        }
        let resp = req
            .send()
            .await
            .map_err(|e| AppError::Internal(format!("MCP {method} 请求失败：{e}")))?;
        if let Some(sid) = resp
            .headers()
            .get("mcp-session-id")
            .and_then(|v| v.to_str().ok())
        {
            self.session_id = Some(sid.to_string());
        }
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(AppError::Internal(format!(
                "MCP {method} -> {status}: {}",
                redact_body(&text)
            )));
        }
        parse_mcp_response(&text)
    }

    pub async fn initialize(&mut self) -> Result<Value, AppError> {
        self.rpc(
            "initialize",
            json!({
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": { "name": "eidon", "version": "1.0" }
            }),
        )
        .await
    }

    pub async fn list_tools(&mut self) -> Result<Vec<McpToolInfo>, AppError> {
        let v = self.rpc("tools/list", json!({})).await?;
        let arr = v["result"]["tools"]
            .as_array()
            .ok_or_else(|| AppError::Internal("MCP tools/list 缺少 result.tools".into()))?;
        Ok(arr
            .iter()
            .filter_map(|t| {
                Some(McpToolInfo {
                    name: t["name"].as_str()?.to_string(),
                    description: t["description"].as_str().unwrap_or("").to_string(),
                    input_schema: t.get("inputSchema").cloned(),
                })
            })
            .collect())
    }

    /// 调一个工具，返回工具结果里那段 JSON（失败原因按 [`mcp_tool_json`] 带出来）。
    pub async fn call_tool(&mut self, name: &str, arguments: Value) -> Result<Value, AppError> {
        let call = self
            .rpc(
                "tools/call",
                json!({ "name": name, "arguments": arguments }),
            )
            .await?;
        mcp_tool_json(&call, name)
    }
}

/// 从工具结果里读出一张表：`{columns, rows}`。
///
/// `columns` 可以是字符串数组，也可以是 `{name}` 对象数组；`rows` 可以是数组的数组（按列序），
/// 也可以是对象数组（按列名取）。这是通用 MCP 数据源对服务端的**唯一**要求。
pub fn table_from_tool_result(v: &Value) -> Result<(Vec<String>, Vec<Vec<Value>>), AppError> {
    let columns: Vec<String> = v["columns"]
        .as_array()
        .ok_or_else(|| AppError::InvalidInput("工具结果里没有 columns 数组".into()))?
        .iter()
        .filter_map(|c| {
            c.as_str()
                .map(String::from)
                .or_else(|| c["name"].as_str().map(String::from))
        })
        .collect();
    if columns.is_empty() {
        return Err(AppError::InvalidInput("工具结果的 columns 是空的".into()));
    }
    let rows = v["rows"]
        .as_array()
        .ok_or_else(|| AppError::InvalidInput("工具结果里没有 rows 数组".into()))?
        .iter()
        .map(|r| match r {
            Value::Array(cells) => cells.clone(),
            Value::Object(map) => columns
                .iter()
                .map(|c| map.get(c).cloned().unwrap_or(Value::Null))
                .collect(),
            other => vec![other.clone()],
        })
        .collect();
    Ok((columns, rows))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_sse_and_plain_json_bodies() {
        let sse = "event: message\ndata: {\"result\":{\"ok\":true}}\n\n";
        assert_eq!(parse_mcp_response(sse).unwrap()["result"]["ok"], true);
        assert_eq!(parse_mcp_response("{\"result\":1}").unwrap()["result"], 1);
        assert!(parse_mcp_response("event: x\n\n").is_err());
    }

    #[test]
    fn table_accepts_string_or_object_columns_and_rows() {
        let v = json!({ "columns": ["a", {"name": "b"}], "rows": [[1, "x"], {"b": "y", "a": 2}] });
        let (cols, rows) = table_from_tool_result(&v).unwrap();
        assert_eq!(cols, vec!["a", "b"]);
        assert_eq!(rows[0], vec![json!(1), json!("x")]);
        assert_eq!(rows[1], vec![json!(2), json!("y")]);
    }

    #[test]
    fn table_says_what_is_missing() {
        let err = table_from_tool_result(&json!({ "rows": [] })).unwrap_err();
        assert!(err.user_message().contains("columns"));
        let err = table_from_tool_result(&json!({ "columns": ["a"] })).unwrap_err();
        assert!(err.user_message().contains("rows"));
    }
}
