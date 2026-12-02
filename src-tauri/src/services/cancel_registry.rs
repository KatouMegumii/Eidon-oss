//! 取消登记表 + 不设总超时的 HTTP 客户端：长下载 / 长流共用（内核）。
//!
//! AI 代理、对话流、数据库取数与插件的下载都在用，所以放在内核。

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use tokio::sync::oneshot;

use crate::error::AppError;

/// 每个下载 / 流一把取消开关（同 `JobRegistry` 的做法）。
#[derive(Default, Clone)]
pub struct CancelRegistry(Arc<Mutex<HashMap<String, oneshot::Sender<()>>>>);

impl CancelRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(&self, id: String) -> oneshot::Receiver<()> {
        let (tx, rx) = oneshot::channel();
        if let Ok(mut map) = self.0.lock() {
            map.insert(id, tx);
        }
        rx
    }

    /// 请求取消。信号送到了返回 true。
    pub fn cancel(&self, id: &str) -> bool {
        if let Ok(mut map) = self.0.lock() {
            if let Some(tx) = map.remove(id) {
                return tx.send(()).is_ok();
            }
        }
        false
    }

    pub fn remove(&self, id: &str) {
        if let Ok(mut map) = self.0.lock() {
            map.remove(id);
        }
    }

    /// 正在跑的下载 / 流数量（切换工作区前的检查用）。
    pub fn active_count(&self) -> usize {
        self.0.lock().map(|map| map.len()).unwrap_or(0)
    }
}

/// 不设总超时的客户端，给大文件下载 / 流式响应用（普通客户端 60 秒会把长流从中间掐断）。
pub(crate) async fn http_download_client() -> Result<reqwest::Client, AppError> {
    reqwest::Client::builder()
        .build()
        .map_err(|e| AppError::Internal(format!("http client: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn active_count_tracks_registration_and_cancel() {
        let reg = CancelRegistry::new();
        let _rx = reg.register("a".into());
        let _rx2 = reg.register("b".into());
        assert_eq!(reg.active_count(), 2);
        assert!(reg.cancel("a"));
        assert!(!reg.cancel("a"), "a second cancel finds nothing");
        reg.remove("b");
        assert_eq!(reg.active_count(), 0);
    }
}
