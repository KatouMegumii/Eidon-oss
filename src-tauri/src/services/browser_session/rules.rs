//! 浏览器登录里不碰 WebView 的那部分（全部有单测）：哪些 Cookie 发给哪个地址、检测结果怎么判、
//! 取数时怎样算「被登出了」、CSRF 头的值从哪来、窗口标题与导航白名单。
//!
//! Cookie 的匹配照 RFC 6265 §5.1.3（domain-match）、§5.1.4（path-match）与 §5.4（Secure、排序）：
//!
//! - **域**：WebView 交出来的 Cookie，域名以 `.` 开头的是「域 Cookie」（发给这个域与它的子域），
//!   不带点的是「仅主机」（只发给这一个主机）。WebKit、WebView2、libsoup 都是这个约定。
//!   所以父域的 SSO Cookie（`.example.com`）会发给 `api.example.com`，而兄弟子域
//!   `sso.example.com` 的仅主机 Cookie 不会。IP 地址只认完全相同。
//! - **路径**：请求路径等于 Cookie 的路径，或以它为前缀且在 `/` 处断开。
//! - **Secure**：只发给 https。过期的不发。

use url::Url;

/// 内存里的一个 Cookie（规范化过：域名小写、去掉开头的点，`host_only` 记下有没有点）。
///
/// `Debug` 故意不打印值：这个类型会出现在错误与断言输出里。
#[derive(Clone, PartialEq, Eq)]
pub struct StoredCookie {
    pub name: String,
    pub value: String,
    pub domain: String,
    pub host_only: bool,
    pub path: String,
    pub secure: bool,
    /// Unix 秒；`None` = 会话 Cookie。
    pub expires: Option<i64>,
}

impl std::fmt::Debug for StoredCookie {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("StoredCookie")
            .field("name", &self.name)
            .field("value", &"<redacted>")
            .field("domain", &self.domain)
            .field("host_only", &self.host_only)
            .field("path", &self.path)
            .field("secure", &self.secure)
            .finish()
    }
}

impl StoredCookie {
    /// 从 WebView 交出来的字段建一个。没有域名的不收（不知道它属于谁）。
    pub fn new(
        name: &str,
        value: &str,
        domain: Option<&str>,
        path: Option<&str>,
        secure: bool,
        expires: Option<i64>,
    ) -> Option<Self> {
        let raw = domain?.trim();
        let host_only = !raw.starts_with('.');
        let domain = raw.trim_start_matches('.').to_ascii_lowercase();
        if domain.is_empty() || name.is_empty() {
            return None;
        }
        let path = match path {
            Some(p) if p.starts_with('/') => p.to_string(),
            _ => "/".to_string(),
        };
        Some(Self {
            name: name.to_string(),
            value: value.to_string(),
            domain,
            host_only,
            path,
            secure,
            expires,
        })
    }

    fn expired(&self, now: i64) -> bool {
        self.expires.is_some_and(|t| t <= now)
    }
}

fn is_ip(host: &str) -> bool {
    host.parse::<std::net::IpAddr>().is_ok() || host.starts_with('[')
}

/// RFC 6265 §5.1.3：这个 Cookie 的域是否覆盖 `host`。
pub fn domain_match(cookie: &StoredCookie, host: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    if host == cookie.domain {
        return true;
    }
    !cookie.host_only && !is_ip(&host) && host.ends_with(&format!(".{}", cookie.domain))
}

/// RFC 6265 §5.1.4。
pub fn path_match(request_path: &str, cookie_path: &str) -> bool {
    let req = if request_path.is_empty() {
        "/"
    } else {
        request_path
    };
    if req == cookie_path {
        return true;
    }
    req.starts_with(cookie_path)
        && (cookie_path.ends_with('/') || req[cookie_path.len()..].starts_with('/'))
}

/// 这个 Cookie 该不该随对 `url` 的请求发出去。
pub fn applies(cookie: &StoredCookie, url: &Url, now: i64) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };
    matches!(url.scheme(), "http" | "https")
        && domain_match(cookie, host)
        && path_match(url.path(), &cookie.path)
        && (!cookie.secure || url.scheme() == "https")
        && !cookie.expired(now)
}

/// 这条连接要留在内存里的 Cookie：域覆盖根地址的主机（路径与 Secure 到发请求时再看）。
pub fn for_host(cookies: Vec<StoredCookie>, host: &str) -> Vec<StoredCookie> {
    cookies
        .into_iter()
        .filter(|c| domain_match(c, host))
        .collect()
}

/// 对 `url` 的请求要带的 `Cookie:` 头；一个都不适用就是 `None`。路径长的排前面（§5.4）。
pub fn cookie_header(cookies: &[StoredCookie], url: &Url, now: i64) -> Option<String> {
    let mut picked: Vec<&StoredCookie> = cookies.iter().filter(|c| applies(c, url, now)).collect();
    if picked.is_empty() {
        return None;
    }
    picked.sort_by_key(|c| std::cmp::Reverse(c.path.len()));
    Some(
        picked
            .iter()
            .map(|c| format!("{}={}", c.name, c.value))
            .collect::<Vec<_>>()
            .join("; "),
    )
}

/// CSRF：名叫 `cookie_name` 的那个 Cookie 的值（必须是对 `url` 适用的那一个）。
pub fn csrf_value(
    cookies: &[StoredCookie],
    cookie_name: &str,
    url: &Url,
    now: i64,
) -> Option<String> {
    cookies
        .iter()
        .filter(|c| c.name == cookie_name && applies(c, url, now))
        .max_by_key(|c| c.path.len())
        .map(|c| c.value.clone())
}

/// Cookie 名是否合法（CSRF 那一栏填的）：非空、可见 ASCII、不含分隔符。
pub fn valid_cookie_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name.bytes().all(|b| {
            b.is_ascii_graphic()
                && !matches!(
                    b,
                    b'(' | b')'
                        | b'<'
                        | b'>'
                        | b'@'
                        | b','
                        | b';'
                        | b':'
                        | b'\\'
                        | b'"'
                        | b'/'
                        | b'['
                        | b']'
                        | b'?'
                        | b'='
                        | b'{'
                        | b'}'
                )
        })
}

/// 请求检测路径的结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    LoggedIn,
    /// 没登录（401 / 403、被重定向、或回来的是登录页那样的非 JSON）。
    NotLoggedIn,
    /// 服务出错（5xx 之类）：说不清登没登录。
    Failed(u16),
}

/// 检测路径的判定：2xx 且响应是 JSON 才算登录了。重定向（检测请求不跟）一律当作跳去登录页。
pub fn verdict(status: u16, body_is_json: bool) -> Verdict {
    match status {
        200..=299 if body_is_json => Verdict::LoggedIn,
        200..=299 | 300..=399 | 401 | 403 => Verdict::NotLoggedIn,
        other => Verdict::Failed(other),
    }
}

/// 取数时的判定：带着会话却拿到 401、被重定向到别的主机、或 2xx 却是 HTML（登录页）——会话失效了。
/// 403 不算：多半是这个账号没权限，重新登录也没用。
pub fn looks_logged_out(status: u16, content_type: Option<&str>, redirect_blocked: bool) -> bool {
    if redirect_blocked || status == 401 {
        return true;
    }
    (200..300).contains(&status)
        && content_type.is_some_and(|ct| ct.to_ascii_lowercase().starts_with("text/html"))
}

/// 登录窗口只许去 http(s)；`file:`、自定义协议、`javascript:` 一律拦下。
pub fn allowed_navigation(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
}

/// 登录窗口的标题：没有地址栏，所以标题实时写着当前在哪个站。
pub fn window_title(url: &Url) -> String {
    match url.host_str() {
        Some(host) => format!("登录 · {host}"),
        None => "登录".to_string(),
    }
}

/// `SystemVersion.plist` 里的 macOS 大版本号。
pub fn macos_major(plist: &str) -> Option<u32> {
    let at = plist.find("<key>ProductVersion</key>")?;
    let rest = &plist[at..];
    let start = rest.find("<string>")? + "<string>".len();
    let end = rest[start..].find("</string>")? + start;
    rest[start..end].trim().split('.').next()?.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cookie(name: &str, domain: &str, path: &str, secure: bool) -> StoredCookie {
        StoredCookie::new(name, "v", Some(domain), Some(path), secure, None).unwrap()
    }
    fn url(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn domain_match_same_host_parent_domain_and_not_siblings() {
        let host_only = cookie("a", "api.example.com", "/", false);
        assert!(host_only.host_only);
        assert!(domain_match(&host_only, "api.example.com"));
        assert!(domain_match(&host_only, "API.Example.com"));
        // 仅主机的 Cookie 不发给子域
        assert!(!domain_match(&host_only, "v2.api.example.com"));

        let parent = cookie("sso", ".example.com", "/", false);
        assert!(!parent.host_only);
        assert!(domain_match(&parent, "api.example.com"));
        assert!(domain_match(&parent, "example.com"));
        assert!(domain_match(&parent, "a.b.example.com"));

        // 兄弟子域的仅主机 Cookie 不带
        let sibling = cookie("JSESSIONID", "sso.example.com", "/", false);
        assert!(!domain_match(&sibling, "api.example.com"));
        // 后缀要落在标签边界上
        let other = cookie("x", ".ample.com", "/", false);
        assert!(!domain_match(&other, "api.example.com"));
        assert!(!domain_match(
            &cookie("x", ".com.cn", "/", false),
            "example.com"
        ));
        // IP 只认完全相同
        let ip = cookie("x", ".0.0.1", "/", false);
        assert!(!domain_match(&ip, "127.0.0.1"));
        assert!(domain_match(
            &cookie("x", "127.0.0.1", "/", false),
            "127.0.0.1"
        ));
    }

    #[test]
    fn path_and_secure_are_respected() {
        let api = cookie("a", "api.example.com", "/api", false);
        assert!(applies(&api, &url("https://api.example.com/api"), 0));
        assert!(applies(&api, &url("https://api.example.com/api/v1/x"), 0));
        assert!(!applies(&api, &url("https://api.example.com/apiv2"), 0));
        assert!(!applies(&api, &url("https://api.example.com/"), 0));
        assert!(path_match("/docs/", "/"));
        assert!(path_match("/a/b", "/a/"));

        let secure = cookie("s", "api.example.com", "/", true);
        assert!(applies(&secure, &url("https://api.example.com/x"), 0));
        assert!(!applies(&secure, &url("http://api.example.com/x"), 0));

        let mut old = cookie("o", "api.example.com", "/", false);
        old.expires = Some(100);
        assert!(!applies(&old, &url("https://api.example.com/"), 101));
        assert!(applies(&old, &url("https://api.example.com/"), 99));
    }

    #[test]
    fn cookie_header_picks_only_applicable_cookies_longest_path_first() {
        let cookies = vec![
            cookie("root", ".example.com", "/", false),
            cookie("deep", "api.example.com", "/v1/items", false),
            cookie("sibling", "sso.example.com", "/", false),
            cookie("tls", "api.example.com", "/", true),
        ];
        let header = cookie_header(&cookies, &url("http://api.example.com/v1/items/3"), 0).unwrap();
        assert_eq!(header, "deep=v; root=v");
        assert_eq!(
            cookie_header(&cookies, &url("https://other.org/"), 0),
            None,
            "nothing applies to another site"
        );
        // 留在内存里的：域覆盖根地址主机的（兄弟子域的扔掉）
        let kept = for_host(cookies, "api.example.com");
        assert_eq!(
            kept.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(),
            ["root", "deep", "tls"]
        );
    }

    #[test]
    fn cookies_without_a_domain_are_dropped_and_debug_hides_values() {
        assert!(StoredCookie::new("a", "v", None, None, false, None).is_none());
        let c = StoredCookie::new("a", "secret-value", Some("x.com"), None, false, None).unwrap();
        assert_eq!(c.path, "/");
        assert!(!format!("{c:?}").contains("secret-value"));
    }

    #[test]
    fn csrf_value_comes_from_the_named_applicable_cookie() {
        let mut token = cookie("XSRF-TOKEN", ".example.com", "/", false);
        token.value = "t-123".into();
        let mut stale = cookie("XSRF-TOKEN", "sso.example.com", "/", false);
        stale.value = "wrong".into();
        let cookies = vec![stale, token, cookie("other", ".example.com", "/", false)];
        assert_eq!(
            csrf_value(&cookies, "XSRF-TOKEN", &url("https://api.example.com/x"), 0).as_deref(),
            Some("t-123")
        );
        assert_eq!(
            csrf_value(&cookies, "csrftoken", &url("https://api.example.com/x"), 0),
            None
        );
        assert!(valid_cookie_name("XSRF-TOKEN"));
        assert!(!valid_cookie_name("a=b"));
        assert!(!valid_cookie_name("a b"));
        assert!(!valid_cookie_name(""));
    }

    #[test]
    fn verdict_needs_2xx_json() {
        assert_eq!(verdict(200, true), Verdict::LoggedIn);
        assert_eq!(verdict(204, true), Verdict::LoggedIn);
        // 200 但回来的是登录页（HTML）
        assert_eq!(verdict(200, false), Verdict::NotLoggedIn);
        assert_eq!(verdict(302, false), Verdict::NotLoggedIn);
        assert_eq!(verdict(401, true), Verdict::NotLoggedIn);
        assert_eq!(verdict(403, false), Verdict::NotLoggedIn);
        assert_eq!(verdict(500, false), Verdict::Failed(500));
        assert_eq!(verdict(404, true), Verdict::Failed(404));
    }

    #[test]
    fn logged_out_detection_during_fetch() {
        assert!(looks_logged_out(401, Some("application/json"), false));
        assert!(looks_logged_out(
            200,
            Some("text/html; charset=utf-8"),
            false
        ));
        assert!(looks_logged_out(200, None, true));
        assert!(!looks_logged_out(200, Some("application/json"), false));
        assert!(!looks_logged_out(403, Some("application/json"), false));
        assert!(!looks_logged_out(500, Some("text/html"), false));
    }

    #[test]
    fn navigation_whitelist_and_title() {
        assert!(allowed_navigation(&url("https://sso.example.com/login")));
        assert!(allowed_navigation(&url("http://localhost:8080/")));
        assert!(!allowed_navigation(&url("file:///etc/passwd")));
        assert!(!allowed_navigation(&url("tauri://localhost/")));
        assert!(!allowed_navigation(&url("javascript:alert(1)")));
        assert!(!allowed_navigation(&url("myapp://callback")));
        assert_eq!(
            window_title(&url("https://sso.example.com/a?b=1")),
            "登录 · sso.example.com"
        );
    }

    #[test]
    fn reads_the_macos_major_version() {
        let plist = "<dict>\n\t<key>ProductName</key>\n\t<string>macOS</string>\n\t<key>ProductVersion</key>\n\t<string>14.5</string>\n</dict>";
        assert_eq!(macos_major(plist), Some(14));
        assert_eq!(
            macos_major("<key>ProductVersion</key><string>13.6.1</string>"),
            Some(13)
        );
        assert_eq!(macos_major("garbage"), None);
    }
}
