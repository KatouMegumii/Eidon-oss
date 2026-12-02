use crate::error::AppError;
use serde::{Deserialize, Serialize};

/// 记忆的来源：用户明确让记的 / 助手自己提炼的。
pub const MEMORY_SOURCES: [&str; 2] = ["manual", "auto"];

/// 一条记忆最多这么多字。
///
/// 上限不是性能护栏，是挡住"整段话当记忆"：记忆每请求都要进上下文，
/// 一条 10 KB 的"记忆"会把它彻底吃掉。
pub const MAX_MEMORY_LEN: usize = 500;

/// 最多存这么多条。
///
/// 到顶之后**拒绝新的**（不静默删旧的）：删掉用户让你记住的东西，
/// 比"记不下、请你先删几条"更坏。
pub const MAX_MEMORY_ROWS: i64 = 200;

/// 一条跨会话记忆。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AgentMemory {
    pub id: String,
    pub text: String,
    /// `manual`（用户说的）或 `auto`（助手自己提炼的）；老数据缺省 `manual`。
    #[serde(default = "default_source")]
    pub source: String,
    /// unix 秒。
    pub created_at: i64,
    pub updated_at: i64,
}

fn default_source() -> String {
    "manual".to_string()
}

/// 校验来源：只认这两个值，别的一律按 `manual`（不因为一格展示数据把写入打挂）。
pub fn normalize_source(raw: Option<&str>) -> String {
    match raw.map(str::trim) {
        Some(value) if MEMORY_SOURCES.contains(&value) => value.to_string(),
        _ => default_source(),
    }
}

/// 校验并规范化一条记忆（去首尾空白、长度上限）。
///
/// 空串与超长都如实报错 —— 工具层会把这句话原样转给模型，模型能改。
pub fn validate_memory_text(raw: &str) -> Result<String, AppError> {
    let text = raw.trim();
    if text.is_empty() {
        return Err(AppError::InvalidInput("记住的内容不能为空".into()));
    }
    let len = text.chars().count();
    if len > MAX_MEMORY_LEN {
        return Err(AppError::InvalidInput(format!(
            "一条记忆最多 {MAX_MEMORY_LEN} 个字（收到 {len} 个）"
        )));
    }
    Ok(text.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trims_and_accepts() {
        assert_eq!(validate_memory_text("  金额单位用万元  ").unwrap(), "金额单位用万元");
    }

    #[test]
    fn rejects_empty() {
        assert!(matches!(
            validate_memory_text("   "),
            Err(AppError::InvalidInput(_))
        ));
    }

    #[test]
    fn rejects_overlong() {
        let long = "记".repeat(MAX_MEMORY_LEN + 1);
        assert!(matches!(
            validate_memory_text(&long),
            Err(AppError::InvalidInput(_))
        ));
    }

    #[test]
    fn counts_chars_not_bytes() {
        // 500 个汉字是 1500 字节：按字节算会误判成超长。
        let ok = "记".repeat(MAX_MEMORY_LEN);
        assert!(validate_memory_text(&ok).is_ok());
    }
}
