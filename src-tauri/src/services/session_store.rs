//! 会话的**文件存储**：一对话一个只追加的 JSONL 日志。
//!
//! ```text
//! <workspace>/projects/<项目>--<id8>/sessions/<标题>--<id8>.session.jsonl
//! <workspace>/sessions/<标题>--<id8>.session.jsonl          # 不属于任何项目的全局对话
//! <workspace>/attachments/<sha256>.<ext>                     # 对话里的图片（不内联）
//! ```
//!
//! ## 为什么是只追加
//!
//! P4 第一版每轮把整份 transcript 重写一遍（tmp + rename）。这在几百 KB 上没出事，
//! 但它是**整份覆盖**：一个写坏的字节就能把整段对话带走，也没法看出"哪一轮之后变了"。
//! 现在对齐 DSH / Claude Code：**只追加**，每行一条记录、带单调 `seq` 和 sha256 校验，
//! 读到坏行就停在那一行（撕裂的尾巴只会丢掉最后一个未完成批次）。
//!
//! ## 行格式
//!
//! | 行 | 作用 |
//! | --- | --- |
//! | `hdr` | 第一行，身份（id / 项目 / 创建时间 / 初始标题 / 模型） |
//! | `msg` | `base` + `items`：**从第 `base` 条起整段替换**（普通一轮 = 纯追加；重新生成 = 从更早处重写） |
//! | `meta` | 稀疏元信息补丁（标题 / 置顶 / 归档 / 目标 / 模型 / 上下文分项） |
//! | `run` | 一轮运行账本（状态 / 耗时 / token / 失败原因），`agent_runs` 表从此只是备份 |
//!
//! `msg` 用 `base` 而不是纯 append：pi 会改写 transcript（工具结果回填、重新生成会截断），
//! 纯 append 对不上；`base` 让"从哪一条开始不一样"变成显式事实，重放 = 逐行 truncate+extend。
//!
//! ## 图片不内联
//!
//! 消息里的 `{"type":"image","data":"<base64>"}` 在落盘前换成
//! `{"type":"image","mimeType":…,"ref":"<sha256>.<ext>"}`，字节进 `attachments/`（按内容寻址，
//! 同一张图在两段对话里只存一份）。读回来时再还原成 base64，前端与 pi 无感。

use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::Connection;
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

use crate::domain::agent_session::{
    AgentRun, AgentRunInput, AgentRunSummary, AgentSession, ContextComposition, TokenPoint,
};
use crate::error::AppError;
use crate::repo::agent_session::SqliteAgentSessionRepo;
use crate::repo::session_index::SqliteSessionIndexRepo;
use crate::services::project_paths;

/// 当前日志格式版本（第一行 `hdr.v`）。读到更大的版本拒绝读。
pub const LOG_VERSION: u32 = 2;
pub const SESSION_EXT: &str = ".session.jsonl";

/// 老 P4 v1 布局的两个文件（迁移用）。
const V1_META_EXT: &str = ".session.json";
const V1_MESSAGES_EXT: &str = ".messages.jsonl";

const EXPORT_FLAG_KEY: &str = "agent_sessions_exported_at";
const V2_FLAG_KEY: &str = "agent_session_logs_v2_at";
/// 一次性修复：v2 第一次迁移时同名会话可能挤进同一个日志（见 `unique_path`）。
const V2_REPAIR_FLAG: &str = "agent_session_logs_v2_repaired_at";

/// 解析出来的一段对话：元信息 + 消息 + 运行账本。
pub struct SessionLog {
    pub session: AgentSession,
    pub messages: Vec<Value>,
    pub runs: Vec<AgentRun>,
}

pub fn sessions_dir(root: &Path, project_id: Option<&str>) -> PathBuf {
    match project_id {
        Some(pid) => project_paths::resolve(&root.join("projects"), pid).join("sessions"),
        None => root.join("sessions"),
    }
}

/// 会话 id 的短标识。
///
/// 会话 id 长这样：`agent-mv9a01da-nn1gwv`。直接取前 8 位会**每段都是 `agent-mv`**，
/// 同标题的两段对话就会撞成同一个文件名（第二段会追加进第一段的日志）。所以先剥掉
/// `agent-` 前缀，再取 8 位。
pub fn session_short(id: &str) -> String {
    let rest = id.split_once('-').map(|(head, tail)| {
        if head.chars().all(|c| c.is_ascii_alphabetic()) {
            tail
        } else {
            id
        }
    });
    let raw = rest.unwrap_or(id);
    raw.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .collect()
}

/// 会话文件名：`<标题 slug>--<id8>.session.jsonl`。
pub fn file_name(title: &str, id: &str) -> String {
    let short = session_short(id);
    let short = if short.is_empty() {
        project_paths::short_id(id)
    } else {
        short
    };
    format!("{}--{short}{SESSION_EXT}", project_paths::slug(title))
}

pub fn attachments_dir(root: &Path) -> PathBuf {
    root.join("attachments")
}

// ── 行编码 / 校验 ────────────────────────────────────────────────────────

fn hex(digest: impl AsRef<[u8]>) -> String {
    digest.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

fn sha256_hex(bytes: &[u8]) -> String {
    hex(Sha256::digest(bytes))
}

/// 行内容的校验和：对**没有 `crc` 字段**的那份 JSON 取 sha256 前 16 位。
/// `serde_json` 默认按 key 排序（BTreeMap），所以同一份内容序列化结果稳定。
fn line_crc(obj: &Map<String, Value>) -> String {
    let body = Value::Object(obj.clone()).to_string();
    sha256_hex(body.as_bytes())[..16].to_string()
}

fn encode_line(mut obj: Map<String, Value>) -> String {
    let crc = line_crc(&obj);
    obj.insert("crc".to_string(), Value::String(crc));
    Value::Object(obj).to_string()
}

/// 解码一行：JSON 坏 / 校验和不符都返回 `None`（调用方据此停下）。
fn decode_line(line: &str) -> Option<Value> {
    let mut value: Value = serde_json::from_str(line).ok()?;
    let crc = value.get("crc")?.as_str()?.to_string();
    let obj = value.as_object_mut()?;
    obj.remove("crc");
    if line_crc(obj) != crc {
        return None;
    }
    Some(value)
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

// ── 图片外置 ─────────────────────────────────────────────────────────────

fn ext_for_mime(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/svg+xml" => "svg",
        _ => "bin",
    }
}

fn mime_for_ext(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

fn base64_decode(raw: &str) -> Option<Vec<u8>> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    STANDARD.decode(raw).ok()
}

fn base64_encode(bytes: &[u8]) -> String {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    STANDARD.encode(bytes)
}

/// 递归把消息里的内联图片换成 `ref`（字节写进 `attachments/`）。返回是否有改动。
fn externalize_images(root: &Path, value: &mut Value) -> Result<bool, AppError> {
    let mut changed = false;
    match value {
        Value::Object(obj) => {
            let is_image = obj.get("type").and_then(Value::as_str) == Some("image");
            if is_image {
                if let Some(data) = obj.get("data").and_then(Value::as_str) {
                    if !data.is_empty() && obj.get("ref").is_none() {
                        if let Some(bytes) = base64_decode(data) {
                            let mime = obj
                                .get("mimeType")
                                .and_then(Value::as_str)
                                .unwrap_or("image/png");
                            let name = format!("{}.{}", sha256_hex(&bytes), ext_for_mime(mime));
                            let dir = attachments_dir(root);
                            fs::create_dir_all(&dir)?;
                            let path = dir.join(&name);
                            if !path.exists() {
                                crate::services::workspace::write_bytes_atomic(&path, &bytes)?;
                            }
                            obj.insert("mimeType".into(), Value::String(mime.to_string()));
                            obj.insert("ref".into(), Value::String(name));
                            obj.insert("data".into(), Value::String(String::new()));
                            changed = true;
                        }
                    }
                }
            }
            for (_, child) in obj.iter_mut() {
                changed |= externalize_images(root, child)?;
            }
        }
        Value::Array(items) => {
            for item in items {
                changed |= externalize_images(root, item)?;
            }
        }
        _ => {}
    }
    Ok(changed)
}

/// 反过来：把 `ref` 读回成 `data`（前端与 pi 看到的是原来的形状）。
fn hydrate_images(root: &Path, value: &mut Value) {
    match value {
        Value::Object(obj) => {
            let is_image = obj.get("type").and_then(Value::as_str) == Some("image");
            if is_image {
                let has_data = obj
                    .get("data")
                    .and_then(Value::as_str)
                    .is_some_and(|d| !d.is_empty());
                if !has_data {
                    let name = obj.get("ref").and_then(Value::as_str).map(str::to_string);
                    if let Some(name) = name {
                        let path = attachments_dir(root).join(&name);
                        if let Ok(bytes) = fs::read(&path) {
                            obj.insert("data".into(), Value::String(base64_encode(&bytes)));
                            if obj.get("mimeType").is_none() {
                                let ext = name.rsplit('.').next().unwrap_or("bin");
                                obj.insert(
                                    "mimeType".into(),
                                    Value::String(mime_for_ext(ext).to_string()),
                                );
                            }
                        } else {
                            tracing::warn!(ref = %name, "attachment missing — image left empty");
                        }
                    }
                }
            }
            for (_, child) in obj.iter_mut() {
                hydrate_images(root, child);
            }
        }
        Value::Array(items) => {
            for item in items {
                hydrate_images(root, item);
            }
        }
        _ => {}
    }
}

// ── 读 ──────────────────────────────────────────────────────────────────

fn apply_meta(session: &mut AgentSession, value: &Value) {
    let Some(obj) = value.as_object() else { return };
    if let Some(title) = obj.get("title").and_then(Value::as_str) {
        session.title = title.to_string();
    }
    if let Some(model) = obj.get("model").and_then(Value::as_str) {
        session.model = Some(model.to_string());
    }
    if let Some(level) = obj.get("thinking_level").and_then(Value::as_str) {
        session.thinking_level = Some(level.to_string());
    }
    if let Some(goal) = obj.get("goal").and_then(Value::as_str) {
        session.goal = Some(goal.to_string());
    }
    if obj.get("goal").is_some_and(Value::is_null) {
        session.goal = None;
    }
    if let Some(pinned) = obj.get("pinned").and_then(Value::as_bool) {
        session.pinned = pinned;
    }
    if let Some(archived) = obj.get("archived").and_then(Value::as_bool) {
        session.archived = archived;
    }
    if let Some(composition) = obj.get("context_composition") {
        session.context_composition = serde_json::from_value(composition.clone()).ok();
    }
    if let Some(updated) = obj.get("updated_at").and_then(Value::as_i64) {
        session.updated_at = updated;
    }
}

fn run_from(value: &Value, session_id: &str) -> Option<AgentRun> {
    let obj = value.as_object()?;
    Some(AgentRun {
        id: obj.get("seq").and_then(Value::as_i64).unwrap_or(0),
        session_id: session_id.to_string(),
        status: obj.get("status")?.as_str()?.to_string(),
        started_at: obj.get("started_at").and_then(Value::as_i64).unwrap_or(0),
        ended_at: obj.get("at").and_then(Value::as_i64).unwrap_or(0),
        duration_ms: obj.get("duration_ms").and_then(Value::as_i64),
        tokens: obj.get("tokens").and_then(Value::as_i64),
        model: obj.get("model").and_then(Value::as_str).map(str::to_string),
        endpoint_id: obj
            .get("endpoint_id")
            .and_then(Value::as_str)
            .map(str::to_string),
        error: obj.get("error").and_then(Value::as_str).map(str::to_string),
    })
}

/// 逐行重放。读到第一行坏行就停（撕裂的尾巴只影响最后那一段）。
pub fn read_log(root: &Path, path: &Path) -> Result<SessionLog, AppError> {
    let raw = fs::read_to_string(path)?;
    let mut session: Option<AgentSession> = None;
    let mut messages: Vec<Value> = Vec::new();
    let mut runs: Vec<AgentRun> = Vec::new();
    let mut last_seq = 0i64;

    for (index, line) in raw.lines().enumerate() {
        if line.trim().is_empty() {
            continue;
        }
        let Some(value) = decode_line(line) else {
            tracing::warn!(path = %path.display(), line = index, "corrupt session line — stopping replay");
            break;
        };
        let kind = value.get("t").and_then(Value::as_str).unwrap_or("");
        let seq = value.get("seq").and_then(Value::as_i64).unwrap_or(0);
        if seq != 0 {
            if seq <= last_seq {
                tracing::warn!(path = %path.display(), seq, "non-monotonic seq — stopping replay");
                break;
            }
            last_seq = seq;
        }
        match kind {
            "hdr" => {
                let version = value.get("v").and_then(Value::as_u64).unwrap_or(0);
                if version > u64::from(LOG_VERSION) {
                    return Err(AppError::InvalidInput(format!(
                        "会话文件由更新版本的 Eidon 写（v{version}，本机支持 v{LOG_VERSION}）：{}",
                        path.display()
                    )));
                }
                let id = value
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                let mut s = AgentSession {
                    id,
                    title: value
                        .get("title")
                        .and_then(Value::as_str)
                        .unwrap_or("新对话")
                        .to_string(),
                    project_id: value
                        .get("project_id")
                        .and_then(Value::as_str)
                        .map(str::to_string),
                    created_at: value.get("created_at").and_then(Value::as_i64).unwrap_or(0),
                    updated_at: value.get("updated_at").and_then(Value::as_i64).unwrap_or(0),
                    message_count: 0,
                    status: "done".into(),
                    last_run_at: None,
                    last_duration_ms: None,
                    last_tokens: None,
                    model: value
                        .get("model")
                        .and_then(Value::as_str)
                        .map(str::to_string),
                    thinking_level: value
                        .get("thinking_level")
                        .and_then(Value::as_str)
                        .map(str::to_string),
                    context_composition: None,
                    pinned: false,
                    archived: false,
                    goal: None,
                };
                // 头行之外也可能带 meta 字段（省一行）
                apply_meta(&mut s, &value);
                session = Some(s);
            }
            "msg" => {
                let base = value.get("base").and_then(Value::as_u64).unwrap_or(0) as usize;
                let items = value
                    .get("items")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                if base <= messages.len() {
                    messages.truncate(base);
                } else {
                    tracing::warn!(path = %path.display(), base, have = messages.len(), "msg base beyond transcript — appending");
                }
                messages.extend(items);
            }
            "meta" => {
                if let (Some(s), obj) = (session.as_mut(), &value) {
                    apply_meta(s, obj);
                }
            }
            "run" => {
                if let Some(s) = session.as_mut() {
                    if let Some(run) = run_from(&value, &s.id) {
                        s.status = run.status.clone();
                        s.last_run_at = Some(run.ended_at);
                        s.last_duration_ms = run.duration_ms;
                        s.last_tokens = run.tokens;
                        runs.push(run);
                    }
                }
            }
            _ => {}
        }
    }

    let Some(mut session) = session else {
        return Err(AppError::Internal(format!(
            "会话文件缺少 hdr 行（{}）",
            path.display()
        )));
    };
    session.message_count = messages.len() as i64;
    for message in messages.iter_mut() {
        hydrate_images(root, message);
    }
    Ok(SessionLog {
        session,
        messages,
        runs,
    })
}

/// 按 id 找会话文件：先全局目录，再逐个项目的 `sessions/`。
pub fn find_file(root: &Path, id: &str) -> Option<PathBuf> {
    let short = session_short(id);
    let suffix = format!("--{short}{SESSION_EXT}");

    let global = sessions_dir(root, None);
    if let Some(found) = scan_dir_for(&global, &suffix, id) {
        return Some(found);
    }
    let projects = root.join("projects");
    for entry in fs::read_dir(&projects).ok()?.flatten() {
        if !entry.path().is_dir() {
            continue;
        }
        if let Some(found) = scan_dir_for(&entry.path().join("sessions"), &suffix, id) {
            return Some(found);
        }
    }
    None
}

fn scan_dir_for(dir: &Path, suffix: &str, id: &str) -> Option<PathBuf> {
    let entries: Vec<PathBuf> = fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .map(|n| n.to_string_lossy().ends_with(SESSION_EXT))
                .unwrap_or(false)
        })
        .collect();

    // 先按文件名后缀找（快路径）
    for path in &entries {
        let name = path.file_name().map(|n| n.to_string_lossy().to_string());
        if name.as_deref().is_some_and(|n| n.ends_with(suffix))
            && header_id(path).as_deref() == Some(id)
        {
            return Some(path.clone());
        }
    }
    // 撞名时文件名会变成 `…--<short>-2.session.jsonl`：再按头行认一遍真 id。
    for path in &entries {
        if header_id(path).as_deref() == Some(id) {
            return Some(path.clone());
        }
    }
    None
}

/// 一个文件里有几个 `hdr` 行（>1 说明历史上撞过名，需要拆分 / 挪走）。
fn header_count(path: &Path) -> usize {
    let Ok(raw) = fs::read_to_string(path) else {
        return 0;
    };
    raw.lines()
        .filter_map(decode_line)
        .filter(|v| v.get("t").and_then(Value::as_str) == Some("hdr"))
        .count()
}

fn header_id(path: &Path) -> Option<String> {
    // 只读第一行：列表对账要对每个文件调一次，不能为了一个 id 把整份 JSONL 读进内存。
    let file = fs::File::open(path).ok()?;
    let mut line = String::new();
    BufReader::new(file).read_line(&mut line).ok()?;
    let value = decode_line(line.trim_end())?;
    Some(value.get("id")?.as_str()?.to_string())
}

/// 会话文件的路径（"在 Finder 中显示"用）。
pub fn path_for(root: &Path, id: &str) -> Option<PathBuf> {
    find_file(root, id)
}

pub fn load(root: &Path, id: &str) -> Result<Option<SessionLog>, AppError> {
    let Some(path) = find_file(root, id) else {
        return Ok(None);
    };
    read_log(root, &path).map(Some)
}

/// 列表：最近使用在前，置顶最前。`project_id` 为 `Some` 只看那个项目。
pub fn list(
    conn: &Connection,
    root: &Path,
    limit: i64,
    project_id: Option<&str>,
) -> Result<Vec<AgentSession>, AppError> {
    reconcile_index(conn, root)?;
    SqliteSessionIndexRepo(conn).list(project_id, limit)
}

fn mtime_ms(meta: &fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 整表重建会话索引（清空后按文件重扫）。返回建出来的条数。
pub fn rebuild_index(conn: &Connection, root: &Path) -> Result<usize, AppError> {
    SqliteSessionIndexRepo(conn).clear()?;
    reconcile_index(conn, root)?;
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM session_index;", [], |r| r.get(0))?;
    Ok(count as usize)
}

/// 让索引与文件对账：新文件 / mtime+size 变了的文件才重读，没有的文件删行。
///
/// 列表路径**不再整份重放所有 JSONL**：1000 段对话只是 1000 次 stat + 变过的那几段。
/// 索引丢了 / 第一次跑迁移时，所有文件都会走一次"读 + 写索引"（一次性成本）。
fn reconcile_index(conn: &Connection, root: &Path) -> Result<(), AppError> {
    let repo = SqliteSessionIndexRepo(conn);
    let existing = repo.list_meta()?;
    let mut seen: HashSet<String> = HashSet::new();

    for dir in session_dirs(root) {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.ends_with(SESSION_EXT) {
                continue;
            }
            let Ok(meta) = fs::metadata(&path) else {
                continue;
            };
            let Some(id) = header_id(&path) else {
                tracing::warn!(path = %path.display(), "session header unreadable — skipped");
                continue;
            };
            seen.insert(id.clone());
            let stamp = mtime_ms(&meta);
            let size = meta.len() as i64;
            if existing
                .get(&id)
                .is_some_and(|(m, s)| *m == stamp && *s == size)
            {
                continue;
            }
            match read_log(root, &path) {
                Ok(log) => repo.upsert(&log.session, &name, stamp, size)?,
                Err(e) => {
                    // 文件坏了不删旧行：健康检查会把它报出来，列表先保留上一次的元信息。
                    tracing::warn!(path = %path.display(), error = %e, "bad session file — index kept");
                }
            }
        }
    }

    repo.delete_missing(&seen)?;
    Ok(())
}

// ── 写 ──────────────────────────────────────────────────────────────────

fn append_line(path: &Path, line: &str) -> Result<(), AppError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut file = OpenOptions::new().create(true).append(true).open(path)?;
    file.write_all(line.as_bytes())?;
    file.write_all(b"\n")?;
    // 一轮一次，sync 的代价可以接受；换来的是"进程被杀也不丢已写好的行"。
    file.sync_data()?;
    Ok(())
}

fn object(pairs: Vec<(&str, Value)>) -> Map<String, Value> {
    let mut map = Map::new();
    for (key, value) in pairs {
        map.insert(key.to_string(), value);
    }
    map
}

/// 目标文件名已被**别的会话**占用时，换一个带序号的名字。
///
/// 数据库 / 文件都按 id 认身份，文件名只是给人看的；撞名的代价是两段对话挤进一个
/// 日志（P4 v2 第一次迁移就踩到：同标题 + 旧短 id 全是 `agent-mv`），所以这里必须挡。
fn unique_path(dir: &Path, title: &str, id: &str) -> PathBuf {
    let base = file_name(title, id);
    let candidate = dir.join(&base);
    if !candidate.exists() || header_id(&candidate).as_deref() == Some(id) {
        return candidate;
    }
    let stem = base.trim_end_matches(SESSION_EXT).to_string();
    for n in 2..1000 {
        let candidate = dir.join(format!("{stem}-{n}{SESSION_EXT}"));
        if !candidate.exists() || header_id(&candidate).as_deref() == Some(id) {
            return candidate;
        }
    }
    dir.join(base)
}

/// 新建会话文件并写入头行。
#[allow(clippy::too_many_arguments)]
fn create_file(
    root: &Path,
    project_id: Option<&str>,
    id: &str,
    title: &str,
    now: i64,
    model: Option<&str>,
    thinking_level: Option<&str>,
    goal: Option<&str>,
) -> Result<PathBuf, AppError> {
    let dir = sessions_dir(root, project_id);
    fs::create_dir_all(&dir)?;
    let path = unique_path(&dir, title, id);
    let header = object(vec![
        ("t", Value::from("hdr")),
        ("v", Value::from(LOG_VERSION)),
        ("id", Value::from(id)),
        ("title", Value::from(title)),
        (
            "project_id",
            project_id.map(Value::from).unwrap_or(Value::Null),
        ),
        ("created_at", Value::from(now)),
        ("updated_at", Value::from(now)),
        ("model", model.map(Value::from).unwrap_or(Value::Null)),
        (
            "thinking_level",
            thinking_level.map(Value::from).unwrap_or(Value::Null),
        ),
        ("goal", goal.map(Value::from).unwrap_or(Value::Null)),
    ]);
    append_line(&path, &encode_line(header))?;
    Ok(path)
}

/// 重命名文件（标题变了）；失败只记日志 —— 内容按 id 仍然找得到。
fn rename_file_for_title(root: &Path, path: &Path, title: &str, id: &str) -> PathBuf {
    let target = path
        .parent()
        .map(|dir| unique_path(dir, title, id))
        .unwrap_or_else(|| path.to_path_buf());
    if target == path || target.exists() {
        return path.to_path_buf();
    }
    match fs::rename(path, &target) {
        Ok(()) => target,
        Err(e) => {
            tracing::warn!(from = %path.display(), to = %target.display(), error = %e, "session file rename failed");
            path.to_path_buf()
        }
    }
    .tap(|_| {
        let _ = root;
    })
}

/// `Option::tap` 的小替身（只为上面那句读起来顺）。
trait Tap: Sized {
    fn tap(self, f: impl FnOnce(&Self)) -> Self {
        f(&self);
        self
    }
}
impl<T> Tap for T {}

fn next_seq(path: &Path) -> i64 {
    let Ok(raw) = fs::read_to_string(path) else {
        return 1;
    };
    let mut last = 0i64;
    for line in raw.lines() {
        if let Some(value) = decode_line(line) {
            if let Some(seq) = value.get("seq").and_then(Value::as_i64) {
                last = last.max(seq);
            }
        }
    }
    last + 1
}

fn common_prefix(old: &[Value], new: &[Value]) -> usize {
    let mut i = 0;
    while i < old.len() && i < new.len() && old[i] == new[i] {
        i += 1;
    }
    i
}

/// 新建或追加。返回落盘后的元信息。
#[allow(clippy::too_many_arguments)]
pub fn save(
    root: &Path,
    id: &str,
    title: &str,
    project_id: Option<&str>,
    messages: &[Value],
    run: Option<&AgentRunSummary>,
    model: Option<&str>,
    thinking_level: Option<&str>,
    context_composition: Option<&ContextComposition>,
    now: i64,
) -> Result<AgentSession, AppError> {
    let existing = find_file(root, id);
    let (mut session, path) = match existing {
        Some(path) => {
            let log = read_log(root, &path)?;
            (log.session, path)
        }
        None => {
            let path = create_file(
                root,
                project_id,
                id,
                title,
                now,
                model,
                thinking_level,
                None,
            )?;
            let session = AgentSession {
                id: id.to_string(),
                title: title.to_string(),
                project_id: project_id.map(str::to_string),
                created_at: now,
                updated_at: now,
                message_count: 0,
                status: "done".into(),
                last_run_at: None,
                last_duration_ms: None,
                last_tokens: None,
                model: model.map(str::to_string),
                thinking_level: thinking_level.map(str::to_string),
                context_composition: None,
                pinned: false,
                archived: false,
                goal: None,
            };
            (session, path)
        }
    };
    let mut path = path;

    // 1) 元信息补丁（只在真的变了时追加一行）
    let mut meta = Map::new();
    if session.title != title {
        session.title = title.to_string();
        meta.insert("title".into(), Value::from(title));
    }
    if let Some(model) = model {
        if session.model.as_deref() != Some(model) {
            session.model = Some(model.to_string());
            meta.insert("model".into(), Value::from(model));
        }
    }
    if let Some(level) = thinking_level {
        if session.thinking_level.as_deref() != Some(level) {
            session.thinking_level = Some(level.to_string());
            meta.insert("thinking_level".into(), Value::from(level));
        }
    }
    if let Some(composition) = context_composition {
        if session.context_composition.as_ref() != Some(composition) {
            session.context_composition = Some(composition.clone());
            meta.insert(
                "context_composition".into(),
                serde_json::to_value(composition)
                    .map_err(|e| AppError::Internal(format!("上下文分项序列化失败：{e}")))?,
            );
        }
    }

    // 2) 消息增量（从"第一条不一样"开始整段替换）
    let stored = read_log(root, &path)?.messages;
    let base = common_prefix(&stored, messages);
    let changed_messages = base < messages.len() || base < stored.len();

    let mut seq = next_seq(&path);
    if !meta.is_empty() || changed_messages {
        session.updated_at = now;
        if !meta.is_empty() {
            meta.insert("t".into(), Value::from("meta"));
            meta.insert("seq".into(), Value::from(seq));
            meta.insert("at".into(), Value::from(now));
            meta.insert("updated_at".into(), Value::from(now));
            append_line(&path, &encode_line(meta))?;
            seq += 1;
        }
        if changed_messages {
            let mut items = messages[base..].to_vec();
            for item in items.iter_mut() {
                externalize_images(root, item)?;
            }
            let line = object(vec![
                ("t", Value::from("msg")),
                ("seq", Value::from(seq)),
                ("base", Value::from(base as u64)),
                ("at", Value::from(now)),
                ("items", Value::Array(items)),
            ]);
            append_line(&path, &encode_line(line))?;
            session.message_count = messages.len() as i64;
        }
    }

    // 3) 运行账本（同一份日志里的 `run` 行）
    if let Some(run) = run {
        seq = next_seq(&path);
        let mut fields = vec![
            ("t", Value::from("run")),
            ("seq", Value::from(seq)),
            ("at", Value::from(now)),
            ("status", Value::from(run.status.as_str())),
            ("started_at", Value::from(now)),
        ];
        if let Some(ms) = run.duration_ms {
            fields.push(("duration_ms", Value::from(ms)));
        }
        if let Some(tokens) = run.tokens {
            fields.push(("tokens", Value::from(tokens)));
        }
        if let Some(model) = model {
            fields.push(("model", Value::from(model)));
        }
        append_line(&path, &encode_line(object(fields)))?;
        session.status = run.status.clone();
        session.last_run_at = Some(now);
        session.last_duration_ms = run.duration_ms;
        session.last_tokens = run.tokens;
    }

    // 4) 标题变了 → 文件名跟着走
    let renamed = rename_file_for_title(root, &path, &session.title, id);
    path = renamed;
    let _ = &path;
    Ok(session)
}

/// 只改模型设置：不碰消息、**不动 `updated_at`**。
pub fn update_settings(
    root: &Path,
    id: &str,
    model: Option<&str>,
    thinking_level: Option<&str>,
) -> Result<bool, AppError> {
    let Some(path) = find_file(root, id) else {
        return Ok(false);
    };
    let log = read_log(root, &path)?;
    let mut meta = Map::new();
    if let Some(model) = model {
        if log.session.model.as_deref() != Some(model) {
            meta.insert("model".into(), Value::from(model));
        }
    }
    if let Some(level) = thinking_level {
        if log.session.thinking_level.as_deref() != Some(level) {
            meta.insert("thinking_level".into(), Value::from(level));
        }
    }
    if meta.is_empty() {
        return Ok(true);
    }
    append_meta(&path, meta)?;
    Ok(true)
}

fn append_meta(path: &Path, mut meta: Map<String, Value>) -> Result<(), AppError> {
    let seq = next_seq(path);
    meta.insert("t".into(), Value::from("meta"));
    meta.insert("seq".into(), Value::from(seq));
    meta.insert("at".into(), Value::from(now_secs()));
    append_line(path, &encode_line(meta))
}

pub fn rename(root: &Path, id: &str, title: &str, now: i64) -> Result<bool, AppError> {
    let Some(path) = find_file(root, id) else {
        return Ok(false);
    };
    append_meta(
        &path,
        object(vec![
            ("title", Value::from(title)),
            ("updated_at", Value::from(now)),
        ]),
    )?;
    rename_file_for_title(root, &path, title, id);
    Ok(true)
}

pub fn set_goal(root: &Path, id: &str, goal: Option<&str>) -> Result<bool, AppError> {
    let Some(path) = find_file(root, id) else {
        return Ok(false);
    };
    append_meta(
        &path,
        object(vec![("goal", goal.map(Value::from).unwrap_or(Value::Null))]),
    )?;
    Ok(true)
}

pub fn set_pinned(root: &Path, id: &str, pinned: bool) -> Result<bool, AppError> {
    let Some(path) = find_file(root, id) else {
        return Ok(false);
    };
    append_meta(&path, object(vec![("pinned", Value::from(pinned))]))?;
    Ok(true)
}

pub fn set_archived(root: &Path, id: &str, archived: bool) -> Result<bool, AppError> {
    let Some(path) = find_file(root, id) else {
        return Ok(false);
    };
    append_meta(&path, object(vec![("archived", Value::from(archived))]))?;
    Ok(true)
}

pub fn title_of(root: &Path, id: &str) -> Result<Option<String>, AppError> {
    Ok(load(root, id)?.map(|log| log.session.title))
}

/// 追加一条运行记录（`recordRun` 可能在会话文件还不存在时先到：那就先建头行）。
pub fn append_run(root: &Path, run: &AgentRunInput, ended_at: i64) -> Result<i64, AppError> {
    let path = match find_file(root, &run.session_id) {
        Some(path) => path,
        None => create_file(
            root,
            None,
            &run.session_id,
            "新对话",
            ended_at,
            run.model.as_deref(),
            None,
            None,
        )?,
    };
    let seq = next_seq(&path);
    let mut fields = vec![
        ("t", Value::from("run")),
        ("seq", Value::from(seq)),
        ("at", Value::from(ended_at)),
        ("status", Value::from(run.status.as_str())),
        ("started_at", Value::from(run.started_at)),
    ];
    if let Some(ms) = run.duration_ms {
        fields.push(("duration_ms", Value::from(ms)));
    }
    if let Some(tokens) = run.tokens {
        fields.push(("tokens", Value::from(tokens)));
    }
    if let Some(model) = run.model.as_deref() {
        fields.push(("model", Value::from(model)));
    }
    if let Some(endpoint) = run.endpoint_id.as_deref() {
        fields.push(("endpoint_id", Value::from(endpoint)));
    }
    if let Some(error) = run.error.as_deref() {
        fields.push(("error", Value::from(error)));
    }
    append_line(&path, &encode_line(object(fields)))?;
    Ok(seq)
}

/// Token 活动：从**所有会话的助手消息**里折出 (落定时刻, token 数)。
///
/// 为什么不用运行账本：`run` 行是 v2 日志之后才有的，用户更早的用量只在消息的 `usage`
/// 里（设置页的 Token 活动就是被这个坑过 —— "我之前用过很多次你貌似没记录下来"）。
/// 逐文件重放 `msg`（按 `base` 截断）后只取最终消息，避免流式重写重复计数；
/// 只读 JSONL、不 hydrate 图片（统计页打开不该去读附件）。
pub fn token_activity(root: &Path) -> Result<Vec<TokenPoint>, AppError> {
    let mut out = Vec::new();
    for dir in session_dirs(root) {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.ends_with(SESSION_EXT) {
                continue;
            }
            match token_points_in_file(&entry.path()) {
                Ok(mut points) => out.append(&mut points),
                Err(error) => tracing::warn!(
                    path = %entry.path().display(),
                    error = %error,
                    "token activity: bad session file — skipped"
                ),
            }
        }
    }
    Ok(out)
}

fn token_points_in_file(path: &Path) -> Result<Vec<TokenPoint>, AppError> {
    let session_id = header_id(path);
    let raw = fs::read_to_string(path)?;
    let mut messages: Vec<Value> = Vec::new();
    let mut last_seq = 0i64;
    for (index, line) in raw.lines().enumerate() {
        if line.trim().is_empty() {
            continue;
        }
        let Some(value) = decode_line(line) else {
            tracing::warn!(path = %path.display(), line = index, "token activity: corrupt line — stopping replay");
            break;
        };
        let seq = value.get("seq").and_then(Value::as_i64).unwrap_or(0);
        if seq != 0 {
            if seq <= last_seq {
                break;
            }
            last_seq = seq;
        }
        if value.get("t").and_then(Value::as_str) != Some("msg") {
            continue;
        }
        let base = value.get("base").and_then(Value::as_u64).unwrap_or(0) as usize;
        let items = value
            .get("items")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if base <= messages.len() {
            messages.truncate(base);
        }
        messages.extend(items);
    }
    Ok(messages
        .iter()
        .filter_map(|message| token_point(message, session_id.as_deref()))
        .collect())
}

fn token_point(message: &Value, session_id: Option<&str>) -> Option<TokenPoint> {
    if message.get("role").and_then(Value::as_str) != Some("assistant") {
        return None;
    }
    let stamp = message.get("timestamp").and_then(Value::as_i64)?;
    // pi 的 timestamp 是毫秒；老数据万一给秒也认。
    let at = if stamp > 1_000_000_000_000 {
        stamp / 1000
    } else {
        stamp
    };
    if at <= 0 {
        return None;
    }

    let usage = message.get("usage").and_then(Value::as_object);
    // 统一成「未缓存输入」：Anthropic 的 input 本来就不含缓存；
    // OpenAI 的 prompt_tokens 含 cached，减掉之后两家的口径一致。
    let anthropic_input = usage
        .and_then(|u| u.get("input").or_else(|| u.get("input_tokens")))
        .and_then(Value::as_i64);
    let openai_input = usage
        .and_then(|u| u.get("prompt_tokens"))
        .and_then(Value::as_i64);
    let output = usage
        .and_then(|u| {
            u.get("output")
                .or_else(|| u.get("completion_tokens"))
                .or_else(|| u.get("output_tokens"))
        })
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let cache_read = usage
        .and_then(|u| u.get("cacheRead").or_else(|| u.get("cache_read")))
        .and_then(Value::as_i64)
        .or_else(|| {
            usage
                .and_then(|u| u.get("prompt_tokens_details"))
                .and_then(|d| d.get("cached_tokens"))
                .and_then(Value::as_i64)
        })
        .unwrap_or(0);
    let cache_write = usage
        .and_then(|u| u.get("cacheWrite").or_else(|| u.get("cache_write")))
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let input = match anthropic_input {
        Some(n) => n,
        None => openai_input.unwrap_or(0).saturating_sub(cache_read),
    };
    let total = usage
        .and_then(|u| u.get("totalTokens").or_else(|| u.get("total_tokens")))
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let tokens = if total > 0 {
        total
    } else {
        input + output + cache_read + cache_write
    };

    let model = message
        .get("model")
        .and_then(Value::as_str)
        .filter(|m| !m.is_empty())
        .map(String::from);
    let cost = usage
        .and_then(|u| u.get("cost"))
        .and_then(|c| c.get("total"))
        .and_then(Value::as_f64)
        .filter(|c| *c > 0.0);

    Some(TokenPoint {
        at,
        tokens,
        input,
        output,
        cache_read,
        cache_write,
        model,
        cost,
        session_id: session_id.map(String::from),
        missing_usage: usage.is_none() || tokens <= 0,
    })
}

/// 运行账本，最近的在前。`session_id` 为 `None` = 跨会话（"最近跑过什么"）。
pub fn list_runs(
    root: &Path,
    session_id: Option<&str>,
    limit: i64,
) -> Result<Vec<AgentRun>, AppError> {
    let mut out = Vec::new();
    match session_id {
        Some(id) => {
            if let Some(log) = load(root, id)? {
                out = log.runs;
            }
        }
        None => {
            let mut dirs = vec![sessions_dir(root, None)];
            if let Ok(entries) = fs::read_dir(root.join("projects")) {
                for entry in entries.flatten() {
                    if entry.path().is_dir() {
                        dirs.push(entry.path().join("sessions"));
                    }
                }
            }
            for dir in dirs {
                let Ok(entries) = fs::read_dir(&dir) else {
                    continue;
                };
                for entry in entries.flatten() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    if !name.ends_with(SESSION_EXT) {
                        continue;
                    }
                    match read_log(root, &entry.path()) {
                        Ok(log) => out.extend(log.runs),
                        Err(e) => {
                            tracing::warn!(path = %entry.path().display(), error = %e, "bad session file — skipped")
                        }
                    }
                }
            }
        }
    }
    out.sort_by(|a, b| b.ended_at.cmp(&a.ended_at).then(b.id.cmp(&a.id)));
    out.truncate(limit.max(0) as usize);
    Ok(out)
}

/// 从一段对话分叉出一段新的（复制前 `upto` 条消息）。
pub fn fork(
    root: &Path,
    source_id: &str,
    new_id: &str,
    new_title: &str,
    upto: Option<usize>,
    now: i64,
) -> Result<Option<AgentSession>, AppError> {
    let Some(source) = load(root, source_id)? else {
        return Ok(None);
    };
    let mut messages = source.messages;
    if let Some(n) = upto {
        messages.truncate(n);
    }
    create_file(
        root,
        source.session.project_id.as_deref(),
        new_id,
        new_title,
        now,
        source.session.model.as_deref(),
        source.session.thinking_level.as_deref(),
        source.session.goal.as_deref(),
    )?;
    save(
        root,
        new_id,
        new_title,
        source.session.project_id.as_deref(),
        &messages,
        None,
        source.session.model.as_deref(),
        source.session.thinking_level.as_deref(),
        None,
        now,
    )
    .map(Some)
}

pub fn delete(root: &Path, id: &str) -> Result<bool, AppError> {
    let Some(path) = find_file(root, id) else {
        return Ok(false);
    };
    // 读得到头行就带上标题 / 归属；文件坏了也照样搬走 —— 数据比元信息重要。
    let log = read_log(root, &path).ok();
    let title = log
        .as_ref()
        .map(|l| l.session.title.clone())
        .unwrap_or_else(|| "损坏的对话".to_string());
    let project_id = log.as_ref().and_then(|l| l.session.project_id.clone());
    crate::services::trash::put_session(
        &crate::services::trash::root(root),
        id,
        &title,
        project_id.as_deref(),
        &path,
    )?;
    tracing::info!(session_id = %id, "session deleted (moved to trash)");
    Ok(true)
}

/// 改写会话头行的身份（项目导入时用）：新 id / 新 project_id，并重算这一行的 CRC。
///
/// 只动第一行 `hdr`，其余行原样保留（消息、运行账本都不属于"身份"）。
/// 调用方负责把文件改成新的文件名（`file_name(title, new_id)`）。
pub fn rewrite_identity(
    path: &Path,
    new_id: &str,
    project_id: Option<&str>,
) -> Result<String, AppError> {
    let raw = fs::read_to_string(path)?;
    let mut lines = raw.split_inclusive('\n');
    let first = lines
        .next()
        .ok_or_else(|| AppError::InvalidInput(format!("会话文件是空的：{}", path.display())))?;
    let value = decode_line(first.trim_end_matches(['\r', '\n']))
        .ok_or_else(|| AppError::InvalidInput(format!("会话头行无法解析：{}", path.display())))?;
    let Some(obj) = value.as_object() else {
        return Err(AppError::InvalidInput("会话头行不是对象".into()));
    };
    if obj.get("t").and_then(|v| v.as_str()) != Some("hdr") {
        return Err(AppError::InvalidInput("第一行不是 hdr".into()));
    }
    let title = obj
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("新对话")
        .to_string();

    let mut header = obj.clone();
    header.insert("id".into(), Value::String(new_id.to_string()));
    match project_id {
        Some(pid) => {
            header.insert("project_id".into(), Value::String(pid.to_string()));
        }
        None => {
            header.remove("project_id");
        }
    }
    let encoded = encode_line(header);
    let mut out = String::with_capacity(raw.len());
    out.push_str(&encoded);
    out.push('\n');
    for line in lines {
        out.push_str(line);
    }

    let tmp = path.with_extension("jsonl.tmp");
    fs::write(&tmp, out)?;
    fs::rename(&tmp, path)?;
    Ok(title)
}

/// 从回收站恢复一段对话：搬回原来的 `sessions/`（项目没了就如实报错）。
pub fn restore(root: &Path, payload: &Path) -> Result<AgentSession, AppError> {
    let log = read_log(root, payload)?;
    let session = log.session;
    if find_file(root, &session.id).is_some() {
        return Err(AppError::Conflict(format!(
            "这段对话还在（{}），无法从回收站恢复",
            session.id
        )));
    }
    if let Some(project_id) = &session.project_id {
        if crate::services::project_paths::find_existing(&root.join("projects"), project_id)
            .is_none()
        {
            return Err(AppError::NotFound(
                "原来的项目已经不存在了：先恢复项目，再恢复它下面的对话".into(),
            ));
        }
    }
    let dir = sessions_dir(root, session.project_id.as_deref());
    fs::create_dir_all(&dir)?;
    let target = dir.join(file_name(&session.title, &session.id));
    if target.exists() {
        return Err(AppError::Conflict(format!(
            "目标文件已存在，拒绝覆盖：{}",
            target.display()
        )));
    }
    if fs::rename(payload, &target).is_err() {
        fs::copy(payload, &target)?;
        fs::remove_file(payload)?;
    }
    Ok(session)
}

/// 把会话文件名改成当前的命名（标题 + 短 id）。
///
/// 幂等：文件名只由标题与 id 决定，所以每次启动跑一遍没有副作用；改名失败只记日志
/// —— 内容是按 id 找的，文件名不对不影响读写，只是 Finder 里不好看。
pub fn normalize_file_names(root: &Path) -> Result<usize, AppError> {
    let mut dirs = vec![sessions_dir(root, None)];
    if let Ok(entries) = fs::read_dir(root.join("projects")) {
        for entry in entries.flatten() {
            if entry.path().is_dir() {
                dirs.push(entry.path().join("sessions"));
            }
        }
    }
    let mut renamed = 0usize;
    for dir in dirs {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = path.file_name().map(|n| n.to_string_lossy().to_string());
            let Some(name) = name else { continue };
            if !name.ends_with(SESSION_EXT) {
                continue;
            }
            let Ok(log) = read_log(root, &path) else {
                continue;
            };
            let target = dir.join(file_name(&log.session.title, &log.session.id));
            if target == path || target.exists() {
                continue;
            }
            match fs::rename(&path, &target) {
                Ok(()) => renamed += 1,
                Err(e) => {
                    tracing::warn!(from = %path.display(), error = %e, "session file rename failed")
                }
            }
        }
    }
    Ok(renamed)
}

/// 所有会话目录（全局 + 每个项目的 `sessions/`）。
fn session_dirs(root: &Path) -> Vec<PathBuf> {
    let mut dirs = vec![sessions_dir(root, None)];
    if let Ok(entries) = fs::read_dir(root.join("projects")) {
        for entry in entries.flatten() {
            if entry.path().is_dir() {
                dirs.push(entry.path().join("sessions"));
            }
        }
    }
    dirs
}

/// 按老库（`agent_sessions` + `agent_messages`）校对一遍 v2 日志，**只做一次**。
///
/// 为什么需要：v2 第一次迁移时，同标题的两段对话被写进了同一个文件（旧短 id 全是
/// `agent-mv`），后一段的头行覆盖了前一段 —— 前一段从列表里消失。老库那时还没停写，
/// 是唯一可信的副本，所以这里按它重建一份正确的日志。修复只跑一次：v2 之后老库不再更新，
/// 再拿它校对就会把用户的新消息抹掉。
pub fn repair_from_legacy(conn: &Connection, root: &Path) -> Result<usize, AppError> {
    if crate::repo::app_settings::SqliteAppSettingsRepo(conn)
        .get(V2_REPAIR_FLAG)?
        .is_some()
    {
        return Ok(0);
    }

    // 先清掉"一个文件里挤了好几段"的历史文件（按 id 已经读不全了，内容仍在老库里）。
    for dir in session_dirs(root) {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if header_count(&path) <= 1 {
                continue;
            }
            let trash = root
                .join(".eidon")
                .join("trash")
                .join("sessions-v2-collided");
            fs::create_dir_all(&trash)?;
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default();
            let _ = fs::rename(&path, trash.join(format!("{}-{name}", now_secs())));
            tracing::warn!(path = %path.display(), "collided session log moved to trash");
        }
    }

    let sessions = SqliteAgentSessionRepo(conn).list_all()?;
    let mut repaired = 0usize;
    for session in &sessions {
        let Some(detail) = SqliteAgentSessionRepo(conn).get(&session.id)? else {
            continue;
        };
        let expected = detail.messages.len();
        let current = load(root, &session.id)?;
        let matches = current
            .as_ref()
            .is_some_and(|log| log.messages == detail.messages);
        if matches {
            continue;
        }
        if let Some(log) = current {
            // 现有文件内容不对：挪走再重建（不直接删）。
            let trash = root.join(".eidon").join("trash").join("sessions-v2-broken");
            fs::create_dir_all(&trash)?;
            if let Some(path) = path_for(root, &log.session.id) {
                let name = path
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| session.id.clone());
                let _ = fs::rename(&path, trash.join(format!("{}-{name}", now_secs())));
            }
        }
        save(
            root,
            &detail.session.id,
            &detail.session.title,
            detail.session.project_id.as_deref(),
            &detail.messages,
            None,
            detail.session.model.as_deref(),
            detail.session.thinking_level.as_deref(),
            detail.session.context_composition.as_ref(),
            detail.session.updated_at,
        )?;
        let mut patch = Map::new();
        if detail.session.pinned {
            patch.insert("pinned".into(), Value::from(true));
        }
        if detail.session.archived {
            patch.insert("archived".into(), Value::from(true));
        }
        if let Some(goal) = detail.session.goal.as_deref() {
            patch.insert("goal".into(), Value::from(goal));
        }
        if !patch.is_empty() {
            if let Some(path) = path_for(root, &detail.session.id) {
                append_meta(&path, patch)?;
            }
        }
        repaired += 1;
        tracing::warn!(
            session_id = %detail.session.id,
            expected,
            "session log did not match legacy db — rebuilt"
        );
    }

    let stamp: String = conn.query_row("SELECT datetime('now')", [], |r| r.get(0))?;
    crate::repo::app_settings::SqliteAppSettingsRepo(conn)
        .set(V2_REPAIR_FLAG, &format!("\"{stamp}\""))?;
    normalize_file_names(root)?;
    tracing::info!(repaired, "session logs verified against legacy db");
    Ok(repaired)
}

// ── 迁移 ────────────────────────────────────────────────────────────────

/// 老库（`agent_sessions` + `agent_messages`）→ 文件；只做一次。
pub fn ensure_legacy_exported(conn: &Connection, root: &Path) -> Result<(), AppError> {
    if crate::repo::app_settings::SqliteAppSettingsRepo(conn)
        .get(EXPORT_FLAG_KEY)?
        .is_some()
    {
        return Ok(());
    }

    let sessions = SqliteAgentSessionRepo(conn).list_all()?;
    let mut exported = 0usize;
    for session in &sessions {
        let Some(detail) = SqliteAgentSessionRepo(conn).get(&session.id)? else {
            continue;
        };
        if find_file(root, &session.id).is_some() {
            continue;
        }
        save(
            root,
            &detail.session.id,
            &detail.session.title,
            detail.session.project_id.as_deref(),
            &detail.messages,
            None,
            detail.session.model.as_deref(),
            detail.session.thinking_level.as_deref(),
            detail.session.context_composition.as_ref(),
            detail.session.updated_at,
        )?;
        // 置顶 / 归档 / 目标这类只读标志补一条 meta
        let mut meta = Map::new();
        if detail.session.pinned {
            meta.insert("pinned".into(), Value::from(true));
        }
        if detail.session.archived {
            meta.insert("archived".into(), Value::from(true));
        }
        if let Some(goal) = detail.session.goal.as_deref() {
            meta.insert("goal".into(), Value::from(goal));
        }
        if !meta.is_empty() {
            if let Some(path) = find_file(root, &session.id) {
                append_meta(&path, meta)?;
            }
        }
        exported += 1;
    }

    let stamp: String = conn.query_row("SELECT datetime('now')", [], |r| r.get(0))?;
    crate::repo::app_settings::SqliteAppSettingsRepo(conn)
        .set(EXPORT_FLAG_KEY, &format!("\"{stamp}\""))?;
    tracing::info!(
        sessions = sessions.len(),
        exported,
        "legacy sessions exported to files"
    );
    Ok(())
}

/// v1（`*.session.json` + `*.messages.jsonl`）→ v2（单个只追加 `.session.jsonl`）。
/// 幂等：转换完把老文件挪进 `.eidon/trash/sessions-v1/`。
pub fn migrate_v1_files(conn: &Connection, root: &Path) -> Result<usize, AppError> {
    if crate::repo::app_settings::SqliteAppSettingsRepo(conn)
        .get(V2_FLAG_KEY)?
        .is_some()
    {
        return Ok(0);
    }

    let mut dirs = vec![sessions_dir(root, None)];
    if let Ok(entries) = fs::read_dir(root.join("projects")) {
        for entry in entries.flatten() {
            if entry.path().is_dir() {
                dirs.push(entry.path().join("sessions"));
            }
        }
    }

    let mut converted = 0usize;
    for dir in dirs {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        let mut metas: Vec<PathBuf> = Vec::new();
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.ends_with(V1_META_EXT) {
                metas.push(entry.path());
            }
        }
        for meta_path in metas {
            let stem = meta_path
                .file_name()
                .map(|n| {
                    n.to_string_lossy()
                        .trim_end_matches(V1_META_EXT)
                        .to_string()
                })
                .unwrap_or_default();
            let messages_path = dir.join(format!("{stem}{V1_MESSAGES_EXT}"));
            let Ok(raw) = fs::read_to_string(&meta_path) else {
                continue;
            };
            let Ok(meta) = serde_json::from_str::<Value>(&raw) else {
                tracing::warn!(path = %meta_path.display(), "v1 session meta unreadable — skipped");
                continue;
            };
            let Some(id) = meta.get("id").and_then(Value::as_str) else {
                continue;
            };
            if find_file(root, id).is_some() {
                continue;
            }
            let mut messages = Vec::new();
            if let Ok(raw) = fs::read_to_string(&messages_path) {
                for line in raw.lines().filter(|l| !l.trim().is_empty()) {
                    if let Ok(value) = serde_json::from_str::<Value>(line) {
                        messages.push(value);
                    }
                }
            }
            let title = meta
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("新对话");
            let project_id = meta.get("project_id").and_then(Value::as_str);
            let updated = meta
                .get("updated_at")
                .and_then(Value::as_i64)
                .unwrap_or_else(now_secs);
            let created = meta
                .get("created_at")
                .and_then(Value::as_i64)
                .unwrap_or(updated);
            save(
                root,
                id,
                title,
                project_id,
                &messages,
                None,
                meta.get("model").and_then(Value::as_str),
                meta.get("thinking_level").and_then(Value::as_str),
                serde_json::from_value(
                    meta.get("context_composition")
                        .cloned()
                        .unwrap_or(Value::Null),
                )
                .ok()
                .as_ref(),
                created.max(updated),
            )?;
            let mut patch = Map::new();
            if meta.get("pinned").and_then(Value::as_bool) == Some(true) {
                patch.insert("pinned".into(), Value::from(true));
            }
            if meta.get("archived").and_then(Value::as_bool) == Some(true) {
                patch.insert("archived".into(), Value::from(true));
            }
            if let Some(goal) = meta.get("goal").and_then(Value::as_str) {
                patch.insert("goal".into(), Value::from(goal));
            }
            if !patch.is_empty() {
                if let Some(path) = find_file(root, id) {
                    append_meta(&path, patch)?;
                }
            }
            converted += 1;
        }
    }

    // 老文件挪走（不直接 rm）
    let trash = root.join(".eidon").join("trash").join("sessions-v1");
    for dir in [sessions_dir(root, None)] {
        for entry in fs::read_dir(&dir).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.ends_with(V1_META_EXT) || name.ends_with(V1_MESSAGES_EXT) {
                fs::create_dir_all(&trash).ok();
                let _ = fs::rename(entry.path(), trash.join(&name));
            }
        }
    }
    if let Ok(entries) = fs::read_dir(root.join("projects")) {
        for project in entries.flatten() {
            let dir = project.path().join("sessions");
            for entry in fs::read_dir(&dir).into_iter().flatten().flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if name.ends_with(V1_META_EXT) || name.ends_with(V1_MESSAGES_EXT) {
                    fs::create_dir_all(&trash).ok();
                    let _ = fs::rename(
                        entry.path(),
                        trash.join(format!("{}-{name}", project.file_name().to_string_lossy())),
                    );
                }
            }
        }
    }

    let stamp: String = conn.query_row("SELECT datetime('now')", [], |r| r.get(0))?;
    crate::repo::app_settings::SqliteAppSettingsRepo(conn)
        .set(V2_FLAG_KEY, &format!("\"{stamp}\""))?;
    normalize_file_names(root)?;
    tracing::info!(converted, "v1 session files migrated to append-only logs");
    Ok(converted)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;
    use crate::db::migrations::tests::in_memory;
    use tempfile::TempDir;

    fn ctx() -> (Connection, TempDir) {
        let mut conn = in_memory();
        migrations::run(&mut conn).unwrap();
        (conn, TempDir::new().unwrap())
    }

    fn msg(role: &str, text: &str) -> Value {
        serde_json::json!({ "role": role, "content": text })
    }

    fn log_files(root: &Path, project_id: Option<&str>) -> Vec<String> {
        let mut out: Vec<String> = fs::read_dir(sessions_dir(root, project_id))
            .map(|it| {
                it.flatten()
                    .map(|e| e.file_name().to_string_lossy().to_string())
                    .collect()
            })
            .unwrap_or_default();
        out.sort();
        out
    }

    #[test]
    fn file_name_is_readable_and_carries_the_id() {
        let name = file_name("经营 看板/一号", "abcdef123456");
        assert_eq!(name, "经营-看板-一号--abcdef12.session.jsonl");
        assert_eq!(
            file_name("", "abcdef123456"),
            "project--abcdef12.session.jsonl"
        );
    }

    #[test]
    fn save_is_append_only_and_keeps_earlier_lines() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        save(
            root,
            "s1",
            "对话",
            None,
            &[msg("user", "一")],
            None,
            None,
            None,
            None,
            100,
        )
        .unwrap();
        let path = find_file(root, "s1").unwrap();
        let first = fs::read_to_string(&path).unwrap();

        save(
            root,
            "s1",
            "对话",
            None,
            &[msg("user", "一"), msg("assistant", "答")],
            None,
            None,
            None,
            None,
            200,
        )
        .unwrap();
        let second = fs::read_to_string(&path).unwrap();

        assert!(second.starts_with(&first), "老行必须逐字保留（只追加）");
        assert_eq!(second.lines().count(), first.lines().count() + 1);

        // 第二行是「从第 1 条起替换」，不是重写整份
        let appended = second.lines().last().unwrap();
        assert!(appended.contains("\"base\":1"), "{appended}");
        assert!(appended.contains("\"seq\":2"), "{appended}");
    }

    #[test]
    fn every_line_carries_a_checksum_and_a_tampered_line_stops_replay() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        save(
            root,
            "s1",
            "对话",
            None,
            &[msg("user", "一")],
            None,
            None,
            None,
            None,
            100,
        )
        .unwrap();
        let path = find_file(root, "s1").unwrap();
        for line in fs::read_to_string(&path).unwrap().lines() {
            assert!(line.contains("\"crc\":"), "{line}");
            assert!(decode_line(line).is_some(), "{line}");
        }

        // 改一个字节（不改 crc）→ 校验失败，重放停在那一行
        let raw = fs::read_to_string(&path).unwrap();
        let tampered = raw.replacen("\"一\"", "\"二\"", 1);
        fs::write(&path, tampered).unwrap();
        let log = read_log(root, &path).unwrap();
        assert!(log.messages.is_empty(), "坏行之后的内容不该被信任");
        assert_eq!(log.session.id, "s1", "头行仍然读得出来");
    }

    #[test]
    fn torn_tail_loses_only_the_last_batch() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        save(
            root,
            "s1",
            "对话",
            None,
            &[msg("user", "一")],
            None,
            None,
            None,
            None,
            100,
        )
        .unwrap();
        let path = find_file(root, "s1").unwrap();
        save(
            root,
            "s1",
            "对话",
            None,
            &[msg("user", "一"), msg("assistant", "答")],
            None,
            None,
            None,
            None,
            200,
        )
        .unwrap();

        // 模拟崩溃：最后一行只写了一半（整份 raw 以换行结尾，所以从倒数第二个换行处截）
        let raw = fs::read_to_string(&path).unwrap();
        let cut = raw[..raw.len() - 1].rfind('\n').unwrap();
        let truncated = format!("{}{{\"t\":\"msg\",\"seq\":3", &raw[..cut + 1]);
        fs::write(&path, truncated).unwrap();

        let log = read_log(root, &path).unwrap();
        assert_eq!(log.messages.len(), 1, "只丢掉写到一半的那一批");
    }

    /// 重新生成会截断 transcript：`base` 显式记下"从哪一条开始不一样"。
    #[test]
    fn rewritten_transcript_is_recorded_from_its_common_prefix() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        let two = vec![msg("user", "一"), msg("assistant", "答一")];
        save(root, "s1", "对话", None, &two, None, None, None, None, 100).unwrap();

        // 截掉最后一条，换一个新答案
        let rewritten = vec![msg("user", "一"), msg("assistant", "换个答法")];
        save(
            root, "s1", "对话", None, &rewritten, None, None, None, None, 200,
        )
        .unwrap();

        let path = find_file(root, "s1").unwrap();
        let log = read_log(root, &path).unwrap();
        assert_eq!(log.messages.len(), 2);
        assert_eq!(log.messages[1]["content"], "换个答法");
        let last = fs::read_to_string(&path).unwrap();
        assert!(last.lines().last().unwrap().contains("\"base\":1"));
    }

    #[test]
    fn unchanged_transcript_appends_nothing() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        let messages = vec![msg("user", "一")];
        save(
            root, "s1", "对话", None, &messages, None, None, None, None, 100,
        )
        .unwrap();
        let path = find_file(root, "s1").unwrap();
        let before = fs::read_to_string(&path).unwrap();

        save(
            root, "s1", "对话", None, &messages, None, None, None, None, 200,
        )
        .unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), before, "没变就不该写");

        // 但给同样的消息 + 新的运行摘要 → 追加一条 run
        let run = AgentRunSummary {
            status: "done".into(),
            duration_ms: Some(1200),
            tokens: Some(340),
        };
        save(
            root,
            "s1",
            "对话",
            None,
            &messages,
            Some(&run),
            None,
            None,
            None,
            200,
        )
        .unwrap();
        let log = read_log(root, &path).unwrap();
        assert_eq!(log.runs.len(), 1);
        assert_eq!(log.session.status, "done");
        assert_eq!(log.session.last_tokens, Some(340));
    }

    #[test]
    fn token_activity_reads_assistant_usage_not_only_run_ledger() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        let with_usage = serde_json::json!({
            "role": "assistant",
            "content": "答",
            "timestamp": 1_790_000_004_000i64,
            "model": "m1",
            "usage": {
                "input": 1200,
                "output": 300,
                "cacheRead": 13_800,
                "cacheWrite": 0,
                "totalTokens": 15_300,
                "cost": { "total": 0.0123 }
            }
        });
        save(
            root,
            "s1",
            "对话",
            None,
            &[msg("user", "问"), with_usage],
            None,
            None,
            None,
            None,
            100,
        )
        .unwrap();

        assert_eq!(
            token_activity(root).unwrap(),
            vec![TokenPoint {
                at: 1_790_000_004,
                tokens: 15_300,
                input: 1_200,
                output: 300,
                cache_read: 13_800,
                cache_write: 0,
                model: Some("m1".into()),
                cost: Some(0.0123),
                session_id: Some("s1".into()),
                missing_usage: false,
            }]
        );
    }

    #[test]
    fn token_activity_counts_missing_usage_and_normalizes_openai_cache() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        let missing = serde_json::json!({
            "role": "assistant",
            "content": "答",
            "timestamp": 1_790_000_010_000i64
        });
        let openai = serde_json::json!({
            "role": "assistant",
            "content": "答",
            "timestamp": 1_790_000_011_000i64,
            "model": "gpt",
            "usage": {
                "prompt_tokens": 100,
                "completion_tokens": 20,
                "prompt_tokens_details": { "cached_tokens": 40 }
            }
        });
        save(
            root,
            "s1",
            "对话",
            None,
            &[msg("user", "问"), missing, openai],
            None,
            None,
            None,
            None,
            100,
        )
        .unwrap();

        let points = token_activity(root).unwrap();
        assert_eq!(points.len(), 2);
        assert!(points[0].missing_usage);
        assert_eq!(points[0].tokens, 0);
        assert_eq!(points[0].session_id.as_deref(), Some("s1"));
        let p = &points[1];
        assert!(!p.missing_usage);
        // prompt_tokens 含 cached：input 归一成未缓存的 60，总量仍是 120。
        assert_eq!(
            (p.input, p.output, p.cache_read, p.cache_write),
            (60, 20, 40, 0)
        );
        assert_eq!(p.tokens, 120);
    }

    #[test]
    fn token_activity_replays_base_and_does_not_double_count_rewrites() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        let assistant = |tokens: i64| {
            serde_json::json!({
                "role": "assistant",
                "content": "答",
                "timestamp": 1_790_000_004_000i64,
                "usage": { "input": tokens, "output": 0, "cacheRead": 0, "cacheWrite": 0 }
            })
        };
        save(
            root,
            "s1",
            "对话",
            None,
            &[msg("user", "问"), assistant(1000)],
            None,
            None,
            None,
            None,
            100,
        )
        .unwrap();
        // 重新生成：base=1 把助手那条整段替换掉
        save(
            root,
            "s1",
            "对话",
            None,
            &[msg("user", "问"), assistant(2000)],
            None,
            None,
            None,
            None,
            200,
        )
        .unwrap();

        assert_eq!(
            token_activity(root).unwrap(),
            vec![TokenPoint {
                at: 1_790_000_004,
                tokens: 2000,
                input: 2000,
                output: 0,
                cache_read: 0,
                cache_write: 0,
                model: None,
                cost: None,
                session_id: Some("s1".into()),
                missing_usage: false,
            }],
            "只算最终那条，不要把被替换掉的流式中间态再加一遍"
        );
    }

    #[test]
    fn run_ledger_lives_in_the_session_log() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        let run = AgentRunInput {
            session_id: "s1".into(),
            status: "failed".into(),
            started_at: 100,
            duration_ms: Some(50),
            tokens: Some(3),
            model: Some("m1".into()),
            endpoint_id: Some("ep-1".into()),
            error: Some("boom".into()),
        };
        append_run(root, &run, 200).unwrap();
        append_run(
            root,
            &AgentRunInput {
                status: "done".into(),
                started_at: 300,
                ..run.clone()
            },
            400,
        )
        .unwrap();

        let runs = list_runs(root, Some("s1"), 50).unwrap();
        assert_eq!(runs.len(), 2);
        assert_eq!(runs[0].ended_at, 400, "最近的在前");
        assert_eq!(runs[0].endpoint_id.as_deref(), Some("ep-1"));
        assert_eq!(runs[1].error.as_deref(), Some("boom"));

        // 全局视角（跨会话）也读得到
        assert_eq!(list_runs(root, None, 50).unwrap().len(), 2);

        // 会话文件里就是 run 行，不是另开一个文件
        let path = find_file(root, "s1").unwrap();
        assert!(fs::read_to_string(&path).unwrap().contains("\"t\":\"run\""));
    }

    #[test]
    fn images_are_stored_outside_the_transcript_and_hydrated_on_read() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        // 1×1 PNG
        let png: [u8; 67] = [
            0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, b'I', b'H',
            b'D', b'R', 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00,
            0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, b'I', b'D', b'A', b'T', 0x78,
            0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
            0x00, 0x00, 0x00, b'I', b'E', b'N', b'D', 0xae, 0x42, 0x60, 0x82,
        ];
        let b64 = base64_encode(&png);
        let messages = vec![serde_json::json!({
            "role": "user",
            "content": [{ "type": "image", "mimeType": "image/png", "data": b64 }]
        })];
        save(
            root, "s1", "带图", None, &messages, None, None, None, None, 100,
        )
        .unwrap();

        let path = find_file(root, "s1").unwrap();
        let raw = fs::read_to_string(&path).unwrap();
        assert!(!raw.contains(&b64), "transcript 里不该再有 base64");
        assert!(raw.contains("\"ref\":"), "{raw}");

        let attachments: Vec<_> = fs::read_dir(attachments_dir(root))
            .unwrap()
            .flatten()
            .collect();
        assert_eq!(attachments.len(), 1, "图片进 attachments/");
        let name = attachments[0].file_name().to_string_lossy().to_string();
        assert!(name.ends_with(".png"), "{name}");

        // 读回来还原成 base64（前端 / pi 无感）
        let log = read_log(root, &path).unwrap();
        let content = log.messages[0]["content"].as_array().unwrap();
        assert_eq!(content[0]["data"].as_str().unwrap(), b64);
        assert_eq!(content[0]["mimeType"], "image/png");
    }

    #[test]
    fn same_image_twice_is_stored_once() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        let b64 = base64_encode(b"same-bytes");
        let message = serde_json::json!({
            "role": "user",
            "content": [{ "type": "image", "mimeType": "image/png", "data": b64 }]
        });
        save(
            root,
            "a",
            "甲",
            None,
            std::slice::from_ref(&message),
            None,
            None,
            None,
            None,
            100,
        )
        .unwrap();
        save(
            root,
            "b",
            "乙",
            None,
            &[message],
            None,
            None,
            None,
            None,
            200,
        )
        .unwrap();
        assert_eq!(fs::read_dir(attachments_dir(root)).unwrap().count(), 1);
    }

    #[test]
    fn rename_moves_the_file_and_keeps_the_id() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        save(root, "s1", "旧名字", None, &[], None, None, None, None, 100).unwrap();
        assert!(log_files(root, None)
            .iter()
            .any(|f| f.starts_with("旧名字--")));

        rename(root, "s1", "新名字", 200).unwrap();
        let files = log_files(root, None);
        assert_eq!(files.len(), 1);
        assert!(files[0].starts_with("新名字--"), "{files:?}");
        assert!(load(root, "s1").unwrap().is_some(), "按 id 仍然找得到");
    }

    #[test]
    fn project_sessions_live_under_the_project_and_globals_under_the_workspace() {
        let (conn, dir) = ctx();
        let root = dir.path();
        save(
            root,
            "s-p",
            "项目里的",
            Some("p1"),
            &[],
            None,
            None,
            None,
            None,
            100,
        )
        .unwrap();
        save(
            root,
            "s-g",
            "全局的",
            None,
            &[],
            None,
            None,
            None,
            None,
            200,
        )
        .unwrap();

        assert_eq!(list(&conn, root, 10, Some("p1")).unwrap().len(), 1);
        assert_eq!(list(&conn, root, 10, None).unwrap().len(), 2);
        assert!(sessions_dir(root, Some("p1")).ends_with("sessions"));
    }

    #[test]
    fn session_index_rebuilds_and_drops_files_deleted_outside_the_app() {
        let (conn, dir) = ctx();
        let root = dir.path();
        save(root, "s1", "一", None, &[], None, None, None, None, 100).unwrap();
        save(root, "s2", "二", None, &[], None, None, None, None, 200).unwrap();
        assert_eq!(list(&conn, root, 10, None).unwrap().len(), 2);

        // 索引整个丢了（换库 / 手工清表）：列表仍按文件重建。
        conn.execute("DELETE FROM session_index;", []).unwrap();
        assert_eq!(list(&conn, root, 10, None).unwrap().len(), 2);

        // 文件被外部删掉：对账时把索引行也清掉。
        let path = find_file(root, "s2").unwrap();
        std::fs::remove_file(path).unwrap();
        let rows = list(&conn, root, 10, None).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, "s1");
    }

    #[test]
    fn rebuild_index_recreates_every_row_at_once() {
        let (conn, dir) = ctx();
        let root = dir.path();
        save(root, "s1", "一", None, &[], None, None, None, None, 100).unwrap();
        save(root, "s2", "二", None, &[], None, None, None, None, 200).unwrap();
        assert_eq!(list(&conn, root, 10, None).unwrap().len(), 2);
        conn.execute("DELETE FROM session_index;", []).unwrap();
        assert_eq!(rebuild_index(&conn, root).unwrap(), 2);
        assert_eq!(list(&conn, root, 10, None).unwrap().len(), 2);
    }

    #[test]
    fn deleting_moves_the_log_into_trash() {
        let (_conn, dir) = ctx();
        let root = dir.path();
        save(root, "s1", "要删的", None, &[], None, None, None, None, 100).unwrap();
        assert!(delete(root, "s1").unwrap());
        assert!(load(root, "s1").unwrap().is_none());
        assert_eq!(
            fs::read_dir(root.join(".eidon/trash/sessions"))
                .unwrap()
                .count(),
            1
        );
    }

    /// v1（`*.session.json` + `.messages.jsonl`）→ v2 单文件；老文件进回收站。
    #[test]
    fn v1_files_are_converted_once() {
        let (conn, dir) = ctx();
        let root = dir.path();
        let dir_path = sessions_dir(root, None);
        fs::create_dir_all(&dir_path).unwrap();
        fs::write(
            dir_path.join("agent-old-1.session.json"),
            serde_json::to_string_pretty(&serde_json::json!({
                "schema_version": 1,
                "id": "agent-old-1",
                "title": "旧的",
                "project_id": null,
                "created_at": 10,
                "updated_at": 20,
                "message_count": 2,
                "status": "done",
                "last_run_at": null,
                "last_duration_ms": null,
                "last_tokens": null,
                "model": "m1",
                "thinking_level": "off",
                "context_composition": null,
                "pinned": true,
                "archived": false,
                "goal": "把事做完"
            }))
            .unwrap(),
        )
        .unwrap();
        fs::write(
            dir_path.join("agent-old-1.messages.jsonl"),
            format!("{}\n{}\n", msg("user", "问"), msg("assistant", "答")),
        )
        .unwrap();

        let converted = migrate_v1_files(&conn, root).unwrap();
        assert_eq!(converted, 1);
        let log = load(root, "agent-old-1").unwrap().unwrap();
        assert_eq!(log.session.title, "旧的");
        assert_eq!(log.messages.len(), 2);
        assert!(log.session.pinned);
        assert_eq!(log.session.goal.as_deref(), Some("把事做完"));
        assert_eq!(log.session.message_count, 2);
        assert!(log_files(root, None)
            .iter()
            .all(|f| f.ends_with(SESSION_EXT)));
        // 再跑一次什么都不做
        assert_eq!(migrate_v1_files(&conn, root).unwrap(), 0);
    }

    /// v2 第一次迁移的事故复现：同标题的两段对话挤进一个日志（后一段的头行覆盖前一段）。
    /// `repair_from_legacy` 要按老库把它们分回两个文件。
    #[test]
    fn repair_splits_a_collided_log_using_the_legacy_db() {
        let (conn, dir) = ctx();
        let root = dir.path();
        for (id, title, msgs) in [
            ("agent-aaaa1111-x", "你是谁", 3usize),
            ("agent-bbbb2222-y", "你是谁", 2usize),
        ] {
            let messages: Vec<Value> = (0..msgs)
                .map(|i| msg("user", &format!("{id}-{i}")))
                .collect();
            SqliteAgentSessionRepo(&conn)
                .save(id, title, None, &messages, None, None, None, None, 100)
                .unwrap();
        }

        // 再造一个"挤在一起"的文件：A 的头 + A 的消息 + B 的头 + B 消息（文件名用 B）
        let dir_path = sessions_dir(root, None);
        fs::create_dir_all(&dir_path).unwrap();
        let collided = dir_path.join("你是谁--bbbb2222.session.jsonl");
        let a = object(vec![
            ("t", Value::from("hdr")),
            ("v", Value::from(LOG_VERSION)),
            ("id", Value::from("agent-aaaa1111-x")),
            ("title", Value::from("你是谁")),
            ("created_at", Value::from(1)),
            ("updated_at", Value::from(1)),
        ]);
        let b = object(vec![
            ("t", Value::from("hdr")),
            ("v", Value::from(LOG_VERSION)),
            ("id", Value::from("agent-bbbb2222-y")),
            ("title", Value::from("你是谁")),
            ("created_at", Value::from(1)),
            ("updated_at", Value::from(1)),
        ]);
        let msg_a = object(vec![
            ("t", Value::from("msg")),
            ("seq", Value::from(1)),
            ("base", Value::from(0)),
            ("items", serde_json::json!([msg("user", "a0")])),
        ]);
        let raw = format!(
            "{}\n{}\n{}\n{}\n",
            encode_line(a),
            encode_line(msg_a.clone()),
            encode_line(b),
            encode_line(msg_a)
        );
        fs::write(&collided, raw).unwrap();
        // 挤在一起时 A 读出来是残缺的（头行是 A，但后面的行是 B 的）
        let broken = load(root, "agent-aaaa1111-x").unwrap().unwrap();
        assert_eq!(broken.messages.len(), 1, "A 只剩 1 条，真实是 3 条");

        let repaired = repair_from_legacy(&conn, root).unwrap();
        assert_eq!(repaired, 2, "两段都要按老库重建");

        let a = load(root, "agent-aaaa1111-x").unwrap().unwrap();
        let b = load(root, "agent-bbbb2222-y").unwrap().unwrap();
        assert_eq!(a.messages.len(), 3);
        assert_eq!(b.messages.len(), 2);
        assert_eq!(a.messages[0]["content"], "agent-aaaa1111-x-0");
        assert_eq!(b.messages[1]["content"], "agent-bbbb2222-y-1");

        // 再跑一次不动（标记已写）
        assert_eq!(repair_from_legacy(&conn, root).unwrap(), 0);
    }

    #[test]
    fn legacy_db_rows_are_exported_once() {
        let (conn, dir) = ctx();
        let root = dir.path();
        let run = AgentRunSummary {
            status: "done".into(),
            duration_ms: Some(10),
            tokens: Some(2),
        };
        SqliteAgentSessionRepo(&conn)
            .save(
                "old-1",
                "旧对话",
                Some("p1"),
                &[msg("user", "问"), msg("assistant", "答")],
                Some(&run),
                Some("m1"),
                Some("off"),
                None,
                100,
            )
            .unwrap();

        ensure_legacy_exported(&conn, root).unwrap();
        let log = load(root, "old-1").unwrap().unwrap();
        assert_eq!(log.session.title, "旧对话");
        assert_eq!(log.messages.len(), 2);

        fs::remove_file(find_file(root, "old-1").unwrap()).unwrap();
        ensure_legacy_exported(&conn, root).unwrap();
        assert!(load(root, "old-1").unwrap().is_none(), "标记已写，不该复活");
    }
}
