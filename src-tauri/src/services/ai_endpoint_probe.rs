//! 对任意 AI 端点的两个只读探测（OS-04）：列模型、测一次真调用。NETWORK ONLY。
//!
//! 两者都按端点自己的协议拼路径与鉴权头（与代理同一份 [`ai_proxy::with_auth`]），
//! 主机只来自库里那一行，不来自 webview。
//!
//! 「测试」要真发一次**带工具**的请求：助手靠工具调用干活，而不少 OpenAI 兼容模型
//! 连得上、能聊，就是不会调工具 —— 只测连通性会把这种端点误报成可用。

use std::time::Duration;

use serde::Serialize;

use crate::domain::ai_endpoint::{AiEndpoint, EndpointProtocol};
use crate::error::AppError;
use crate::services::ai_proxy::with_auth;

const PROBE_TIMEOUT: Duration = Duration::from_secs(30);

/// 模型列表里的一项。
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub struct EndpointModel {
    pub id: String,
    pub name: String,
}

/// 一次测试的结果：连没连上、会不会调工具，各自如实报。
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub struct EndpointTestResult {
    pub model: String,
    /// 模型按要求调用了探测工具。
    pub tool_call: bool,
    /// 给人看的一句话（成功 / 为什么不行）。
    pub message: String,
}

fn client() -> Result<reqwest::Client, AppError> {
    reqwest::Client::builder()
        .timeout(PROBE_TIMEOUT)
        .build()
        .map_err(|e| AppError::Internal(format!("http client: {e}")))
}

/// 模型列表的路径：Anthropic 的 base URL 不带版本段，OpenAI 兼容的带（见 `ai_proxy::allowed_paths`）。
fn models_path(protocol: EndpointProtocol) -> &'static str {
    match protocol {
        EndpointProtocol::Anthropic => "/v1/models",
        EndpointProtocol::Openai => "/models",
    }
}

fn call_path(protocol: EndpointProtocol) -> &'static str {
    match protocol {
        EndpointProtocol::Anthropic => "/v1/messages",
        EndpointProtocol::Openai => "/chat/completions",
    }
}

fn url(endpoint: &AiEndpoint, path: &str) -> String {
    format!("{}{path}", endpoint.base_url.trim_end_matches('/'))
}

/// 列端点的模型。服务没实现 `/models` 时报错 —— 调用方据此退回手填的默认模型。
pub async fn list_models(
    endpoint: &AiEndpoint,
    token: Option<&str>,
) -> Result<Vec<EndpointModel>, AppError> {
    let (status, text) = fetch_models(endpoint, token).await?;
    models_from(status, &text)
}

/// 发一次 `/models`，原样交回状态与正文（401 时调用方可以换 token 再来一次）。
pub(crate) async fn fetch_models(
    endpoint: &AiEndpoint,
    token: Option<&str>,
) -> Result<(reqwest::StatusCode, String), AppError> {
    let resp = with_auth(
        client()?.get(url(endpoint, models_path(endpoint.protocol))),
        endpoint.protocol,
        token,
    )
    .send()
    .await
    .map_err(|e| AppError::Internal(format!("读取模型列表失败：{e}")))?;
    let status = resp.status();
    Ok((status, resp.text().await.unwrap_or_default()))
}

pub(crate) fn models_from(
    status: reqwest::StatusCode,
    text: &str,
) -> Result<Vec<EndpointModel>, AppError> {
    if !status.is_success() {
        return Err(AppError::Internal(format!(
            "读取模型列表失败（{status}）：{}",
            crate::error::redact_body(text)
        )));
    }
    Ok(parse_models(text))
}

/// `{data:[…]}` / `{models:[…]}` / 裸数组都认；每项取 id 与显示名。
pub fn parse_models(text: &str) -> Vec<EndpointModel> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(text) else {
        return Vec::new();
    };
    let items = v
        .as_array()
        .or_else(|| v.get("data").and_then(|d| d.as_array()))
        .or_else(|| v.get("models").and_then(|d| d.as_array()))
        .cloned()
        .unwrap_or_default();
    let str_of = |it: &serde_json::Value, keys: &[&str]| {
        keys.iter()
            .find_map(|k| it.get(*k).and_then(|x| x.as_str()))
            .unwrap_or("")
            .to_string()
    };
    items
        .iter()
        .filter_map(|it| {
            // Ollama 原生接口给的是 `name`，OpenAI 给 `id`，Anthropic 给 `id` + `display_name`。
            let id = str_of(it, &["id", "model", "name"]);
            if id.is_empty() {
                return None;
            }
            let name = str_of(it, &["display_name", "name"]);
            Some(EndpointModel {
                name: if name.is_empty() { id.clone() } else { name },
                id,
            })
        })
        .collect()
}

/// 探测工具：让模型调用它一次。名字和参数都极简，任何会调工具的模型都该做得到。
const PROBE_TOOL: &str = "report_status";

fn probe_body(protocol: EndpointProtocol, model: &str) -> serde_json::Value {
    let prompt = "Call the report_status tool with status set to \"ok\". Do not reply with text.";
    let schema = serde_json::json!({
        "type": "object",
        "properties": { "status": { "type": "string" } },
        "required": ["status"]
    });
    match protocol {
        EndpointProtocol::Anthropic => serde_json::json!({
            "model": model,
            "max_tokens": 256,
            "messages": [{ "role": "user", "content": prompt }],
            "tools": [{ "name": PROBE_TOOL, "description": "Report status.", "input_schema": schema }],
            "tool_choice": { "type": "any" }
        }),
        EndpointProtocol::Openai => serde_json::json!({
            "model": model,
            "max_tokens": 256,
            "messages": [{ "role": "user", "content": prompt }],
            "tools": [{
                "type": "function",
                "function": { "name": PROBE_TOOL, "description": "Report status.", "parameters": schema }
            }],
            "tool_choice": "required"
        }),
    }
}

/// 响应里有没有调到探测工具。
pub fn called_probe_tool(protocol: EndpointProtocol, response: &serde_json::Value) -> bool {
    match protocol {
        EndpointProtocol::Anthropic => response
            .get("content")
            .and_then(|c| c.as_array())
            .is_some_and(|blocks| {
                blocks.iter().any(|b| {
                    b.get("type").and_then(|t| t.as_str()) == Some("tool_use")
                        && b.get("name").and_then(|n| n.as_str()) == Some(PROBE_TOOL)
                })
            }),
        EndpointProtocol::Openai => response
            .pointer("/choices/0/message/tool_calls")
            .and_then(|c| c.as_array())
            .is_some_and(|calls| {
                calls.iter().any(|c| {
                    c.pointer("/function/name").and_then(|n| n.as_str()) == Some(PROBE_TOOL)
                })
            }),
    }
}

/// 对端点发一次带工具的真调用。连不上 / 鉴权失败 → `Err`；连上了但不会调工具 →
/// `Ok(tool_call: false)`，由界面如实说"能聊，但助手用不了"。
pub async fn test_call(
    endpoint: &AiEndpoint,
    token: Option<&str>,
    model: &str,
) -> Result<EndpointTestResult, AppError> {
    let (status, text) = send_test(endpoint, token, model).await?;
    test_result(endpoint.protocol, status, &text, model)
}

/// 发那一次测试调用，原样交回状态与正文（401 时调用方可以换 token 再来一次）。
pub(crate) async fn send_test(
    endpoint: &AiEndpoint,
    token: Option<&str>,
    model: &str,
) -> Result<(reqwest::StatusCode, String), AppError> {
    let model = model.trim();
    if model.is_empty() {
        return Err(AppError::InvalidInput("请先选一个模型再测试".into()));
    }
    let resp = with_auth(
        client()?.post(url(endpoint, call_path(endpoint.protocol))),
        endpoint.protocol,
        token,
    )
    .json(&probe_body(endpoint.protocol, model))
    .send()
    .await
    .map_err(|e| AppError::Internal(format!("连接失败：{e}")))?;
    let status = resp.status();
    Ok((status, resp.text().await.unwrap_or_default()))
}

pub(crate) fn test_result(
    protocol: EndpointProtocol,
    status: reqwest::StatusCode,
    text: &str,
    model: &str,
) -> Result<EndpointTestResult, AppError> {
    if !status.is_success() {
        let hint = match status.as_u16() {
            401 | 403 => "，请检查 API Key",
            404 => "，请检查地址与协议（OpenAI 兼容的地址一般以 /v1 结尾）",
            _ => "",
        };
        return Err(AppError::Internal(format!(
            "请求失败（{status}）{hint}：{}",
            crate::error::redact_body(text)
        )));
    }
    let body: serde_json::Value = serde_json::from_str(text)
        .map_err(|_| AppError::Internal("响应不是 JSON，地址可能不对".into()))?;
    let tool_call = called_probe_tool(protocol, &body);
    Ok(EndpointTestResult {
        model: model.trim().to_string(),
        tool_call,
        message: if tool_call {
            "连接正常，模型会调用工具".into()
        } else {
            "连接正常，但模型没有调用工具：助手的大部分能力会用不了，建议换一个模型".into()
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_common_model_list_shapes() {
        let openai = r#"{"object":"list","data":[{"id":"gpt-4o","object":"model"}]}"#;
        assert_eq!(
            parse_models(openai),
            vec![EndpointModel {
                id: "gpt-4o".into(),
                name: "gpt-4o".into()
            }]
        );
        let anthropic = r#"{"data":[{"id":"claude-x","display_name":"Claude X"}]}"#;
        assert_eq!(parse_models(anthropic)[0].name, "Claude X");
        let ollama = r#"{"models":[{"name":"qwen3:8b"}]}"#;
        assert_eq!(parse_models(ollama)[0].id, "qwen3:8b");
        assert!(parse_models("not json").is_empty());
        assert!(parse_models(r#"{"data":[{"object":"model"}]}"#).is_empty());
    }

    #[test]
    fn paths_match_each_protocols_base_url_convention() {
        assert_eq!(models_path(EndpointProtocol::Anthropic), "/v1/models");
        assert_eq!(models_path(EndpointProtocol::Openai), "/models");
        assert_eq!(call_path(EndpointProtocol::Anthropic), "/v1/messages");
        assert_eq!(call_path(EndpointProtocol::Openai), "/chat/completions");
    }

    #[test]
    fn probe_body_forces_a_tool_call() {
        let a = probe_body(EndpointProtocol::Anthropic, "m");
        assert_eq!(a["tool_choice"]["type"], "any");
        assert_eq!(a["tools"][0]["name"], PROBE_TOOL);
        let o = probe_body(EndpointProtocol::Openai, "m");
        assert_eq!(o["tool_choice"], "required");
        assert_eq!(o["tools"][0]["function"]["name"], PROBE_TOOL);
    }

    #[test]
    fn detects_the_probe_tool_call_per_protocol() {
        let a_yes = serde_json::json!({ "content": [
            { "type": "text", "text": "ok" },
            { "type": "tool_use", "name": PROBE_TOOL, "input": { "status": "ok" } }
        ]});
        let a_no = serde_json::json!({ "content": [{ "type": "text", "text": "ok" }] });
        assert!(called_probe_tool(EndpointProtocol::Anthropic, &a_yes));
        assert!(!called_probe_tool(EndpointProtocol::Anthropic, &a_no));

        let o_yes = serde_json::json!({ "choices": [{ "message": { "tool_calls": [
            { "type": "function", "function": { "name": PROBE_TOOL, "arguments": "{}" } }
        ]}}]});
        let o_no = serde_json::json!({ "choices": [{ "message": { "content": "ok" } }] });
        assert!(called_probe_tool(EndpointProtocol::Openai, &o_yes));
        assert!(!called_probe_tool(EndpointProtocol::Openai, &o_no));
        // 协议对不上就不算（不能拿 OpenAI 的响应当 Anthropic 判）
        assert!(!called_probe_tool(EndpointProtocol::Anthropic, &o_yes));
    }
}
