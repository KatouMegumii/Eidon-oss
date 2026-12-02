//! 本机资料（OS-05）：Eidon 是本地应用，"账户"只是这台机器上的一个名字。

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct LocalProfile {
    /// 显示名。用户没改过时是系统用户名。
    pub name: String,
    /// 还没改过（名字来自系统用户名）。
    pub is_default: bool,
}

/// 名字的长度上限（按字符算）：侧栏一行放得下，也挡住误粘进来的大段文本。
pub const NAME_MAX_CHARS: usize = 40;
