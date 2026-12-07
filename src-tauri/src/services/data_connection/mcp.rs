//! 通用 MCP 连接器（OS-04b）：任意 Streamable HTTP MCP 服务，只要它的查询工具返回 `{columns, rows}`。
//!
//! 认证三种：无 / 固定 Bearer / OAuth（授权码 + PKCE，可动态注册；token 存 Keychain、过期自动续）。
//! 这里不拿 DB 锁：密钥由调用方取好传进来；续期后的新 token 作为返回值交回去，由调用方存。

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::domain::data_connection::{McpAuth, McpConfig, McpOAuthConfig};
use crate::error::AppError;
use crate::services::mcp_client::{table_from_tool_result, McpSession};
use crate::services::oauth_pkce;

use super::drivers::RowSink;

/// 通用 MCP 的 OAuth 回调（端口与插件的回调错开：17836 / 18090 已被占用）。
const CALLBACK: oauth_pkce::Callback<'static> = oauth_pkce::Callback {
    port: 18091,
    path: "/oauth/callback",
    title: "MCP 数据源",
};

/// 提前多久续期（秒）。
const REFRESH_MARGIN_SECS: i64 = 60;

/// OAuth 模式下存在 Keychain 里的那份 JSON。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OAuthTokens {
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: Option<String>,
    #[serde(default)]
    pub expires_at: Option<i64>,
    pub client_id: String,
}

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn http() -> Result<reqwest::Client, AppError> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| AppError::Internal(format!("http client: {e}")))
}

fn tokens_from(set: oauth_pkce::TokenSet, client_id: String) -> OAuthTokens {
    OAuthTokens {
        access_token: set.access_token,
        refresh_token: set.refresh_token,
        expires_at: set.expires_in.map(|s| now_secs() + s as i64),
        client_id,
    }
}

/// 开浏览器授权一次，返回要存进 Keychain 的 JSON。
pub async fn authorize(cfg: &McpConfig) -> Result<String, AppError> {
    let oauth = cfg
        .oauth
        .as_ref()
        .ok_or_else(|| AppError::InvalidInput("这条连接没有配置 OAuth".into()))?;
    authorize_oauth(oauth, &cfg.url).await
}

/// OAuth 授权码 + PKCE（MCP 与 HTTP API 共用）：`resource` 是要访问的那个服务的地址。
pub async fn authorize_oauth(oauth: &McpOAuthConfig, resource: &str) -> Result<String, AppError> {
    let client = http()?;
    let client_id = match (&oauth.client_id, &oauth.register_url) {
        (Some(id), _) => id.clone(),
        (None, Some(register)) => {
            oauth_pkce::register_client(&client, register, &CALLBACK.redirect_uri()).await?
        }
        (None, None) => {
            return Err(AppError::InvalidInput(
                "OAuth 需要注册地址或 client_id 其中之一".into(),
            ))
        }
    };
    let set = oauth_pkce::authorize_and_exchange(
        &client,
        &oauth_pkce::AuthorizeRequest {
            authorize_url: &oauth.authorize_url,
            token_url: &oauth.token_url,
            client_id: &client_id,
            scope: oauth.scope.as_deref(),
            resource: Some(resource),
        },
        CALLBACK,
        oauth_pkce::open_in_browser,
    )
    .await?;
    serde_json::to_string(&tokens_from(set, client_id))
        .map_err(|e| AppError::Internal(format!("serialize tokens: {e}")))
}

/// 这次调用用的请求头；OAuth 的 token 快过期就先续，续出来的新 JSON 一并返回（调用方存）。
async fn auth_headers(
    cfg: &McpConfig,
    secret: Option<&str>,
) -> Result<(Vec<(String, String)>, Option<String>), AppError> {
    match cfg.auth {
        McpAuth::None => Ok((Vec::new(), None)),
        McpAuth::Bearer => {
            let token =
                secret.ok_or_else(|| AppError::InvalidInput("这条连接还没填 token".into()))?;
            Ok((
                vec![("Authorization".into(), format!("Bearer {token}"))],
                None,
            ))
        }
        McpAuth::Oauth => {
            let oauth = cfg.oauth.as_ref();
            let (value, renewed) = oauth_bearer(oauth, secret).await?;
            Ok((vec![("Authorization".into(), value)], renewed))
        }
    }
}

/// OAuth 模式的 `Authorization` 值；token 快过期就先续，续出来的新 JSON 一并返回（调用方存）。
/// MCP 与 HTTP API 共用。
pub async fn oauth_bearer(
    oauth: Option<&McpOAuthConfig>,
    secret: Option<&str>,
) -> Result<(String, Option<String>), AppError> {
    {
        {
            let raw = secret.ok_or_else(|| {
                AppError::InvalidInput("这条连接还没授权：到设置 → 数据接入点「授权」".into())
            })?;
            let mut tokens: OAuthTokens = serde_json::from_str(raw)
                .map_err(|_| AppError::InvalidInput("已存的授权读不出来，请重新授权".into()))?;
            let mut renewed = None;
            let expiring = tokens
                .expires_at
                .is_some_and(|e| e - now_secs() < REFRESH_MARGIN_SECS);
            if expiring {
                let (Some(refresh), Some(oauth)) = (tokens.refresh_token.clone(), oauth) else {
                    return Err(AppError::InvalidInput("授权已过期，请重新授权".into()));
                };
                let set =
                    oauth_pkce::refresh(&http()?, &oauth.token_url, &tokens.client_id, &refresh)
                        .await
                        .map_err(|e| {
                            AppError::InvalidInput(format!(
                                "续期失败，请重新授权（{}）",
                                e.user_message()
                            ))
                        })?;
                let keep_refresh = tokens.refresh_token.clone();
                tokens = tokens_from(set, tokens.client_id.clone());
                if tokens.refresh_token.is_none() {
                    tokens.refresh_token = keep_refresh;
                }
                renewed = Some(
                    serde_json::to_string(&tokens)
                        .map_err(|e| AppError::Internal(format!("serialize tokens: {e}")))?,
                );
            }
            Ok((format!("Bearer {}", tokens.access_token), renewed))
        }
    }
}

/// 一个工具调用的参数：固定参数 + SQL。
fn tool_arguments(cfg: &McpConfig, sql: &str) -> Value {
    let mut args = cfg.extra_args.clone().unwrap_or_default();
    args.insert(cfg.sql_arg.clone(), Value::String(sql.to_string()));
    Value::Object(args)
}

fn cell(v: &Value) -> Option<String> {
    match v {
        Value::Null => None,
        Value::String(s) => Some(s.clone()),
        other => Some(other.to_string()),
    }
}

/// 测试：握手 + 列工具，确认配置的查询工具在。返回说明与续期后的新密钥（如有）。
pub async fn test(
    cfg: &McpConfig,
    secret: Option<&str>,
) -> Result<(String, Option<String>), AppError> {
    let (headers, renewed) = auth_headers(cfg, secret).await?;
    let client = http()?;
    let mut session = McpSession::new(&client, &cfg.url, headers);
    session.initialize().await?;
    let tools = session.list_tools().await?;
    if !tools.iter().any(|t| t.name == cfg.tool) {
        let names: Vec<&str> = tools.iter().map(|t| t.name.as_str()).take(8).collect();
        return Err(AppError::InvalidInput(format!(
            "服务上没有工具「{}」。它提供的是：{}",
            cfg.tool,
            if names.is_empty() {
                "（空）".to_string()
            } else {
                names.join("、")
            }
        )));
    }
    Ok((format!("已连接，找到工具「{}」", cfg.tool), renewed))
}

/// 跑一句 SQL：工具结果一次性回来（MCP 没有流），交给 `sink`。返回续期后的新密钥（如有）。
pub async fn run(
    cfg: &McpConfig,
    secret: Option<&str>,
    sql: &str,
    sink: &mut dyn RowSink,
) -> Result<Option<String>, AppError> {
    let (headers, renewed) = auth_headers(cfg, secret).await?;
    let client = http()?;
    let mut session = McpSession::new(&client, &cfg.url, headers);
    session.initialize().await?;
    let result = session
        .call_tool(&cfg.tool, tool_arguments(cfg, sql))
        .await?;
    let (columns, rows) = table_from_tool_result(&result)?;
    sink.columns(columns)?;
    for r in &rows {
        if !sink.row(r.iter().map(cell).collect())? {
            break;
        }
    }
    Ok(renewed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg(auth: McpAuth) -> McpConfig {
        McpConfig {
            url: "https://mcp.example.com/mcp".into(),
            auth,
            oauth: None,
            tool: "run_sql".into(),
            sql_arg: "query".into(),
            extra_args: Some(
                serde_json::json!({ "engine": "trino" })
                    .as_object()
                    .cloned()
                    .unwrap(),
            ),
        }
    }

    #[test]
    fn arguments_merge_fixed_args_with_the_sql() {
        let args = tool_arguments(&cfg(McpAuth::None), "SELECT 1");
        assert_eq!(
            args,
            serde_json::json!({ "engine": "trino", "query": "SELECT 1" })
        );
    }

    #[tokio::test]
    async fn headers_follow_the_auth_mode() {
        let (h, renewed) = auth_headers(&cfg(McpAuth::None), None).await.unwrap();
        assert!(h.is_empty() && renewed.is_none());
        assert!(auth_headers(&cfg(McpAuth::Bearer), None).await.is_err());
        let (h, _) = auth_headers(&cfg(McpAuth::Bearer), Some("t0k"))
            .await
            .unwrap();
        assert_eq!(
            h,
            vec![("Authorization".to_string(), "Bearer t0k".to_string())]
        );

        let fresh = serde_json::to_string(&OAuthTokens {
            access_token: "acc".into(),
            refresh_token: None,
            expires_at: Some(now_secs() + 3600),
            client_id: "c".into(),
        })
        .unwrap();
        let (h, renewed) = auth_headers(&cfg(McpAuth::Oauth), Some(&fresh))
            .await
            .unwrap();
        assert_eq!(h[0].1, "Bearer acc");
        assert!(renewed.is_none(), "a fresh token is not refreshed");

        let expired_without_refresh = serde_json::to_string(&OAuthTokens {
            access_token: "acc".into(),
            refresh_token: None,
            expires_at: Some(now_secs() - 10),
            client_id: "c".into(),
        })
        .unwrap();
        let err = auth_headers(&cfg(McpAuth::Oauth), Some(&expired_without_refresh))
            .await
            .unwrap_err();
        assert!(err.user_message().contains("重新授权"));
    }

    #[test]
    fn cells_keep_nulls_and_stringify_numbers() {
        assert_eq!(cell(&Value::Null), None);
        assert_eq!(cell(&serde_json::json!(1.5)).as_deref(), Some("1.5"));
        assert_eq!(cell(&serde_json::json!("x")).as_deref(), Some("x"));
    }
}
