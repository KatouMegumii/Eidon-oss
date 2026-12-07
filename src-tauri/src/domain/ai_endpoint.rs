//! AI endpoints (P7 · 拓展: multiple endpoints).
//!
//! The base URL used to be a hardcoded constant, so a user could not point the
//! assistant at anything else. This makes it data — with the legacy URL seeded
//! as the first endpoint so nothing changes for anyone who never touches it.

use serde::{Deserialize, Serialize};

/// 端点说的是哪种协议（OS-04）。决定代理放行的路径与鉴权头，前端据此选 `pi-ai` 的适配器。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum EndpointProtocol {
    /// Anthropic Messages：`POST /v1/messages`，`x-api-key` + `anthropic-version`，
    /// 再加一份 Bearer（网关多半只认它，见 `ai_proxy::with_auth`）。
    #[default]
    Anthropic,
    /// OpenAI Chat Completions：`POST /v1/chat/completions`，Bearer。
    Openai,
}

impl EndpointProtocol {
    pub fn as_str(&self) -> &'static str {
        match self {
            EndpointProtocol::Anthropic => "anthropic",
            EndpointProtocol::Openai => "openai",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "anthropic" => Some(EndpointProtocol::Anthropic),
            "openai" => Some(EndpointProtocol::Openai),
            _ => None,
        }
    }
}

/// One configured endpoint. **Never carries the token** — that lives in the
/// Keychain under `secret_account`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct AiEndpoint {
    pub id: String,
    pub label: String,
    pub base_url: String,
    pub protocol: EndpointProtocol,
    /// 手填的默认模型（拉不到模型列表的服务靠它）。
    pub default_model: Option<String>,
    /// Which Keychain account holds this endpoint's token.
    pub secret_account: String,
    pub created_at: i64,
    pub last_used_at: Option<i64>,
    /// Whether a token is actually present. Lets the UI say "还没配 token"
    /// instead of failing later with a confusing error.
    pub has_token: bool,
    /// 凭据来源：`None` = 手填；`Some(id)` = 由这个模型提供方插件给 token（OS-04c）。
    #[serde(default)]
    pub provider: Option<String>,
    /// 用户选的图标；`None` = 自动（S3，由命令层按 `services::icons` 填）。
    #[serde(default)]
    pub icon: Option<crate::services::icons::IconView>,
}

/// Create or update one endpoint. `token` is optional: omit it to keep the
/// stored one (editing a label must not silently wipe the credential).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct SaveAiEndpointRequest {
    pub id: String,
    pub label: String,
    pub base_url: String,
    /// 省略 = Anthropic（老前端只发这三项）。
    #[serde(default)]
    pub protocol: EndpointProtocol,
    #[serde(default)]
    pub default_model: Option<String>,
    #[serde(default)]
    pub token: Option<String>,
}

/// 一个端点的额度（OS-04c）：模型提供方给得出才有（公开版的手填端点一律没有）。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub struct EndpointQuota {
    /// 套餐名（例如 `b150`）；没有就不显示。
    pub plan: Option<String>,
    pub used: f64,
    pub remaining: f64,
    /// 计量单位（`USD` / `tokens` …），原样显示。
    pub unit: String,
}
