//! HTTP API 连接器（2026-12-04，规则见 `docs/ENGINEERING.md` §3）：调一个 REST 接口，JSON 变成表。
//!
//! 连接只存根地址与认证；每次取数的请求（方法 / 路径 / 参数 / 请求体 / 记录路径 / 分页）由导入向导给，
//! 以 JSON 存进来源快照（`mcp_query` 那一列），刷新就照着再跑一遍。
//!
//! 边界（每一条都有单测）：
//! - 只许 http(s)；路径只能接在根地址后面（拒绝绝对地址、`//`、`..`、`\`、查询串与锚点写进路径），
//!   拼好之后再核一次：主机 / 端口 / 协议不变、路径仍在根地址的路径之下；
//! - 重定向只许留在同一个主机上，最多 5 跳；
//! - 单次请求有超时，响应体有大小上限，页数有上限（到了上限还有下一页就报错，不悄悄截断）；
//! - 总行数沿用 [`super::sink::MAX_FETCH_ROWS`]（由 `CsvSink` 守）；用户可以另设「只取前 N 行」；
//! - 失败信息只带状态码与 [`crate::error::redact_body`] 过的响应体；请求头的值与 token 不进日志、不进错误。
//!
//! - 认证「浏览器登录」（S6）：带上 [`crate::services::browser_session`] 内存里那份会话的 Cookie
//!   （按 RFC 6265 逐个请求挑），可选的 CSRF 头；取数遇到 401 / 被重定向到别的主机 / 回来的是 HTML
//!   就把会话标成失效。自定义请求头不许叫 `Cookie`（要会话就用浏览器登录）。
//!
//! 这里不拿 DB 锁：密钥由调用方取好传进来；OAuth 续期后的新 token 作为返回值交回去，由调用方存。

use std::time::Duration;

use reqwest::header::{HeaderName, HeaderValue};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::domain::data_connection::{HttpAuth, HttpConfig};
use crate::error::{redact_body, AppError};

use super::drivers::RowSink;
use super::mcp;
use crate::services::browser_session::{self, rules};

/// 单次请求的超时。
const REQUEST_TIMEOUT: Duration = Duration::from_secs(60);
/// 单个响应体的大小上限。
pub const MAX_RESPONSE_BYTES: usize = 32 * 1024 * 1024;
/// 页数上限：缺省 / 最大。
pub const DEFAULT_MAX_PAGES: u32 = 100;
pub const MAX_PAGES_CAP: u32 = 1000;
const MAX_REDIRECTS: usize = 5;
const MAX_PATH_CHARS: usize = 2000;
const MAX_PARAMS: usize = 50;
/// 请求的 JSON 描述有多长（它会整份存进来源快照）。
const MAX_REQUEST_CHARS: usize = 100_000;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum HttpMethod {
    #[default]
    Get,
    Post,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct Param {
    pub name: String,
    pub value: String,
}

/// 分页：页码 + 每页条数 / 偏移 + 条数 / 游标。分页参数一律放在查询串里。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Pagination {
    #[default]
    None,
    Page {
        page_param: String,
        size_param: String,
        size: u32,
        /// 第一页是 0 还是 1（缺省 1）
        #[serde(default = "one")]
        start: u32,
    },
    Offset {
        offset_param: String,
        limit_param: String,
        limit: u32,
    },
    Cursor {
        /// 下一页 token 在响应 JSON 里的路径，如 `meta.next_cursor`
        cursor_path: String,
        /// 它放进哪个查询参数
        cursor_param: String,
    },
}

fn one() -> u32 {
    1
}

/// 一次取数的请求（导入向导里填，存进来源快照）。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct HttpRequest {
    #[serde(default)]
    pub method: HttpMethod,
    /// 接在根地址后面的相对路径。
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub params: Vec<Param>,
    /// POST 的 JSON 请求体。
    #[serde(default)]
    pub body: Option<Value>,
    /// 记录所在的路径（如 `data.items`）；空 = 响应本身就是数组。
    #[serde(default)]
    pub records_path: String,
    #[serde(default)]
    pub pagination: Pagination,
    #[serde(default)]
    pub max_pages: Option<u32>,
    /// 只取前 N 行（到了就停，不算错）。
    #[serde(default)]
    pub max_rows: Option<u64>,
}

impl HttpRequest {
    /// 从来源快照 / 向导传来的 JSON 读出来，并做不联网的校验。
    pub fn parse(raw: &str) -> Result<Self, AppError> {
        if raw.chars().count() > MAX_REQUEST_CHARS {
            return Err(AppError::InvalidInput("请求描述过长".into()));
        }
        let req: HttpRequest = serde_json::from_str(raw)
            .map_err(|e| AppError::InvalidInput(format!("请求描述读不出来：{e}")))?;
        req.validate()?;
        Ok(req)
    }

    fn validate(&self) -> Result<(), AppError> {
        check_relative_path(&self.path)?;
        if self.params.len() > MAX_PARAMS {
            return Err(AppError::InvalidInput(format!(
                "查询参数最多 {MAX_PARAMS} 个"
            )));
        }
        if self.params.iter().any(|p| p.name.trim().is_empty()) {
            return Err(AppError::InvalidInput("查询参数名不能为空".into()));
        }
        if self.method == HttpMethod::Get && self.body.is_some() {
            return Err(AppError::InvalidInput("GET 请求不能带请求体".into()));
        }
        if let Some(n) = self.max_pages {
            if n == 0 || n > MAX_PAGES_CAP {
                return Err(AppError::InvalidInput(format!(
                    "页数上限要在 1–{MAX_PAGES_CAP} 之间"
                )));
            }
        }
        if self.max_rows == Some(0) {
            return Err(AppError::InvalidInput("行数上限要大于 0".into()));
        }
        match &self.pagination {
            Pagination::None => {}
            Pagination::Page {
                page_param,
                size_param,
                size,
                ..
            } => {
                param_name(page_param, "页码参数")?;
                param_name(size_param, "每页条数参数")?;
                if *size == 0 {
                    return Err(AppError::InvalidInput("每页条数要大于 0".into()));
                }
            }
            Pagination::Offset {
                offset_param,
                limit_param,
                limit,
            } => {
                param_name(offset_param, "偏移参数")?;
                param_name(limit_param, "条数参数")?;
                if *limit == 0 {
                    return Err(AppError::InvalidInput("每页条数要大于 0".into()));
                }
            }
            Pagination::Cursor {
                cursor_path,
                cursor_param,
            } => {
                param_name(cursor_param, "游标参数")?;
                if cursor_path.trim().is_empty() {
                    return Err(AppError::InvalidInput("游标路径不能为空".into()));
                }
            }
        }
        Ok(())
    }
}

fn param_name(name: &str, what: &str) -> Result<(), AppError> {
    if name.trim().is_empty() {
        return Err(AppError::InvalidInput(format!("{what}不能为空")));
    }
    Ok(())
}

/// 路径的第一道关：只许相对路径，不许越出根地址。拼好之后 [`join_url`] 再核一次。
fn check_relative_path(path: &str) -> Result<(), AppError> {
    let p = path.trim();
    let bad = |why: &str| Err(AppError::InvalidInput(format!("路径不合法：{why}")));
    if p.chars().count() > MAX_PATH_CHARS {
        return bad("过长");
    }
    if p.contains("://") || p.starts_with("//") {
        return bad("只能填接在根地址后面的路径，不能是完整地址");
    }
    if p.contains('\\') || p.chars().any(char::is_control) {
        return bad("不能含反斜杠或控制字符");
    }
    if p.contains('?') || p.contains('#') {
        return bad("查询参数请填在「参数」里");
    }
    let lower = p.to_ascii_lowercase();
    if p.split('/').any(|seg| seg == ".." || seg == ".")
        || lower.contains("%2e%2e")
        || lower.contains("%2f")
        || lower.contains("%5c")
    {
        return bad("不能用 .. 或编码过的分隔符越出根地址");
    }
    Ok(())
}

/// 根地址 + 相对路径（不带参数），给浏览器登录的检测路径用。
pub(crate) fn join_path(base: &url::Url, path: &str) -> Result<url::Url, AppError> {
    join_url(base, path, &[])
}

/// 检测路径的格式（存连接时校验）。
pub(crate) fn check_path(path: &str) -> Result<(), AppError> {
    check_relative_path(path)
}

/// 根地址 + 相对路径 + 参数。拼好之后核：协议 / 主机 / 端口不变，路径仍在根地址的路径之下。
fn join_url(
    base: &url::Url,
    path: &str,
    params: &[(String, String)],
) -> Result<url::Url, AppError> {
    check_relative_path(path)?;
    let mut joined = base.clone();
    let base_path = base.path().trim_end_matches('/').to_string();
    let rel = path.trim().trim_start_matches('/');
    joined.set_path(&if rel.is_empty() {
        base.path().to_string()
    } else {
        format!("{base_path}/{rel}")
    });
    {
        let mut q = joined.query_pairs_mut();
        for (k, v) in params {
            q.append_pair(k, v);
        }
    }
    if joined.query() == Some("") {
        joined.set_query(None);
    }
    let same_origin = joined.scheme() == base.scheme()
        && joined.host_str() == base.host_str()
        && joined.port_or_known_default() == base.port_or_known_default();
    let under_base = joined.path() == base.path()
        || joined.path().starts_with(&format!("{base_path}/"))
        || base_path.is_empty();
    if !same_origin || !under_base {
        return Err(AppError::InvalidInput(
            "路径不合法：拼出来的地址越出了根地址".into(),
        ));
    }
    Ok(joined)
}

pub fn parse_base(raw: &str) -> Result<url::Url, AppError> {
    let url = url::Url::parse(raw.trim())
        .map_err(|_| AppError::InvalidInput("根地址不是合法地址".into()))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(AppError::InvalidInput(
            "根地址必须以 http:// 或 https:// 开头".into(),
        ));
    }
    if url.host_str().is_none() {
        return Err(AppError::InvalidInput("根地址没有主机".into()));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(AppError::InvalidInput(
            "根地址里不能带用户名或密码，请改填到认证里".into(),
        ));
    }
    if url.fragment().is_some() {
        return Err(AppError::InvalidInput("根地址不能带 #".into()));
    }
    Ok(url)
}

/// 自定义请求头不许放 Cookie（`docs/ENGINEERING.md` §3：Cookie 不存、不记）。已经存成这样的连接，取数时也报这句。
pub const COOKIE_HEADER_REFUSED: &str =
    "请求头不能是 Cookie：要用网站的登录会话，请把认证改成「浏览器登录」";

/// 自定义请求头的名字：合法的头名，不是 Cookie，且不是由客户端自己管的那几个。
pub fn check_header_name(name: &str) -> Result<HeaderName, AppError> {
    let parsed = HeaderName::from_bytes(name.trim().as_bytes())
        .map_err(|_| AppError::InvalidInput("请求头名不合法".into()))?;
    if matches!(parsed.as_str(), "cookie" | "cookie2" | "set-cookie") {
        return Err(AppError::InvalidInput(COOKIE_HEADER_REFUSED.into()));
    }
    const RESERVED: &[&str] = &[
        "host",
        "content-length",
        "content-type",
        "transfer-encoding",
        "connection",
        "accept-encoding",
    ];
    if RESERVED.contains(&parsed.as_str()) {
        return Err(AppError::InvalidInput(format!(
            "请求头「{}」由应用自己管，不能用来放密钥",
            parsed.as_str()
        )));
    }
    Ok(parsed)
}

/// 只跟同一个主机上的重定向（换主机 = 凭据会跟着请求头一起发过去）。
fn client() -> Result<reqwest::Client, AppError> {
    reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            let first = attempt.previous().first().cloned();
            let same_host = first.as_ref().is_some_and(|f| {
                f.host_str() == attempt.url().host_str()
                    && f.port_or_known_default() == attempt.url().port_or_known_default()
                    && matches!(attempt.url().scheme(), "http" | "https")
            });
            if !same_host {
                attempt.error("重定向到了别的主机，已拦下")
            } else if attempt.previous().len() > MAX_REDIRECTS {
                attempt.error("重定向次数过多")
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|e| AppError::Internal(format!("http client: {e}")))
}

/// 这次请求要带的认证。OAuth 的 token 快过期就先续，续出来的新 JSON 一并返回（调用方存）。
async fn auth(
    id: &str,
    cfg: &HttpConfig,
    secret: Option<&str>,
) -> Result<(Auth, Option<String>), AppError> {
    let need = |what: &str| AppError::InvalidInput(format!("这条连接还没填{what}"));
    Ok(match cfg.auth {
        HttpAuth::None => (Auth::None, None),
        HttpAuth::Bearer => (
            Auth::Header(
                reqwest::header::AUTHORIZATION,
                format!("Bearer {}", secret.ok_or_else(|| need("token"))?),
            ),
            None,
        ),
        HttpAuth::Header => {
            let name = check_header_name(cfg.header_name.as_deref().unwrap_or_default())?;
            (
                Auth::Header(name, secret.ok_or_else(|| need("请求头的值"))?.to_string()),
                None,
            )
        }
        HttpAuth::Basic => (
            Auth::Basic(
                cfg.basic_user.clone().unwrap_or_default(),
                secret.ok_or_else(|| need("密码"))?.to_string(),
            ),
            None,
        ),
        HttpAuth::Oauth => {
            let (value, renewed) = mcp::oauth_bearer(cfg.oauth.as_ref(), secret).await?;
            (Auth::Header(reqwest::header::AUTHORIZATION, value), renewed)
        }
        HttpAuth::Browser => (
            Auth::Browser(Box::new(BrowserAuth {
                id: id.to_string(),
                cookies: browser_session::cookies_for(id)?,
                cfg: cfg.clone(),
            })),
            None,
        ),
    })
}

/// 浏览器登录这一次请求要用的：连接 id（失效时标记）、会话 Cookie、CSRF 映射所在的配置。
struct BrowserAuth {
    id: String,
    cookies: Vec<browser_session::StoredCookie>,
    cfg: HttpConfig,
}

enum Auth {
    None,
    Header(HeaderName, String),
    Basic(String, String),
    /// 浏览器登录的会话：每个请求按地址挑 Cookie（RFC 6265），配了 CSRF 就加那个头。
    Browser(Box<BrowserAuth>),
}

impl Auth {
    fn apply(
        &self,
        req: reqwest::RequestBuilder,
        url: &url::Url,
    ) -> Result<reqwest::RequestBuilder, AppError> {
        Ok(match self {
            Auth::None => req,
            Auth::Browser(b) => {
                let now = browser_session::now_secs();
                let mut req = req;
                if let Some(header) = rules::cookie_header(&b.cookies, url, now) {
                    let mut v = HeaderValue::from_str(&header).map_err(|_| {
                        AppError::InvalidInput("会话里有不能放进请求头的字符".into())
                    })?;
                    v.set_sensitive(true);
                    req = req.header(reqwest::header::COOKIE, v);
                }
                if let Some((name, value)) = browser_session::csrf(&b.cfg, &b.cookies, url, now) {
                    req = req.header(name, value);
                }
                req
            }
            Auth::Header(name, value) => {
                let mut v = HeaderValue::from_str(value)
                    .map_err(|_| AppError::InvalidInput("密钥里有不能放进请求头的字符".into()))?;
                // 不让请求头的值出现在任何 Debug 输出里
                v.set_sensitive(true);
                req.header(name.clone(), v)
            }
            Auth::Basic(user, password) => req.basic_auth(user, Some(password)),
        })
    }

    /// 浏览器登录的连接，这个响应看起来是被登出了：标成失效，返回给用户看的话。
    fn logged_out(
        &self,
        status: u16,
        content_type: Option<&str>,
        redirect_blocked: bool,
    ) -> Option<AppError> {
        let Auth::Browser(b) = self else {
            return None;
        };
        if !rules::looks_logged_out(status, content_type, redirect_blocked) {
            return None;
        }
        browser_session::mark_expired(&b.id);
        Some(AppError::InvalidInput(browser_session::EXPIRED.into()))
    }
}

/// 发一次请求，读回 JSON（响应体有大小上限）。失败只带状态码与脱敏过的响应体。
async fn send(
    client: &reqwest::Client,
    auth: &Auth,
    method: HttpMethod,
    url: url::Url,
    body: Option<&Value>,
) -> Result<Value, AppError> {
    let mut req = match method {
        HttpMethod::Get => client.get(url.clone()),
        HttpMethod::Post => client.post(url.clone()),
    };
    req = req.header(reqwest::header::ACCEPT, "application/json");
    if let Some(b) = body {
        req = req.json(b);
    }
    let resp = match auth.apply(req, &url)?.send().await {
        Ok(r) => r,
        Err(e) => {
            return Err(auth
                .logged_out(0, None, e.is_redirect())
                .unwrap_or_else(|| {
                    AppError::InvalidInput(format!("请求失败：{}", request_error(&e)))
                }))
        }
    };
    let status = resp.status();
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    if let Some(err) = auth.logged_out(status.as_u16(), content_type.as_deref(), false) {
        return Err(err);
    }
    let bytes = read_capped(resp).await?;
    if !status.is_success() {
        return Err(AppError::InvalidInput(format!(
            "接口返回 {}：{}",
            status.as_u16(),
            redact_body(&String::from_utf8_lossy(&bytes))
        )));
    }
    serde_json::from_slice(&bytes).map_err(|_| AppError::InvalidInput("接口返回的不是 JSON".into()))
}

/// [`request_error`] 给同 crate 的浏览器登录用。
pub(crate) fn describe_error(e: &reqwest::Error) -> String {
    request_error(e)
}

/// reqwest 的错误不带请求头，但会带完整地址（含查询参数）：只留下种类与原因。
fn request_error(e: &reqwest::Error) -> String {
    let kind = if e.is_timeout() {
        "超时"
    } else if e.is_redirect() {
        "重定向被拦下（只允许同一主机）"
    } else if e.is_connect() {
        "连不上服务"
    } else {
        "网络错误"
    };
    let mut cause: &dyn std::error::Error = e;
    while let Some(next) = cause.source() {
        cause = next;
    }
    let detail = cause.to_string();
    if detail.contains("://") {
        kind.to_string()
    } else {
        format!("{kind}（{detail}）")
    }
}

pub(crate) async fn read_capped(mut resp: reqwest::Response) -> Result<Vec<u8>, AppError> {
    if resp
        .content_length()
        .is_some_and(|n| n as usize > MAX_RESPONSE_BYTES)
    {
        return Err(too_big());
    }
    let mut out = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| AppError::InvalidInput(format!("读响应失败：{}", request_error(&e))))?
    {
        if out.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err(too_big());
        }
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}

fn too_big() -> AppError {
    AppError::InvalidInput(format!(
        "响应超过 {} MB：请用分页或缩小范围",
        MAX_RESPONSE_BYTES / 1024 / 1024
    ))
}

/// 按点分路径取值（`data.items`、`meta.next`；数字段按数组下标）。空路径 = 整份。
fn at_path<'a>(value: &'a Value, path: &str) -> Option<&'a Value> {
    let path = path.trim();
    if path.is_empty() {
        return Some(value);
    }
    path.split('.').try_fold(value, |v, seg| match v {
        Value::Object(map) => map.get(seg),
        Value::Array(items) => seg.parse::<usize>().ok().and_then(|i| items.get(i)),
        _ => None,
    })
}

/// 一页里的记录。
fn records<'a>(page: &'a Value, path: &str) -> Result<&'a [Value], AppError> {
    match at_path(page, path) {
        Some(Value::Array(items)) => Ok(items),
        Some(Value::Null) | None if !path.trim().is_empty() => Err(AppError::InvalidInput(
            format!("响应里找不到记录路径「{path}」"),
        )),
        _ => Err(AppError::InvalidInput(if path.trim().is_empty() {
            "响应本身不是数组：请填记录所在的路径（如 data.items）".into()
        } else {
            format!("「{path}」不是数组")
        })),
    }
}

/// 一条记录摊平成 `列名 → 文本`：嵌套对象用 `a.b`，数组存成 JSON 文本，非对象的记录放进 `value` 一列。
fn flatten(record: &Value, out: &mut Vec<(String, Option<String>)>) {
    fn walk(prefix: &str, v: &Value, out: &mut Vec<(String, Option<String>)>) {
        match v {
            Value::Object(map) if !map.is_empty() => {
                for (k, child) in map {
                    let key = if prefix.is_empty() {
                        k.clone()
                    } else {
                        format!("{prefix}.{k}")
                    };
                    walk(&key, child, out);
                }
            }
            other => out.push((prefix.to_string(), cell(other))),
        }
    }
    match record {
        Value::Object(_) => walk("", record, out),
        other => out.push(("value".to_string(), cell(other))),
    }
}

fn cell(v: &Value) -> Option<String> {
    match v {
        Value::Null => None,
        Value::String(s) => Some(s.clone()),
        other => Some(other.to_string()),
    }
}

/// 第一页定下的列（按记录出现的顺序合并；同一个对象里按键名排，serde_json 不保留键序）。
/// 之后几页的记录按这些列取值：第一页里没出现过的键不加列（CSV 的表头要先写）。
struct Columns {
    names: Vec<String>,
    index: std::collections::HashMap<String, usize>,
}

impl Columns {
    fn from_page(items: &[Value]) -> Self {
        let mut names = Vec::new();
        let mut index = std::collections::HashMap::new();
        let mut buf = Vec::new();
        for item in items {
            buf.clear();
            flatten(item, &mut buf);
            for (k, _) in &buf {
                if !index.contains_key(k) {
                    index.insert(k.clone(), names.len());
                    names.push(k.clone());
                }
            }
        }
        Self { names, index }
    }

    fn row(&self, item: &Value) -> Vec<Option<String>> {
        let mut cells = vec![None; self.names.len()];
        let mut buf = Vec::new();
        flatten(item, &mut buf);
        for (k, v) in buf {
            if let Some(&i) = self.index.get(&k) {
                cells[i] = v;
            }
        }
        cells
    }
}

/// 测试：带上认证 GET 一次根地址（浏览器登录则是检测路径）。连得上、认证没被拒就算通
/// （很多接口的根地址本来就是 404）。
pub async fn test(
    id: &str,
    cfg: &HttpConfig,
    secret: Option<&str>,
) -> Result<(String, Option<String>), AppError> {
    let base = parse_base(&cfg.base_url)?;
    let (auth, renewed) = auth(id, cfg, secret).await?;
    let target = match (&auth, cfg.check_path.as_deref()) {
        (Auth::Browser(_), Some(path)) => join_path(&base, path)?,
        _ => base.clone(),
    };
    let client = client()?;
    let resp = match auth
        .apply(client.get(target.clone()), &target)?
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return Err(auth
                .logged_out(0, None, e.is_redirect())
                .unwrap_or_else(|| {
                    AppError::InvalidInput(format!("请求失败：{}", request_error(&e)))
                }))
        }
    };
    let status = resp.status();
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    if let Some(err) = auth.logged_out(status.as_u16(), content_type.as_deref(), false) {
        return Err(err);
    }
    if matches!(status.as_u16(), 401 | 403) {
        return Err(AppError::InvalidInput(format!(
            "认证没通过（HTTP {}）",
            status.as_u16()
        )));
    }
    Ok((
        format!(
            "已连上 {}（HTTP {}）",
            base.host_str().unwrap_or_default(),
            status.as_u16()
        ),
        renewed,
    ))
}

/// 跑一次取数：按分页一页一页取，记录摊平后交给 `sink`。`first_page_only` = 预览。
/// 返回续期后的新密钥（如有）。
pub async fn run(
    id: &str,
    cfg: &HttpConfig,
    secret: Option<&str>,
    request: &HttpRequest,
    first_page_only: bool,
    sink: &mut dyn RowSink,
) -> Result<Option<String>, AppError> {
    request.validate()?;
    let base = parse_base(&cfg.base_url)?;
    let (auth, renewed) = auth(id, cfg, secret).await?;
    let client = client()?;
    let max_pages = request
        .max_pages
        .unwrap_or(DEFAULT_MAX_PAGES)
        .min(MAX_PAGES_CAP);
    let fixed: Vec<(String, String)> = request
        .params
        .iter()
        .map(|p| (p.name.trim().to_string(), p.value.clone()))
        .collect();

    let mut columns: Option<Columns> = None;
    let mut rows: u64 = 0;
    let mut cursor: Option<String> = None;
    let mut page_index: u32 = 0;
    loop {
        // 这一页的分页参数
        let mut params = fixed.clone();
        match &request.pagination {
            Pagination::None => {}
            Pagination::Page {
                page_param,
                size_param,
                size,
                start,
            } => {
                params.push((page_param.clone(), (start + page_index).to_string()));
                params.push((size_param.clone(), size.to_string()));
            }
            Pagination::Offset {
                offset_param,
                limit_param,
                limit,
            } => {
                params.push((
                    offset_param.clone(),
                    (u64::from(*limit) * u64::from(page_index)).to_string(),
                ));
                params.push((limit_param.clone(), limit.to_string()));
            }
            Pagination::Cursor { cursor_param, .. } => {
                if let Some(c) = &cursor {
                    params.push((cursor_param.clone(), c.clone()));
                }
            }
        }
        let url = join_url(&base, &request.path, &params)?;
        let page = send(&client, &auth, request.method, url, request.body.as_ref()).await?;
        let items = records(&page, &request.records_path)?;

        let cols = columns.get_or_insert_with(|| Columns::from_page(items));
        if page_index == 0 {
            if cols.names.is_empty() {
                // 第一页是空的：没有列可推
                return Err(AppError::InvalidInput("第一页没有记录，推不出列".into()));
            }
            sink.columns(cols.names.clone())?;
        }
        for item in items {
            if request.max_rows.is_some_and(|max| rows >= max) {
                return Ok(renewed);
            }
            if !sink.row(cols.row(item))? {
                return Ok(renewed);
            }
            rows += 1;
        }
        page_index += 1;

        // 还有没有下一页
        let more = match &request.pagination {
            Pagination::None => false,
            Pagination::Page { size, .. } => items.len() as u64 >= u64::from(*size),
            Pagination::Offset { limit, .. } => items.len() as u64 >= u64::from(*limit),
            Pagination::Cursor { cursor_path, .. } => {
                let next = at_path(&page, cursor_path).and_then(|v| match v {
                    Value::String(s) if !s.is_empty() => Some(s.clone()),
                    Value::Number(n) => Some(n.to_string()),
                    _ => None,
                });
                let changed = next.is_some() && next != cursor;
                cursor = next;
                changed
            }
        };
        if !more || first_page_only || request.max_rows.is_some_and(|max| rows >= max) {
            return Ok(renewed);
        }
        if page_index >= max_pages {
            return Err(AppError::InvalidInput(format!(
                "取到第 {max_pages} 页还没完：调大页数上限，或用参数缩小范围"
            )));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    /// 收到的每个请求（请求行 + 头）。
    type Seen = Arc<Mutex<Vec<String>>>;

    /// 本地起一个 HTTP 服务：每来一个请求，交给 `answer(请求行与头)` 决定状态码、额外头与响应体。
    async fn spawn_server(
        answer: impl Fn(&str) -> (u16, Vec<(String, String)>, String) + Send + Sync + 'static,
    ) -> (String, Seen) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let seen: Seen = Arc::new(Mutex::new(Vec::new()));
        let log = Arc::clone(&seen);
        let answer = Arc::new(answer);
        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else {
                    break;
                };
                let log = Arc::clone(&log);
                let answer = Arc::clone(&answer);
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 16384];
                    let n = sock.read(&mut buf).await.unwrap_or(0);
                    let head = String::from_utf8_lossy(&buf[..n]).to_string();
                    log.lock().unwrap().push(head.clone());
                    let (status, headers, body) = answer(&head);
                    let mut resp = format!(
                        "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n",
                        body.len()
                    );
                    for (k, v) in headers {
                        resp.push_str(&format!("{k}: {v}\r\n"));
                    }
                    resp.push_str("\r\n");
                    resp.push_str(&body);
                    let _ = sock.write_all(resp.as_bytes()).await;
                    let _ = sock.shutdown().await;
                });
            }
        });
        (format!("http://{addr}/api"), seen)
    }

    /// 请求行里的 path + query（`GET /api/x?a=1 HTTP/1.1` → `/api/x?a=1`）。
    fn target(head: &str) -> String {
        head.split_whitespace()
            .nth(1)
            .unwrap_or_default()
            .to_string()
    }

    fn query_param(head: &str, name: &str) -> Option<String> {
        let t = target(head);
        let url = url::Url::parse(&format!("http://x{t}")).ok()?;
        url.query_pairs()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.into_owned())
    }

    fn cfg(base: &str, auth: HttpAuth) -> HttpConfig {
        HttpConfig {
            base_url: base.into(),
            auth,
            header_name: Some("X-Api-Key".into()),
            basic_user: Some("reader".into()),
            ..Default::default()
        }
    }

    #[derive(Default)]
    struct Collect {
        columns: Vec<String>,
        rows: Vec<Vec<Option<String>>>,
    }
    impl RowSink for Collect {
        fn columns(&mut self, columns: Vec<String>) -> Result<(), AppError> {
            self.columns = columns;
            Ok(())
        }
        fn row(&mut self, cells: Vec<Option<String>>) -> Result<bool, AppError> {
            self.rows.push(cells);
            Ok(true)
        }
    }

    fn req(path: &str) -> HttpRequest {
        HttpRequest {
            path: path.into(),
            ..Default::default()
        }
    }

    /// 浏览器登录：按 RFC 6265 带上内存里的会话 Cookie 与 CSRF 头；401 → 会话标成失效，不再发。
    #[tokio::test]
    async fn browser_login_sends_session_cookies_and_expires_on_401() {
        use crate::domain::data_connection::BrowserSessionState;
        let (base, seen) = spawn_server(|head| {
            if target(head).contains("gone") {
                (401, vec![], "{}".into())
            } else {
                (200, vec![], "[{\"a\":1}]".into())
            }
        })
        .await;
        let id = "conn-browser-http-test";
        let mk = |name: &str, domain: &str, path: &str| {
            browser_session::StoredCookie::new(name, "v-1", Some(domain), Some(path), false, None)
                .unwrap()
        };
        browser_session::set_live_for_test(
            id,
            Some(vec![
                mk("sid", "127.0.0.1", "/api"),
                mk("XSRF-TOKEN", "127.0.0.1", "/"),
                mk("elsewhere", "127.0.0.1", "/admin"),
            ]),
        );
        let cfg = HttpConfig {
            csrf_cookie: Some("XSRF-TOKEN".into()),
            csrf_header: Some("X-XSRF-TOKEN".into()),
            ..cfg(&base, HttpAuth::Browser)
        };
        let mut sink = Collect::default();
        run(id, &cfg, None, &req("items"), false, &mut sink)
            .await
            .unwrap();
        let head = seen.lock().unwrap().last().unwrap().to_ascii_lowercase();
        assert!(head.contains("cookie: sid=v-1; xsrf-token=v-1"), "{head}");
        assert!(head.contains("x-xsrf-token: v-1"), "{head}");
        assert!(
            !head.contains("elsewhere"),
            "path-scoped cookie leaked: {head}"
        );

        let err = run(id, &cfg, None, &req("gone"), false, &mut Collect::default())
            .await
            .unwrap_err()
            .user_message();
        assert!(err.contains("重新登录"), "{err}");
        assert!(!err.contains("v-1"));
        assert_eq!(browser_session::state(id), BrowserSessionState::Expired);
        // 失效之后不再带着旧会话发请求
        let before = seen.lock().unwrap().len();
        assert!(run(
            id,
            &cfg,
            None,
            &req("items"),
            false,
            &mut Collect::default()
        )
        .await
        .is_err());
        assert_eq!(seen.lock().unwrap().len(), before);
        browser_session::set_live_for_test(id, None);
    }

    #[test]
    fn cookie_is_never_a_custom_header() {
        for name in ["Cookie", "cookie", "COOKIE", " Cookie ", "Set-Cookie"] {
            let err = check_header_name(name).unwrap_err().user_message();
            assert!(err.contains("浏览器登录"), "{name}: {err}");
        }
        assert!(check_header_name("X-Api-Key").is_ok());
    }

    #[tokio::test]
    async fn sends_each_auth_mode_and_never_echoes_the_secret() {
        let (base, seen) = spawn_server(|_| (200, vec![], "[{\"a\":1}]".into())).await;
        for (mode, expect) in [
            (HttpAuth::Bearer, "authorization: Bearer s3cret"),
            (HttpAuth::Header, "x-api-key: s3cret"),
            // reader:s3cret
            (HttpAuth::Basic, "authorization: Basic cmVhZGVyOnMzY3JldA=="),
        ] {
            let mut sink = Collect::default();
            run(
                "conn-t",
                &cfg(&base, mode),
                Some("s3cret"),
                &req("items"),
                false,
                &mut sink,
            )
            .await
            .unwrap();
            let head = seen.lock().unwrap().last().unwrap().to_ascii_lowercase();
            assert!(
                head.contains(&expect.to_ascii_lowercase()),
                "{mode:?}: {head}"
            );
        }
        // 没填密钥就不发请求
        let err = run(
            "conn-t",
            &cfg(&base, HttpAuth::Bearer),
            None,
            &req("items"),
            false,
            &mut Collect::default(),
        )
        .await
        .unwrap_err();
        assert!(err.user_message().contains("token"));
    }

    #[tokio::test]
    async fn records_path_and_flattening() {
        let body = r#"{"data":{"items":[
            {"id":1,"user":{"name":"林","city":"上海"},"tags":["a","b"],"note":null},
            {"id":2,"user":{"name":"陈"},"extra":true}
        ]}}"#;
        let (base, _) = spawn_server(move |_| (200, vec![], body.into())).await;
        let mut sink = Collect::default();
        let mut r = req("/orders");
        r.records_path = "data.items".into();
        run(
            "conn-t",
            &cfg(&base, HttpAuth::None),
            None,
            &r,
            false,
            &mut sink,
        )
        .await
        .unwrap();
        // 同一个对象里按键名排（serde_json 不保留键序）；后面记录新冒出来的键排在最后
        assert_eq!(
            sink.columns,
            vec!["id", "note", "tags", "user.city", "user.name", "extra"]
        );
        assert_eq!(
            sink.rows[0],
            vec![
                Some("1".into()),
                None,
                Some("[\"a\",\"b\"]".into()),
                Some("上海".into()),
                Some("林".into()),
                None
            ]
        );
        assert_eq!(sink.rows[1][3], None, "missing nested key is NULL");
        assert_eq!(sink.rows[1][5].as_deref(), Some("true"));

        // 路径不对 / 不是数组：说清楚
        r.records_path = "data.nope".into();
        let err = run(
            "conn-t",
            &cfg(&base, HttpAuth::None),
            None,
            &r,
            false,
            &mut Collect::default(),
        )
        .await
        .unwrap_err();
        assert!(err.user_message().contains("data.nope"));
        r.records_path = String::new();
        let err = run(
            "conn-t",
            &cfg(&base, HttpAuth::None),
            None,
            &r,
            false,
            &mut Collect::default(),
        )
        .await
        .unwrap_err();
        assert!(err.user_message().contains("不是数组"));
    }

    /// 25 条数据，按请求里的分页参数切片返回。
    fn paged_server_answer(head: &str) -> (u16, Vec<(String, String)>, String) {
        let all: Vec<u32> = (1..=25).collect();
        let (from, to) = if let Some(page) = query_param(head, "page") {
            let size: usize = query_param(head, "size").unwrap().parse().unwrap();
            let p: usize = page.parse().unwrap();
            ((p - 1) * size, p * size)
        } else if let Some(off) = query_param(head, "offset") {
            let limit: usize = query_param(head, "limit").unwrap().parse().unwrap();
            let o: usize = off.parse().unwrap();
            (o, o + limit)
        } else {
            let after: usize = query_param(head, "after")
                .map(|c| c.parse().unwrap())
                .unwrap_or(0);
            (after, after + 10)
        };
        let slice: Vec<_> = all
            .iter()
            .skip(from)
            .take(to.saturating_sub(from))
            .map(|n| serde_json::json!({ "n": n }))
            .collect();
        let next = if to < all.len() {
            Value::String(to.to_string())
        } else {
            Value::Null
        };
        (
            200,
            vec![],
            serde_json::json!({ "items": slice, "next": next }).to_string(),
        )
    }

    async fn paged(pagination: Pagination) -> (Collect, usize) {
        let (base, seen) = spawn_server(paged_server_answer).await;
        let mut r = req("list");
        r.records_path = "items".into();
        r.pagination = pagination;
        let mut sink = Collect::default();
        run(
            "conn-t",
            &cfg(&base, HttpAuth::None),
            None,
            &r,
            false,
            &mut sink,
        )
        .await
        .unwrap();
        let calls = seen.lock().unwrap().len();
        (sink, calls)
    }

    #[tokio::test]
    async fn three_kinds_of_pagination_read_everything() {
        let (s, calls) = paged(Pagination::Page {
            page_param: "page".into(),
            size_param: "size".into(),
            size: 10,
            start: 1,
        })
        .await;
        assert_eq!((s.rows.len(), calls), (25, 3));

        let (s, calls) = paged(Pagination::Offset {
            offset_param: "offset".into(),
            limit_param: "limit".into(),
            limit: 10,
        })
        .await;
        assert_eq!((s.rows.len(), calls), (25, 3));

        let (s, calls) = paged(Pagination::Cursor {
            cursor_path: "next".into(),
            cursor_param: "after".into(),
        })
        .await;
        assert_eq!((s.rows.len(), calls), (25, 3));
        assert_eq!(s.rows.last().unwrap()[0].as_deref(), Some("25"));
    }

    #[tokio::test]
    async fn page_cap_errors_row_cap_stops_and_preview_reads_one_page() {
        let (base, seen) = spawn_server(paged_server_answer).await;
        let mut r = req("list");
        r.records_path = "items".into();
        r.pagination = Pagination::Page {
            page_param: "page".into(),
            size_param: "size".into(),
            size: 10,
            start: 1,
        };
        // 页数上限到了还有下一页：报错，不悄悄截断
        r.max_pages = Some(2);
        let err = run(
            "conn-t",
            &cfg(&base, HttpAuth::None),
            None,
            &r,
            false,
            &mut Collect::default(),
        )
        .await
        .unwrap_err();
        assert!(err.user_message().contains("第 2 页"));
        // 「只取前 N 行」：取够就停，不算错
        r.max_pages = None;
        r.max_rows = Some(12);
        let mut sink = Collect::default();
        run(
            "conn-t",
            &cfg(&base, HttpAuth::None),
            None,
            &r,
            false,
            &mut sink,
        )
        .await
        .unwrap();
        assert_eq!(sink.rows.len(), 12);
        // 预览只要第一页
        seen.lock().unwrap().clear();
        r.max_rows = None;
        let mut sink = Collect::default();
        run(
            "conn-t",
            &cfg(&base, HttpAuth::None),
            None,
            &r,
            true,
            &mut sink,
        )
        .await
        .unwrap();
        assert_eq!((sink.rows.len(), seen.lock().unwrap().len()), (10, 1));
    }

    #[tokio::test]
    async fn redirects_stay_on_the_same_host() {
        // 同一主机：跟
        let (base, _) = spawn_server(|head| {
            if target(head).ends_with("/old") {
                (
                    302,
                    vec![("location".into(), "/api/new".into())],
                    String::new(),
                )
            } else {
                (200, vec![], "[{\"ok\":1}]".into())
            }
        })
        .await;
        let mut sink = Collect::default();
        run(
            "conn-t",
            &cfg(&base, HttpAuth::None),
            None,
            &req("old"),
            false,
            &mut sink,
        )
        .await
        .unwrap();
        assert_eq!(sink.rows.len(), 1);

        // 换主机（127.0.0.1 → localhost 也算换）：拦下，凭据不跟过去
        let (other, other_seen) = spawn_server(|_| (200, vec![], "[]".into())).await;
        let other = other.replace("127.0.0.1", "localhost");
        let (base, _) =
            spawn_server(move |_| (302, vec![("location".into(), other.clone())], String::new()))
                .await;
        let err = run(
            "conn-t",
            &cfg(&base, HttpAuth::Bearer),
            Some("s3cret"),
            &req("x"),
            false,
            &mut Collect::default(),
        )
        .await
        .unwrap_err();
        assert!(
            err.user_message().contains("重定向"),
            "{}",
            err.user_message()
        );
        assert!(other_seen.lock().unwrap().is_empty());
    }

    #[test]
    fn paths_cannot_escape_the_base() {
        let base = parse_base("https://api.example.com/v2").unwrap();
        let ok = join_url(&base, "orders/1", &[("a".into(), "b c".into())]).unwrap();
        assert_eq!(ok.as_str(), "https://api.example.com/v2/orders/1?a=b+c");
        assert_eq!(
            join_url(&base, "", &[]).unwrap().as_str(),
            "https://api.example.com/v2"
        );
        for bad in [
            "https://evil.example.com/x",
            "//evil.example.com/x",
            "../admin",
            "a/../../admin",
            "a/%2e%2e/%2e%2e/admin",
            "a%2fb",
            "a\\b",
            "x?token=1",
            "x#frag",
        ] {
            assert!(
                join_url(&base, bad, &[]).is_err(),
                "{bad} should be refused"
            );
            assert!(HttpRequest::parse(&serde_json::json!({ "path": bad }).to_string()).is_err());
        }
        assert!(parse_base("ftp://x").is_err());
        assert!(parse_base("https://u:p@api.example.com").is_err());
    }

    #[test]
    fn header_names_are_checked() {
        assert!(check_header_name("X-Api-Key").is_ok());
        assert!(check_header_name("Host").is_err());
        assert!(check_header_name("bad name").is_err());
    }

    #[tokio::test]
    async fn error_bodies_are_redacted_and_status_kept() {
        let (base, _) = spawn_server(|_| {
            (
                500,
                vec![],
                r#"{"error":"boom","token":"eyJhbGciOiJIUzI1NiJ9.secretsecretsecret"}"#.into(),
            )
        })
        .await;
        let err = run(
            "conn-t",
            &cfg(&base, HttpAuth::None),
            None,
            &req("x"),
            false,
            &mut Collect::default(),
        )
        .await
        .unwrap_err();
        let msg = err.user_message();
        assert!(msg.contains("500"), "{msg}");
        assert!(!msg.contains("secretsecret"), "{msg}");
    }

    #[test]
    fn request_json_roundtrips_and_validates() {
        let raw = serde_json::json!({
            "method": "POST", "path": "search", "body": { "q": "x" },
            "params": [{ "name": "lang", "value": "zh" }],
            "records_path": "hits",
            "pagination": { "type": "offset", "offset_param": "from", "limit_param": "size", "limit": 50 },
            "max_pages": 10
        })
        .to_string();
        let r = HttpRequest::parse(&raw).unwrap();
        assert_eq!(r.method, HttpMethod::Post);
        assert!(HttpRequest::parse(r#"{"method":"GET","body":{"a":1}}"#).is_err());
        assert!(HttpRequest::parse(r#"{"max_pages":0}"#).is_err());
        assert!(HttpRequest::parse(
            r#"{"pagination":{"type":"page","page_param":"","size_param":"s","size":1}}"#
        )
        .is_err());
    }
}
