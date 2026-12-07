//! 浏览器登录（S6，规则见 `docs/ENGINEERING.md` §3）：HTTP API 连接的一种认证。
//!
//! 用户在一个独立的登录窗口里登一次，Eidon 从这个窗口的 Cookie 存储里读出属于这条连接主机的那些，
//! 之后取数直接用 `reqwest` 带上它们调 JSON 接口。WebView 只用来建立会话：
//!
//! - **远端页面没有 IPC**：登录窗口的标签以 [`LOGIN_LABEL_PREFIX`] 开头，任何 capability 都不包含它
//!   （`src/app/tauriConfig.test.ts` 守着）；不注入脚本、不读 DOM，只读 Cookie。
//! - **看得出在哪个站**：窗口没有地址栏，标题随每次页面加载写成「登录 · 当前主机」；只许 http(s) 导航，
//!   弹窗改在同一个窗口里打开（同样只许 http(s)）。
//! - **Cookie 值只在内存里**：不进 Keychain、不进日志、不进错误信息、不过 IPC（DTO 只带状态）。
//! - **每条连接独立的存储**（与主窗口、与别的连接都分开）。WebView 自己会把 Cookie 落在它的存储里，
//!   重启后的静默恢复就靠它：
//!   - Windows / Linux：`data_directory(<app_data>/browser-sessions/<id>/webview)`（WebView2 用户数据目录 /
//!     WebKitGTK 数据目录）；
//!   - macOS 14+：`data_store_identifier(由连接 id 推出的 UUID)`（`WKWebsiteDataStore(forIdentifier:)`；
//!     wry 0.55 在更老的系统上会静默退回默认存储）；
//!   - macOS 14 以下：只能用默认（共用）存储，断开时按主机删掉这条连接的 Cookie。
//!
//!   核对自 tauri 2.11.5 / wry 0.55.1 源码：`WebviewWindowBuilder::{data_directory, data_store_identifier,
//!   on_navigation, on_new_window, on_page_load}`、`WebviewWindow::{cookies, delete_cookie,
//!   clear_all_browsing_data}`、`AppHandle::remove_data_store`（仅 Apple，要先关掉用它的窗口）。
//!   `data_directory` 在 macOS 上不起作用，`data_store_identifier` 在 Windows / Linux 上不起作用。
//! - **失效就说失效**：取数遇到 401 / 被重定向到别的主机 / 回来的是 HTML，标成「需重新登录」，
//!   不自己重试登录。
//!
//! 「登录过」的记号是 `<app_data>/browser-sessions/<id>/signed-in` 这个空文件（只为了重启后知道该不该
//! 恢复）；断开或删连接时整个目录删掉。纯逻辑（Cookie 匹配、检测判定、CSRF）在 [`rules`]。

pub mod rules;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use once_cell::sync::OnceCell;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use url::Url;

use crate::domain::data_connection::{BrowserSessionState, HttpConfig};
use crate::error::AppError;
use crate::services::data_connection::http;

pub use rules::StoredCookie;

/// 登录窗口的标签前缀（后面接连接 id）。任何 capability 都不许匹配它。
pub const LOGIN_LABEL_PREFIX: &str = "browser-login-";
/// 静默恢复 / 清理用的隐藏窗口（不加载远端页面，只为了读写 Cookie 存储）。
pub const HIDDEN_LABEL_PREFIX: &str = "browser-hidden-";
/// 会话状态变了（登录成功、失效、断开、恢复完）：前端据此刷新连接列表。
pub const EVENT_SESSION_CHANGED: &str = "browser-session://changed";

const LOGIN_TIMEOUT: Duration = Duration::from_secs(300);
const POLL_INTERVAL: Duration = Duration::from_millis(1500);
const PROBE_TIMEOUT: Duration = Duration::from_secs(30);
const MARKER: &str = "signed-in";

/// 取数时会话不在了，给用户看的话。
pub const NEEDS_LOGIN: &str = "这条连接还没登录：请在 设置 → 数据 里点「登录」";
pub const EXPIRED: &str = "登录已失效：请在 设置 → 数据 里点「重新登录」";

#[derive(Clone)]
enum Entry {
    Live(Vec<StoredCookie>),
    Expired,
    Restoring,
}

static SESSIONS: OnceCell<Mutex<HashMap<String, Entry>>> = OnceCell::new();
static ROOT: OnceCell<PathBuf> = OnceCell::new();
static APP: OnceCell<AppHandle> = OnceCell::new();

fn sessions() -> &'static Mutex<HashMap<String, Entry>> {
    SESSIONS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn entry(id: &str) -> Option<Entry> {
    sessions().lock().ok().and_then(|m| m.get(id).cloned())
}

fn set_entry(id: &str, e: Option<Entry>) {
    if let Ok(mut m) = sessions().lock() {
        match e {
            Some(e) => m.insert(id.to_string(), e),
            None => m.remove(id),
        };
    }
}

/// 启动时调一次：存储根目录与发事件用的句柄。
pub fn init(app: AppHandle, app_dir: &Path) {
    let _ = ROOT.set(app_dir.join("browser-sessions"));
    let _ = APP.set(app);
}

fn notify(id: &str) {
    if let Some(app) = APP.get() {
        let _ = app.emit(EVENT_SESSION_CHANGED, id.to_string());
    }
}

/// 连接 id 进窗口标签与目录名：只许字母、数字、`-`、`_`（与 `data_connection::validate_id` 同一条）。
fn checked_id(id: &str) -> Result<&str, AppError> {
    let ok = !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if ok {
        Ok(id)
    } else {
        Err(AppError::InvalidInput("连接 id 不合法".into()))
    }
}

fn dir_for(id: &str) -> Option<PathBuf> {
    ROOT.get().map(|root| root.join(id))
}

fn signed_in_before(id: &str) -> bool {
    dir_for(id).is_some_and(|d| d.join(MARKER).is_file())
}

/// 这条连接的会话状态（同步，只看内存与「登录过」的记号）。
pub fn state(id: &str) -> BrowserSessionState {
    match entry(id) {
        Some(Entry::Live(_)) => BrowserSessionState::LoggedIn,
        Some(Entry::Expired) => BrowserSessionState::Expired,
        Some(Entry::Restoring) => BrowserSessionState::Restoring,
        None if signed_in_before(id) => BrowserSessionState::Expired,
        None => BrowserSessionState::NeedsLogin,
    }
}

/// 取数要带的 Cookie（内存里那份的拷贝）。没有就报「需登录 / 需重新登录」。
pub fn cookies_for(id: &str) -> Result<Vec<StoredCookie>, AppError> {
    match entry(id) {
        Some(Entry::Live(c)) => Ok(c),
        Some(Entry::Restoring) => Err(AppError::InvalidInput("正在恢复登录，请稍后再试".into())),
        Some(Entry::Expired) => Err(AppError::InvalidInput(EXPIRED.into())),
        None if signed_in_before(id) => Err(AppError::InvalidInput(EXPIRED.into())),
        None => Err(AppError::InvalidInput(NEEDS_LOGIN.into())),
    }
}

/// 取数时发现被登出了：丢掉内存里的会话，标成失效。不自己重试登录。
pub fn mark_expired(id: &str) {
    if matches!(entry(id), Some(Entry::Live(_))) {
        set_entry(id, Some(Entry::Expired));
        notify(id);
    }
}

pub fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// macOS 14+ 才有独立的数据存储；更老的系统退回共用存储。读不出版本就当老系统（只会更保守）。
#[cfg(target_os = "macos")]
fn isolated_store() -> bool {
    static MAJOR: OnceCell<Option<u32>> = OnceCell::new();
    MAJOR
        .get_or_init(|| {
            std::fs::read_to_string("/System/Library/CoreServices/SystemVersion.plist")
                .ok()
                .and_then(|s| rules::macos_major(&s))
        })
        .is_some_and(|m| m >= 14)
}

/// 由连接 id 推出的固定 UUID（v4 的版本位与变体位照填），作 macOS 数据存储的标识。
pub fn store_id(id: &str) -> [u8; 16] {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(format!("eidon.browser-session:{id}").as_bytes());
    let mut out = [0u8; 16];
    out.copy_from_slice(&digest[..16]);
    out[6] = (out[6] & 0x0f) | 0x40;
    out[8] = (out[8] & 0x3f) | 0x80;
    out
}

/// 一个用这条连接的独立存储的窗口。
fn builder<'a>(
    app: &'a AppHandle,
    label: &str,
    url: Url,
    id: &str,
) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    let mut b = WebviewWindowBuilder::new(app, label, WebviewUrl::External(url));
    if let Some(dir) = dir_for(id) {
        // Windows / Linux 起作用；macOS 上 wry 不看它
        b = b.data_directory(dir.join("webview"));
    }
    #[cfg(target_os = "macos")]
    if isolated_store() {
        b = b.data_store_identifier(store_id(id));
    }
    b
}

/// 窗口里属于这个主机的 Cookie。
fn read_cookies(win: &WebviewWindow, host: &str) -> Result<Vec<StoredCookie>, AppError> {
    let all = win
        .cookies()
        .map_err(|e| AppError::Internal(format!("read login cookies: {e}")))?;
    let stored = all
        .iter()
        .filter_map(|c| {
            StoredCookie::new(
                c.name(),
                c.value(),
                c.domain(),
                c.path(),
                c.secure().unwrap_or(false),
                c.expires_datetime().map(|d| d.unix_timestamp()),
            )
        })
        .collect();
    Ok(rules::for_host(stored, host))
}

/// 检测路径的完整地址。
fn check_url(cfg: &HttpConfig) -> Result<Url, AppError> {
    let base = http::parse_base(&cfg.base_url)?;
    let path = cfg
        .check_path
        .as_deref()
        .filter(|p| !p.trim().is_empty())
        .ok_or_else(|| AppError::InvalidInput("这条连接还没填检测路径".into()))?;
    http::join_path(&base, path)
}

fn host_of(cfg: &HttpConfig) -> Result<String, AppError> {
    Ok(http::parse_base(&cfg.base_url)?
        .host_str()
        .unwrap_or_default()
        .to_ascii_lowercase())
}

/// 带上会话请求一次检测路径（不跟重定向：跳走 = 没登录）。
async fn probe(cfg: &HttpConfig, cookies: &[StoredCookie]) -> Result<rules::Verdict, String> {
    let url = check_url(cfg).map_err(|e| e.user_message())?;
    let now = now_secs();
    let Some(header) = rules::cookie_header(cookies, &url, now) else {
        return Ok(rules::Verdict::NotLoggedIn);
    };
    let client = reqwest::Client::builder()
        .timeout(PROBE_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(format!("Eidon/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("client: {e}"))?;
    let mut value = reqwest::header::HeaderValue::from_str(&header)
        .map_err(|_| "Cookie 里有不能放进请求头的字符".to_string())?;
    value.set_sensitive(true);
    let mut req = client
        .get(url.clone())
        .header(reqwest::header::COOKIE, value)
        .header(reqwest::header::ACCEPT, "application/json");
    if let Some((name, token)) = csrf(cfg, cookies, &url, now) {
        req = req.header(name, token);
    }
    let resp = req.send().await.map_err(|e| http::describe_error(&e))?;
    let status = resp.status().as_u16();
    let body = http::read_capped(resp)
        .await
        .map_err(|e| e.user_message())?;
    let is_json = serde_json::from_slice::<serde_json::Value>(&body).is_ok();
    Ok(rules::verdict(status, is_json))
}

/// 配了 CSRF 映射、且有那个 Cookie 时，要加的请求头。
pub fn csrf(
    cfg: &HttpConfig,
    cookies: &[StoredCookie],
    url: &Url,
    now: i64,
) -> Option<(reqwest::header::HeaderName, reqwest::header::HeaderValue)> {
    let cookie = cfg.csrf_cookie.as_deref()?;
    let header = http::check_header_name(cfg.csrf_header.as_deref()?).ok()?;
    let token = rules::csrf_value(cookies, cookie, url, now)?;
    let mut value = reqwest::header::HeaderValue::from_str(&token).ok()?;
    value.set_sensitive(true);
    Some((header, value))
}

fn login_label(id: &str) -> Result<String, AppError> {
    Ok(format!("{LOGIN_LABEL_PREFIX}{}", checked_id(id)?))
}

fn write_marker(id: &str) {
    if let Some(dir) = dir_for(id) {
        if let Err(e) =
            std::fs::create_dir_all(&dir).and_then(|()| std::fs::write(dir.join(MARKER), b""))
        {
            tracing::warn!(error = %e, "writing browser session marker failed");
        }
    }
}

/// 打开登录窗口，等用户登完：轮询 Cookie，检测路径通过就收下会话、关窗。用户关窗 = 取消。
pub async fn login(app: &AppHandle, id: &str, cfg: &HttpConfig) -> Result<(), AppError> {
    let label = login_label(id)?;
    let host = host_of(cfg)?;
    check_url(cfg)?;
    let start = match cfg.login_url.as_deref().filter(|u| !u.trim().is_empty()) {
        Some(u) => Url::parse(u.trim())
            .map_err(|_| AppError::InvalidInput("登录地址不是合法地址".into()))?,
        None => http::parse_base(&cfg.base_url)?,
    };
    if !rules::allowed_navigation(&start) {
        return Err(AppError::InvalidInput("登录地址必须是 http(s)".into()));
    }
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.set_focus();
        return Err(AppError::InvalidInput("登录窗口已经开着".into()));
    }
    if let Some(dir) = dir_for(id) {
        let _ = std::fs::create_dir_all(dir.join("webview"));
    }

    let popup_app = app.clone();
    let popup_label = label.clone();
    let win = builder(app, &label, start.clone(), id)
        .title(rules::window_title(&start))
        .inner_size(1000.0, 760.0)
        .on_navigation(rules::allowed_navigation)
        // 弹窗（「用某某账号登录」）不另开窗口：在这个窗口里打开，同样只许 http(s)
        .on_new_window(move |url, _| {
            if rules::allowed_navigation(&url) {
                if let Some(w) = popup_app.get_webview_window(&popup_label) {
                    let _ = w.navigate(url);
                }
            }
            tauri::webview::NewWindowResponse::Deny
        })
        .on_page_load(|w, payload| {
            let _ = w.set_title(&rules::window_title(payload.url()));
        })
        .build()
        .map_err(|e| AppError::Internal(format!("login window: {e}")))?;
    let _ = win.set_focus();

    let deadline = tokio::time::Instant::now() + LOGIN_TIMEOUT;
    let mut last: Option<String> = None;
    loop {
        tokio::time::sleep(POLL_INTERVAL).await;
        if app.get_webview_window(&label).is_none() {
            return Err(AppError::InvalidInput("登录已取消".into()));
        }
        if tokio::time::Instant::now() >= deadline {
            let _ = win.close();
            return Err(AppError::InvalidInput(match last {
                Some(why) => format!("等登录超时（5 分钟）：{why}"),
                None => "等登录超时（5 分钟）".into(),
            }));
        }
        let Ok(cookies) = read_cookies(&win, &host) else {
            continue;
        };
        if cookies.is_empty() {
            continue;
        }
        match probe(cfg, &cookies).await {
            Ok(rules::Verdict::LoggedIn) => {
                set_entry(id, Some(Entry::Live(cookies)));
                write_marker(id);
                let _ = win.close();
                notify(id);
                return Ok(());
            }
            Ok(rules::Verdict::NotLoggedIn) => last = Some("检测路径还没通过".into()),
            Ok(rules::Verdict::Failed(status)) => {
                last = Some(format!("检测路径返回 HTTP {status}"))
            }
            Err(why) => last = Some(why),
        }
    }
}

/// 取消正在进行的登录（关掉登录窗口；等待的那一边随之返回「已取消」）。
pub fn cancel_login(app: &AppHandle, id: &str) -> bool {
    let Ok(label) = login_label(id) else {
        return false;
    };
    match app.get_webview_window(&label) {
        Some(w) => w.close().is_ok(),
        None => false,
    }
}

/// 隐藏窗口：只为了碰这条连接的 Cookie 存储，加载空白页，不访问远端。
fn hidden(app: &AppHandle, id: &str, purpose: &str) -> Option<WebviewWindow> {
    let label = format!("{HIDDEN_LABEL_PREFIX}{purpose}-{}", checked_id(id).ok()?);
    if app.get_webview_window(&label).is_some() {
        return None;
    }
    let blank = Url::parse("about:blank").ok()?;
    builder(app, &label, blank, id)
        .visible(false)
        .build()
        .map_err(|e| tracing::warn!(error = %e, "hidden session window failed"))
        .ok()
}

/// 启动时静默恢复：登录过的连接用隐藏窗口打开同一份存储，读回 Cookie，检测一次。
/// 连不上网（检测发不出去）就先留着会话，取数时再见分晓；检测说没登录就是「需重新登录」。
pub async fn restore(app: &AppHandle, connections: Vec<(String, HttpConfig)>) {
    for (id, cfg) in connections {
        if !signed_in_before(&id) || entry(&id).is_some() {
            continue;
        }
        set_entry(&id, Some(Entry::Restoring));
        notify(&id);
        let restored = restore_one(app, &id, &cfg).await;
        set_entry(&id, Some(restored.map_or(Entry::Expired, Entry::Live)));
        notify(&id);
    }
}

async fn restore_one(app: &AppHandle, id: &str, cfg: &HttpConfig) -> Option<Vec<StoredCookie>> {
    let host = host_of(cfg).ok()?;
    let win = hidden(app, id, "restore")?;
    let mut found = Vec::new();
    // 存储要一会儿才交得出 Cookie 列表
    for _ in 0..10 {
        tokio::time::sleep(Duration::from_millis(300)).await;
        if let Ok(c) = read_cookies(&win, &host) {
            if !c.is_empty() {
                found = c;
                break;
            }
        }
    }
    let _ = win.close();
    if found.is_empty() {
        return None;
    }
    match probe(cfg, &found).await {
        Ok(rules::Verdict::LoggedIn) | Err(_) => Some(found),
        Ok(rules::Verdict::Failed(_)) => Some(found),
        Ok(rules::Verdict::NotLoggedIn) => None,
    }
}

/// 断开 / 删连接：丢掉内存里的会话，清掉这条连接的存储（或共用存储里这个主机的 Cookie），删掉记号。
pub async fn forget(app: &AppHandle, id: &str, base_url: Option<&str>) {
    let Ok(id) = checked_id(id) else {
        return;
    };
    set_entry(id, None);
    cancel_login(app, id);
    clear_store(app, id, base_url).await;
    if let Some(dir) = dir_for(id) {
        if dir.exists() {
            if let Err(e) = std::fs::remove_dir_all(&dir) {
                // Windows 上 WebView2 进程可能还没放开文件；Cookie 已经在上面清掉了
                tracing::warn!(error = %e, "removing browser session dir failed");
                let _ = std::fs::remove_file(dir.join(MARKER));
            }
        }
    }
    notify(id);
}

#[cfg(target_os = "macos")]
async fn clear_store(app: &AppHandle, id: &str, base_url: Option<&str>) {
    if isolated_store() {
        // 用这个存储的窗口要先关掉，否则删不掉（DataStoreInUse）
        tokio::time::sleep(Duration::from_millis(300)).await;
        if app.remove_data_store(store_id(id)).await.is_ok() {
            return;
        }
        if let Some(win) = hidden(app, id, "clear") {
            tokio::time::sleep(Duration::from_millis(300)).await;
            let _ = win.clear_all_browsing_data();
            let _ = win.close();
            tokio::time::sleep(Duration::from_millis(300)).await;
            let _ = app.remove_data_store(store_id(id)).await;
        }
        return;
    }
    // macOS 14 以下：共用存储，只删这个主机会收到的 Cookie
    let host = base_url
        .and_then(|u| Url::parse(u).ok())
        .and_then(|u| u.host_str().map(str::to_ascii_lowercase));
    let (Some(host), Some(win)) = (host, hidden(app, id, "clear")) else {
        return;
    };
    tokio::time::sleep(Duration::from_millis(400)).await;
    if let Ok(cookies) = win.cookies() {
        for c in cookies {
            let ours = StoredCookie::new(c.name(), "", c.domain(), c.path(), false, None)
                .is_some_and(|s| rules::domain_match(&s, &host));
            if ours {
                let _ = win.delete_cookie(c);
            }
        }
    }
    let _ = win.close();
}

#[cfg(not(target_os = "macos"))]
async fn clear_store(app: &AppHandle, id: &str, _base_url: Option<&str>) {
    if dir_for(id).is_some_and(|d| d.join("webview").exists()) {
        if let Some(win) = hidden(app, id, "clear") {
            tokio::time::sleep(Duration::from_millis(400)).await;
            let _ = win.clear_all_browsing_data();
            let _ = win.close();
            tokio::time::sleep(Duration::from_millis(400)).await;
        }
    }
}

/// 测试用：直接放一份会话进内存（WebView 测不了）。
#[cfg(test)]
pub(crate) fn set_live_for_test(id: &str, cookies: Option<Vec<StoredCookie>>) {
    set_entry(id, cookies.map(Entry::Live));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn store_id_is_stable_per_connection_and_a_v4_uuid() {
        let a = store_id("conn-a");
        assert_eq!(a, store_id("conn-a"));
        assert_ne!(a, store_id("conn-b"));
        assert_eq!(a[6] >> 4, 4, "version nibble");
        assert_eq!(a[8] >> 6, 0b10, "RFC 4122 variant");
    }

    #[test]
    fn labels_only_carry_safe_ids() {
        assert_eq!(login_label("conn-1").unwrap(), "browser-login-conn-1");
        assert!(login_label("../x").is_err());
        assert!(login_label("a b").is_err());
    }

    /// 内存里的会话：没有 → 需登录；有 → 已登录、能取到 Cookie；失效 → 取不到，报「重新登录」。
    #[test]
    fn session_states_without_leaking_values() {
        let id = "conn-state-test";
        set_entry(id, None);
        assert_eq!(state(id), BrowserSessionState::NeedsLogin);
        assert!(cookies_for(id).unwrap_err().user_message().contains("登录"));

        let c =
            StoredCookie::new("sid", "secret", Some("api.example.com"), None, true, None).unwrap();
        set_entry(id, Some(Entry::Live(vec![c])));
        assert_eq!(state(id), BrowserSessionState::LoggedIn);
        assert_eq!(cookies_for(id).unwrap().len(), 1);

        mark_expired(id);
        assert_eq!(state(id), BrowserSessionState::Expired);
        let err = cookies_for(id).unwrap_err().user_message();
        assert!(err.contains("重新登录"));
        assert!(!err.contains("secret"));
        set_entry(id, None);
    }

    #[test]
    fn csrf_header_uses_the_mapped_cookie() {
        let cfg = HttpConfig {
            base_url: "https://api.example.com/".into(),
            csrf_cookie: Some("XSRF-TOKEN".into()),
            csrf_header: Some("X-XSRF-TOKEN".into()),
            ..Default::default()
        };
        let c = StoredCookie::new("XSRF-TOKEN", "tok", Some(".example.com"), None, false, None)
            .unwrap();
        let url = Url::parse("https://api.example.com/v1").unwrap();
        let (name, value) = csrf(&cfg, std::slice::from_ref(&c), &url, 0).unwrap();
        assert_eq!(name.as_str(), "x-xsrf-token");
        assert_eq!(value.to_str().unwrap(), "tok");
        // 映射没配全 / 头名是 Cookie：不加
        let half = HttpConfig {
            csrf_header: None,
            ..cfg.clone()
        };
        assert!(csrf(&half, std::slice::from_ref(&c), &url, 0).is_none());
        let cookie_header = HttpConfig {
            csrf_header: Some("Cookie".into()),
            ..cfg
        };
        assert!(csrf(&cookie_header, &[c], &url, 0).is_none());
    }
}
