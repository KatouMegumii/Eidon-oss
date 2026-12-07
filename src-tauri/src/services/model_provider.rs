//! 模型提供方注册表（OS-04c，`docs/ENGINEERING.md` §7）。
//!
//! 端点一律是 `protocol + base_url + 模型列表`，区别只在 **token 从哪来**：
//! - `ai_endpoints.provider` 为空 → 手填，存在密钥存储里（内核的做法）。
//! - 非空 → 交给注册了这个 id 的提供方插件：按需换 / 续期 token，可选地给模型列表与额度。
//!
//! 内核不认识任何具体提供方；插件在启动时注册自己的提供方（内部版的 Coding Plan）。
//! 提供方没装（公开版打开内部版的数据）时，端点照常列出，取 token 报"插件未安装"。

use std::collections::HashMap;
use std::sync::{Arc, Mutex, RwLock};

use futures_util::future::BoxFuture;
use rusqlite::Connection;

use crate::domain::ai_endpoint::{AiEndpoint, EndpointQuota};
use crate::error::AppError;
use crate::services::ai_endpoint_probe::{self as probe, EndpointModel};

/// 提供方能用到的应用状态。只给全局库（身份会话 / 凭据快照都在里面），锁不跨 `.await`。
#[derive(Clone)]
pub struct ProviderCtx {
    pub global_db: Arc<Mutex<Connection>>,
}

/// 一个模型提供方。三个方法都是异步的（可能要联网换 token / 查额度）。
pub trait ModelProvider: Send + Sync {
    /// 落进 `ai_endpoints.provider` 的那个字符串。
    fn id(&self) -> &'static str;

    /// 这次请求用的 token。快过期就先续；`None` = 这个端点不需要 token。
    fn token<'a>(
        &'a self,
        ctx: &'a ProviderCtx,
        endpoint: &'a AiEndpoint,
    ) -> BoxFuture<'a, Result<Option<String>, AppError>>;

    /// 模型列表。`Ok(None)` = 用内核按协议拉的那份（默认）。
    fn models<'a>(
        &'a self,
        _ctx: &'a ProviderCtx,
        _endpoint: &'a AiEndpoint,
        _token: Option<&'a str>,
    ) -> BoxFuture<'a, Result<Option<Vec<EndpointModel>>, AppError>> {
        Box::pin(async { Ok(None) })
    }

    /// 服务端拒了上次给的 token（401）：**不管本地记的有效期**，强制换一个新的。
    /// `Ok(None)` = 换不了（默认）—— 调用方就把 401 如实交出去。
    fn refresh<'a>(
        &'a self,
        _ctx: &'a ProviderCtx,
        _endpoint: &'a AiEndpoint,
    ) -> BoxFuture<'a, Result<Option<String>, AppError>> {
        Box::pin(async { Ok(None) })
    }

    /// 额度。`Ok(None)` = 给不出（默认）。
    fn quota<'a>(
        &'a self,
        _ctx: &'a ProviderCtx,
        _endpoint: &'a AiEndpoint,
    ) -> BoxFuture<'a, Result<Option<EndpointQuota>, AppError>> {
        Box::pin(async { Ok(None) })
    }
}

/// 进程内的提供方表。启动时注册，之后只读。
#[derive(Default)]
pub struct ModelProviderRegistry {
    providers: RwLock<HashMap<&'static str, Arc<dyn ModelProvider>>>,
}

impl ModelProviderRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    /// 同一 id 注册两次是编程错误，直接报出来。
    pub fn register(&self, provider: Arc<dyn ModelProvider>) -> Result<(), AppError> {
        let mut map = self
            .providers
            .write()
            .map_err(|_| AppError::Internal("model provider registry poisoned".into()))?;
        let id = provider.id();
        if map.contains_key(id) {
            return Err(AppError::Internal(format!(
                "model provider '{id}' registered twice"
            )));
        }
        map.insert(id, provider);
        Ok(())
    }

    fn get(&self, id: &str) -> Result<Arc<dyn ModelProvider>, AppError> {
        self.providers
            .read()
            .map_err(|_| AppError::Internal("model provider registry poisoned".into()))?
            .get(id)
            .cloned()
            .ok_or_else(|| {
                AppError::InvalidInput(format!(
                    "这个端点的凭据由插件「{id}」提供，当前版本没有装这个插件"
                ))
            })
    }

    /// 端点的提供方（手填端点 = `None`）。
    pub fn provider_of(
        &self,
        endpoint: &AiEndpoint,
    ) -> Result<Option<Arc<dyn ModelProvider>>, AppError> {
        endpoint
            .provider
            .as_deref()
            .map(|id| self.get(id))
            .transpose()
    }
}

/// 端点这次请求用的 token：有提供方就问它，没有就读密钥存储里手填的那个。
pub async fn token_for(
    registry: &ModelProviderRegistry,
    ctx: &ProviderCtx,
    endpoint: &AiEndpoint,
) -> Result<Option<String>, AppError> {
    match registry.provider_of(endpoint)? {
        Some(p) => p.token(ctx, endpoint).await,
        None => crate::services::ai_endpoint::token_for(endpoint),
    }
}

/// 服务端拒了这个 token（401）时向提供方要一个新的；手填端点 / 提供方换不了 → `None`。
///
/// 为什么不只靠"快过期就先续"：本地记的有效期可能跟服务端对不上（服务端提前作废、
/// 别的进程换过一次），那时续期判定说"还早"，请求却一直 401 —— 只能让 401 自己触发一次强制换。
pub async fn refresh_after_rejection(
    registry: &ModelProviderRegistry,
    ctx: &ProviderCtx,
    endpoint: &AiEndpoint,
    status: reqwest::StatusCode,
) -> Result<Option<String>, AppError> {
    if status != reqwest::StatusCode::UNAUTHORIZED {
        return Ok(None);
    }
    match registry.provider_of(endpoint)? {
        Some(p) => p.refresh(ctx, endpoint).await,
        None => Ok(None),
    }
}

/// 端点的模型列表：提供方给就用它的，否则按协议拉 `/models`（被 401 就换一次 token 再拉）。
pub async fn models_for(
    registry: &ModelProviderRegistry,
    ctx: &ProviderCtx,
    endpoint: &AiEndpoint,
) -> Result<Vec<EndpointModel>, AppError> {
    let provider = registry.provider_of(endpoint)?;
    let token = token_for(registry, ctx, endpoint).await?;
    if let Some(p) = &provider {
        if let Some(models) = p.models(ctx, endpoint, token.as_deref()).await? {
            return Ok(models);
        }
    }
    let mut reply = probe::fetch_models(endpoint, token.as_deref()).await?;
    if let Some(fresh) = refresh_after_rejection(registry, ctx, endpoint, reply.0).await? {
        reply = probe::fetch_models(endpoint, Some(&fresh)).await?;
    }
    probe::models_from(reply.0, &reply.1)
}

/// 「测试」那一次真调用；被 401 就换一次 token 再试。
pub async fn test_for(
    registry: &ModelProviderRegistry,
    ctx: &ProviderCtx,
    endpoint: &AiEndpoint,
    model: &str,
) -> Result<probe::EndpointTestResult, AppError> {
    let token = token_for(registry, ctx, endpoint).await?;
    let mut reply = probe::send_test(endpoint, token.as_deref(), model).await?;
    if let Some(fresh) = refresh_after_rejection(registry, ctx, endpoint, reply.0).await? {
        reply = probe::send_test(endpoint, Some(&fresh), model).await?;
    }
    probe::test_result(endpoint.protocol, reply.0, &reply.1, model)
}

/// 端点的额度：只有提供方给得出（手填端点永远 `None`）。
pub async fn quota_for(
    registry: &ModelProviderRegistry,
    ctx: &ProviderCtx,
    endpoint: &AiEndpoint,
) -> Result<Option<EndpointQuota>, AppError> {
    match registry.provider_of(endpoint)? {
        Some(p) => p.quota(ctx, endpoint).await,
        None => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::ai_endpoint::EndpointProtocol;

    struct Fixed;

    impl ModelProvider for Fixed {
        fn id(&self) -> &'static str {
            "fixed"
        }
        fn token<'a>(
            &'a self,
            _ctx: &'a ProviderCtx,
            _endpoint: &'a AiEndpoint,
        ) -> BoxFuture<'a, Result<Option<String>, AppError>> {
            Box::pin(async { Ok(Some("from-provider".into())) })
        }
        fn quota<'a>(
            &'a self,
            _ctx: &'a ProviderCtx,
            _endpoint: &'a AiEndpoint,
        ) -> BoxFuture<'a, Result<Option<EndpointQuota>, AppError>> {
            Box::pin(async {
                Ok(Some(EndpointQuota {
                    plan: Some("b150".into()),
                    used: 42.0,
                    remaining: 108.0,
                    unit: "USD".into(),
                }))
            })
        }
    }

    fn endpoint(provider: Option<&str>) -> AiEndpoint {
        AiEndpoint {
            id: "e".into(),
            label: "E".into(),
            base_url: "https://e.example.com".into(),
            protocol: EndpointProtocol::Anthropic,
            default_model: None,
            secret_account: "ai:endpoint:mp-test-unset".into(),
            created_at: 0,
            last_used_at: None,
            has_token: false,
            provider: provider.map(String::from),
            icon: None,
        }
    }

    fn ctx() -> ProviderCtx {
        ProviderCtx {
            global_db: Arc::new(Mutex::new(Connection::open_in_memory().unwrap())),
        }
    }

    #[tokio::test]
    async fn provider_endpoints_ask_the_provider_and_manual_ones_the_store() {
        let registry = ModelProviderRegistry::new();
        registry.register(Arc::new(Fixed)).unwrap();
        let ctx = ctx();
        assert_eq!(
            token_for(&registry, &ctx, &endpoint(Some("fixed")))
                .await
                .unwrap()
                .as_deref(),
            Some("from-provider")
        );
        assert_eq!(
            token_for(&registry, &ctx, &endpoint(None)).await.unwrap(),
            None
        );
        let q = quota_for(&registry, &ctx, &endpoint(Some("fixed")))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(q.remaining, 108.0);
        assert!(quota_for(&registry, &ctx, &endpoint(None))
            .await
            .unwrap()
            .is_none());
    }

    #[tokio::test]
    async fn a_missing_plugin_is_reported_not_guessed() {
        let registry = ModelProviderRegistry::new();
        let err = token_for(&registry, &ctx(), &endpoint(Some("some_plugin")))
            .await
            .unwrap_err();
        assert!(err.user_message().contains("some_plugin"));
    }

    /// 本地记着"没过期"、服务端却回 401 的那种 token：提供方被要求强制换一次。
    struct Stale;

    impl ModelProvider for Stale {
        fn id(&self) -> &'static str {
            "stale"
        }
        fn token<'a>(
            &'a self,
            _ctx: &'a ProviderCtx,
            _endpoint: &'a AiEndpoint,
        ) -> BoxFuture<'a, Result<Option<String>, AppError>> {
            Box::pin(async { Ok(Some("stale-token".into())) })
        }
        fn refresh<'a>(
            &'a self,
            _ctx: &'a ProviderCtx,
            _endpoint: &'a AiEndpoint,
        ) -> BoxFuture<'a, Result<Option<String>, AppError>> {
            Box::pin(async { Ok(Some("fresh-token".into())) })
        }
    }

    /// 只认 `fresh-token` 的 `/v1/models`：别的 token 一律 401。
    async fn models_server() -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            for _ in 0..2 {
                let (mut sock, _) = listener.accept().await.unwrap();
                let mut buf = vec![0u8; 4096];
                let n = sock.read(&mut buf).await.unwrap();
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                let (status, body) = if req.contains("fresh-token") {
                    ("200 OK", r#"{"data":[{"id":"m1"}]}"#)
                } else {
                    ("401 Unauthorized", r#"{"error":{"message":"expired"}}"#)
                };
                let reply = format!(
                    "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
                sock.write_all(reply.as_bytes()).await.unwrap();
            }
        });
        format!("http://{addr}")
    }

    #[tokio::test]
    async fn a_401_makes_the_provider_refresh_once_and_retries() {
        let registry = ModelProviderRegistry::new();
        registry.register(Arc::new(Stale)).unwrap();
        let mut ep = endpoint(Some("stale"));
        ep.base_url = models_server().await;
        let models = models_for(&registry, &ctx(), &ep).await.unwrap();
        assert_eq!(models[0].id, "m1");
    }

    #[tokio::test]
    async fn only_a_401_on_a_provider_endpoint_asks_for_a_new_token() {
        let registry = ModelProviderRegistry::new();
        registry.register(Arc::new(Stale)).unwrap();
        let ctx = ctx();
        let unauthorized = reqwest::StatusCode::UNAUTHORIZED;
        let stale = endpoint(Some("stale"));
        assert!(
            refresh_after_rejection(&registry, &ctx, &stale, reqwest::StatusCode::OK)
                .await
                .unwrap()
                .is_none()
        );
        assert!(
            refresh_after_rejection(&registry, &ctx, &endpoint(None), unauthorized)
                .await
                .unwrap()
                .is_none(),
            "手填端点没有谁能换 token，401 原样交出去"
        );
        assert_eq!(
            refresh_after_rejection(&registry, &ctx, &stale, unauthorized)
                .await
                .unwrap()
                .as_deref(),
            Some("fresh-token")
        );
    }

    #[test]
    fn double_registration_is_an_error() {
        let registry = ModelProviderRegistry::new();
        registry.register(Arc::new(Fixed)).unwrap();
        assert!(registry.register(Arc::new(Fixed)).is_err());
    }
}
