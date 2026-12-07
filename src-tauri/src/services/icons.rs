//! 连接与端点的图标（S3）。
//!
//! `data_connections.icon` / `ai_endpoints.icon`（迁移 060）存用户的选择，三种：内置图标的 key、
//! 首字母 + 颜色档、用户选的图片。空 = 自动（前端按连接类型 / 端点地址认出内置图标，认不出用首字母）。
//!
//! 图片：只收 PNG / JPEG / WebP（按文件头认，**不收 SVG**：它能带脚本），≤256 KB。由 Rust 弹原生
//! 对话框选（webview 不能指定路径），先暂存到 `<app_data>/icons/staged/`，保存时挪成
//! `<app_data>/icons/<target>-<id>.<ext>`；前端只拿到 data URL。删连接 / 端点时文件一起删。

use std::path::{Path, PathBuf};

use base64::Engine;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::AppError;

pub const MAX_IMAGE_BYTES: usize = 256 * 1024;
/// 首字母的颜色档（前端 `id-mark--tone-N`）。
pub const TONES: u8 = 6;
/// 内置图标（与前端 `brandIcons` 的 key 一一对应）。
pub const BUILTIN_KEYS: &[&str] = &[
    "postgresql",
    "mysql",
    "sqlite",
    "mcp",
    "http",
    "openai",
    "anthropic",
    "deepseek",
    "openrouter",
    "ollama",
];

/// 图标挂在谁身上。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum IconTarget {
    Connection,
    Endpoint,
}

impl IconTarget {
    fn table(self) -> &'static str {
        match self {
            Self::Connection => "data_connections",
            Self::Endpoint => "ai_endpoints",
        }
    }

    fn prefix(self) -> &'static str {
        match self {
            Self::Connection => "connection",
            Self::Endpoint => "endpoint",
        }
    }
}

/// 落进 `icon` 列的那份 JSON。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum Stored {
    Builtin { key: String },
    Initial { tone: u8 },
    Image { file: String },
}

/// 给前端的图标。没有 = 自动。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum IconView {
    Builtin { key: String },
    Initial { tone: u8 },
    Image { data_url: String },
}

/// 前端要设的图标。`Image.staged` 是 [`stage_image`] 给的那个暂存名。
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum IconChoice {
    Auto,
    Builtin { key: String },
    Initial { tone: u8 },
    Image { staged: String },
}

/// 暂存后的图片：暂存名 + 预览用的 data URL。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct StagedImage {
    pub staged: String,
    pub data_url: String,
}

/// 按文件头认图片格式；认不出（含 SVG、GIF）就不收。
fn image_kind(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some(("png", "image/png"))
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some(("jpg", "image/jpeg"))
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some(("webp", "image/webp"))
    } else {
        None
    }
}

fn mime_of(ext: &str) -> Option<&'static str> {
    match ext {
        "png" => Some("image/png"),
        "jpg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

fn data_url(mime: &str, bytes: &[u8]) -> String {
    format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    )
}

fn io(what: &str) -> impl Fn(std::io::Error) -> AppError + '_ {
    move |e| AppError::Internal(format!("{what}：{e}"))
}

/// 读一张用户选的图片、校验、暂存。返回暂存名与 data URL。
pub fn stage_image(dir: &Path, source: &Path) -> Result<StagedImage, AppError> {
    let meta = std::fs::metadata(source).map_err(io("读不到这张图片"))?;
    if !meta.is_file() {
        return Err(AppError::InvalidInput("选的不是文件".into()));
    }
    if meta.len() as usize > MAX_IMAGE_BYTES {
        return Err(AppError::InvalidInput(format!(
            "图片不能超过 {} KB",
            MAX_IMAGE_BYTES / 1024
        )));
    }
    let bytes = std::fs::read(source).map_err(io("读不到这张图片"))?;
    let Some((ext, mime)) = image_kind(&bytes) else {
        return Err(AppError::InvalidInput(
            "只支持 PNG、JPEG 或 WebP 图片".into(),
        ));
    };
    let staged_dir = dir.join("staged");
    std::fs::create_dir_all(&staged_dir).map_err(io("建图标目录失败"))?;
    let name = format!("{}.{ext}", uuid::Uuid::new_v4());
    std::fs::write(staged_dir.join(&name), &bytes).map_err(io("存图标失败"))?;
    Ok(StagedImage {
        staged: name,
        data_url: data_url(mime, &bytes),
    })
}

/// 暂存名只许 `<uuid>.<png|jpg|webp>`：它会拼进路径。
fn staged_name(name: &str) -> Result<(&str, &'static str), AppError> {
    let bad = || AppError::InvalidInput("暂存的图标名不合法".into());
    let (stem, ext) = name.rsplit_once('.').ok_or_else(bad)?;
    uuid::Uuid::parse_str(stem).map_err(|_| bad())?;
    let mime = mime_of(ext).ok_or_else(bad)?;
    Ok((ext, mime))
}

fn image_files(dir: &Path, target: IconTarget, id: &str) -> Vec<PathBuf> {
    ["png", "jpg", "webp"]
        .iter()
        .map(|ext| dir.join(format!("{}-{id}.{ext}", target.prefix())))
        .collect()
}

/// 删掉这一项的图片文件（换了图标 / 删了连接或端点）。
pub fn remove_files(dir: &Path, target: IconTarget, id: &str) {
    for f in image_files(dir, target, id) {
        let _ = std::fs::remove_file(f);
    }
}

/// id 只许字母、数字、- 与 _：它会进文件名（与连接 / 端点自己的 id 规则一致）。
fn check_id(id: &str) -> Result<(), AppError> {
    let ok = !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if ok {
        Ok(())
    } else {
        Err(AppError::InvalidInput("id 不合法".into()))
    }
}

/// 设一项的图标，返回给前端的样子。
pub fn set(
    conn: &Connection,
    dir: &Path,
    target: IconTarget,
    id: &str,
    choice: &IconChoice,
) -> Result<Option<IconView>, AppError> {
    check_id(id)?;
    let exists: bool = conn
        .query_row(
            &format!("SELECT 1 FROM {} WHERE id = ?1", target.table()),
            params![id],
            |_| Ok(true),
        )
        .optional()?
        .unwrap_or(false);
    if !exists {
        return Err(AppError::NotFound(format!("{} {id}", target.prefix())));
    }
    let stored = match choice {
        IconChoice::Auto => None,
        IconChoice::Builtin { key } => {
            if !BUILTIN_KEYS.contains(&key.as_str()) {
                return Err(AppError::InvalidInput(format!("没有这个内置图标：{key}")));
            }
            Some(Stored::Builtin { key: key.clone() })
        }
        IconChoice::Initial { tone } => {
            if *tone == 0 || *tone > TONES {
                return Err(AppError::InvalidInput(format!("颜色档要在 1–{TONES} 之间")));
            }
            Some(Stored::Initial { tone: *tone })
        }
        IconChoice::Image { staged } => {
            let (ext, _) = staged_name(staged)?;
            let from = dir.join("staged").join(staged);
            if !from.is_file() {
                return Err(AppError::InvalidInput(
                    "暂存的图标不见了，请重新选一次".into(),
                ));
            }
            remove_files(dir, target, id);
            let file = format!("{}-{id}.{ext}", target.prefix());
            std::fs::rename(&from, dir.join(&file)).map_err(io("存图标失败"))?;
            Some(Stored::Image { file })
        }
    };
    if !matches!(stored, Some(Stored::Image { .. })) {
        remove_files(dir, target, id);
    }
    let json = stored
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .map_err(|e| AppError::Internal(format!("serialize icon: {e}")))?;
    conn.execute(
        &format!("UPDATE {} SET icon = ?2 WHERE id = ?1", target.table()),
        params![id, json],
    )?;
    Ok(stored.and_then(|s| view(dir, s)))
}

fn view(dir: &Path, stored: Stored) -> Option<IconView> {
    match stored {
        Stored::Builtin { key } => Some(IconView::Builtin { key }),
        Stored::Initial { tone } => Some(IconView::Initial { tone }),
        Stored::Image { file } => {
            let ext = file.rsplit_once('.')?.1;
            let mime = mime_of(ext)?;
            let bytes = std::fs::read(dir.join(&file)).ok()?;
            // 文件被换掉了（不再是图片、或变大了）：当作没有
            if bytes.len() > MAX_IMAGE_BYTES || image_kind(&bytes).is_none() {
                return None;
            }
            Some(data_url(mime, &bytes)).map(|data_url| IconView::Image { data_url })
        }
    }
}

/// 读一项的图标（列表与详情都调它）。列里的 JSON 读不出来 = 自动。
pub fn load(
    conn: &Connection,
    dir: &Path,
    target: IconTarget,
    id: &str,
) -> Result<Option<IconView>, AppError> {
    let raw: Option<String> = conn
        .query_row(
            &format!("SELECT icon FROM {} WHERE id = ?1", target.table()),
            params![id],
            |r| r.get(0),
        )
        .optional()?
        .flatten();
    Ok(raw
        .and_then(|s| serde_json::from_str::<Stored>(&s).ok())
        .and_then(|s| view(dir, s)))
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0];

    fn db() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::migrations::run_global(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO data_connections (id, label, kind, config, secret_account, created_at)
             VALUES ('conn-1', 'x', 'sqlite', '{}', 'connection:conn-1', 0)",
            [],
        )
        .unwrap();
        conn
    }

    #[test]
    fn only_png_jpeg_webp_under_the_size_cap_are_staged() {
        let dir = tempfile::TempDir::new().unwrap();
        let src = dir.path().join("a.png");
        std::fs::write(&src, PNG).unwrap();
        let staged = stage_image(dir.path(), &src).unwrap();
        assert!(staged.data_url.starts_with("data:image/png;base64,"));
        assert!(staged.staged.ends_with(".png"));

        // 文件名是 .png，内容是 SVG：按文件头认，不收
        let svg = dir.path().join("evil.png");
        std::fs::write(
            &svg,
            b"<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>",
        )
        .unwrap();
        assert!(stage_image(dir.path(), &svg).is_err());

        let big = dir.path().join("big.png");
        let mut bytes = PNG.to_vec();
        bytes.resize(MAX_IMAGE_BYTES + 1, 0);
        std::fs::write(&big, bytes).unwrap();
        assert!(stage_image(dir.path(), &big).is_err());

        let mut webp = b"RIFF\0\0\0\0WEBPVP8 ".to_vec();
        webp.extend_from_slice(&[0; 8]);
        let w = dir.path().join("w.bin");
        std::fs::write(&w, webp).unwrap();
        assert!(stage_image(dir.path(), &w)
            .unwrap()
            .staged
            .ends_with(".webp"));
    }

    #[test]
    fn set_load_and_replace_icons() {
        let conn = db();
        let dir = tempfile::TempDir::new().unwrap();
        let t = IconTarget::Connection;
        assert_eq!(
            load(&conn, dir.path(), t, "conn-1").unwrap(),
            None,
            "auto by default"
        );

        let v = set(
            &conn,
            dir.path(),
            t,
            "conn-1",
            &IconChoice::Builtin {
                key: "mysql".into(),
            },
        )
        .unwrap();
        assert_eq!(
            v,
            Some(IconView::Builtin {
                key: "mysql".into()
            })
        );
        assert!(set(
            &conn,
            dir.path(),
            t,
            "conn-1",
            &IconChoice::Builtin { key: "x".into() }
        )
        .is_err());
        assert!(set(
            &conn,
            dir.path(),
            t,
            "conn-1",
            &IconChoice::Initial { tone: 9 }
        )
        .is_err());

        let src = dir.path().join("a.png");
        std::fs::write(&src, PNG).unwrap();
        let staged = stage_image(dir.path(), &src).unwrap();
        let v = set(
            &conn,
            dir.path(),
            t,
            "conn-1",
            &IconChoice::Image {
                staged: staged.staged.clone(),
            },
        )
        .unwrap();
        assert!(matches!(v, Some(IconView::Image { .. })));
        let file = dir.path().join("connection-conn-1.png");
        assert!(file.is_file());
        assert!(!dir.path().join("staged").join(&staged.staged).exists());
        assert_eq!(load(&conn, dir.path(), t, "conn-1").unwrap(), v);

        // 换成首字母：图片文件一起删
        set(
            &conn,
            dir.path(),
            t,
            "conn-1",
            &IconChoice::Initial { tone: 2 },
        )
        .unwrap();
        assert!(!file.exists());
        set(&conn, dir.path(), t, "conn-1", &IconChoice::Auto).unwrap();
        assert_eq!(load(&conn, dir.path(), t, "conn-1").unwrap(), None);
    }

    #[test]
    fn staged_names_and_ids_cannot_reach_other_paths() {
        let conn = db();
        let dir = tempfile::TempDir::new().unwrap();
        for bad in [
            "../../etc/passwd",
            "x.png",
            "00000000-0000-0000-0000-000000000000.svg",
        ] {
            assert!(set(
                &conn,
                dir.path(),
                IconTarget::Connection,
                "conn-1",
                &IconChoice::Image { staged: bad.into() }
            )
            .is_err());
        }
        assert!(set(
            &conn,
            dir.path(),
            IconTarget::Connection,
            "../x",
            &IconChoice::Auto
        )
        .is_err());
        assert!(set(
            &conn,
            dir.path(),
            IconTarget::Connection,
            "missing",
            &IconChoice::Auto
        )
        .is_err());
    }
}
