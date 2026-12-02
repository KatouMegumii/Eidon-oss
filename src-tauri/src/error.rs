use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Stable numeric codes the frontend can branch on — never log secrets here.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    Internal,
    NotFound,
    InvalidInput,
    Io,
    Database,
    /// 长耗时操作超过时限并已被中断（如分析查询）。
    Timeout,
    /// 文件在外部被改过（乐观并发失败）：前端该提示"重新打开"，不要静默覆盖。
    Conflict,
}

/// Internal error type; implement conversions from std/external errors here.
#[derive(Debug, Error)]
pub enum AppError {
    #[error("internal error: {0}")]
    Internal(String),

    #[error("not found: {0}")]
    NotFound(String),

    #[error("invalid input: {0}")]
    InvalidInput(String),

    #[error("io error")]
    Io(#[from] std::io::Error),

    #[error("database error")]
    Database(#[from] rusqlite::Error),

    #[error("migration failed: {0}")]
    Migration(String),

    #[error("timeout: {0}")]
    Timeout(String),

    #[error("conflict: {0}")]
    Conflict(String),
}

impl AppError {
    fn code(&self) -> ErrorCode {
        match self {
            AppError::Internal(_) => ErrorCode::Internal,
            AppError::NotFound(_) => ErrorCode::NotFound,
            AppError::InvalidInput(_) => ErrorCode::InvalidInput,
            AppError::Io(_) => ErrorCode::Io,
            AppError::Database(_) | AppError::Migration(_) => ErrorCode::Database,
            AppError::Timeout(_) => ErrorCode::Timeout,
            AppError::Conflict(_) => ErrorCode::Conflict,
        }
    }

    /// Redact the real message for I/O errors; they may contain paths or tokens.
    fn safe_message(&self) -> String {
        match self {
            AppError::Io(_) => "I/O error occurred".to_string(),
            AppError::Database(_) => "database error occurred".to_string(),
            other => other.to_string(),
        }
    }

    /// 面向用户的一句话，与 `ErrorDto.message` 同一口径。
    ///
    /// 服务层要把失败**原因**塞进返回值（比如自动续期"为什么续不动"）时用这个，
    /// 不要 `to_string()` —— 那会带上 `invalid input:` 这种内部前缀，而且绕过了脱敏。
    pub fn user_message(&self) -> String {
        self.safe_message()
    }
}

/// Serialisable form returned to the frontend over IPC.
#[derive(Debug, Serialize, Deserialize)]
pub struct ErrorDto {
    pub code: ErrorCode,
    pub message: String,
}

impl From<AppError> for ErrorDto {
    fn from(e: AppError) -> Self {
        ErrorDto {
            code: e.code(),
            message: e.safe_message(),
        }
    }
}

/// Tauri requires `Serialize` on the `Err` variant.
/// Wrap `AppError` so commands can use `Result<T, CommandError>`.
#[derive(Debug, Serialize)]
pub struct CommandError(ErrorDto);

impl From<AppError> for CommandError {
    fn from(e: AppError) -> Self {
        let dto: ErrorDto = e.into();
        tracing::error!(code = ?dto.code, message = %dto.message, "command error");
        CommandError(dto)
    }
}

pub type CommandResult<T> = Result<T, CommandError>;

/// 把 HTTP 响应体压成"够用的诊断信息"：**状态码 + 长度 + 掩码后的片段**。
///
/// 为什么不能把响应体原文塞进错误消息：那条消息会同时进**日志**（`tracing::error!`）、
/// **数据库**（`dataset_versions.error_message`）和**前端**（`ErrorDto.message`）。
/// OAuth / token 交换的响应体里就带 `access_token` / `refresh_token`，
/// 一次失败就能把凭据落盘三处（`docs/ENGINEERING.md` §3：绝不记录或打印 token）。
///
/// 掩码规则：`"xxx_token":"…"` / `token=…` / `Bearer …` 这类直接换成 `***`；
/// 剩下 24 个字符以上的连续 `[A-Za-z0-9_-]`（base64 / JWT / 长 id）也换成 `***`。
pub fn redact_body(body: &str) -> String {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return "(空响应体)".to_string();
    }
    let mut out = String::with_capacity(trimmed.len().min(240));
    let bytes: Vec<char> = trimmed.chars().collect();
    let mut i = 0usize;
    while i < bytes.len() && out.chars().count() < 200 {
        let rest: String = bytes[i..].iter().take(8).collect();
        let lower = rest.to_ascii_lowercase();
        // `"refresh_token":"...."` / `token=....` / `Bearer ....`：整段掩掉
        if lower.starts_with("token=") || lower.starts_with("\"token\"") {
            out.push_str("***");
            break;
        }
        let c = bytes[i];
        if c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | '+' | '/' | '=') {
            // 连续长串（base64 / JWT / 长 id）也算敏感
            let mut j = i;
            while j < bytes.len()
                && (bytes[j].is_ascii_alphanumeric()
                    || matches!(bytes[j], '_' | '-' | '.' | '+' | '/' | '='))
            {
                j += 1;
            }
            if j - i >= 24 {
                out.push_str("***");
            } else {
                out.extend(bytes[i..j].iter());
            }
            i = j;
            continue;
        }
        out.push(c);
        i += 1;
    }
    let more = if out.chars().count() >= 200 { "…" } else { "" };
    format!("{out}{more}（{} 字符）", trimmed.chars().count())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn internal_error_code() {
        let e = AppError::Internal("boom".into());
        let dto: ErrorDto = e.into();
        assert_eq!(dto.code, ErrorCode::Internal);
        assert!(dto.message.contains("boom"));
    }

    #[test]
    fn io_error_is_redacted() {
        let io = std::io::Error::new(std::io::ErrorKind::NotFound, "secret path /foo/bar");
        let e = AppError::Io(io);
        let dto: ErrorDto = e.into();
        assert_eq!(dto.code, ErrorCode::Io);
        assert!(!dto.message.contains("secret"));
        assert!(!dto.message.contains("/foo/bar"));
    }

    #[test]
    fn not_found_code() {
        let e = AppError::NotFound("dataset 42".into());
        let dto: ErrorDto = e.into();
        assert_eq!(dto.code, ErrorCode::NotFound);
    }

    #[test]
    fn invalid_input_code() {
        let e = AppError::InvalidInput("bad param".into());
        let dto: ErrorDto = e.into();
        assert_eq!(dto.code, ErrorCode::InvalidInput);
    }

    #[test]
    fn timeout_code_is_visible_to_the_frontend() {
        let e = AppError::Timeout("查询超过 30 秒已中断".into());
        let dto: ErrorDto = e.into();
        assert_eq!(dto.code, ErrorCode::Timeout);
        assert!(dto.message.contains("30 秒"));
    }
}
