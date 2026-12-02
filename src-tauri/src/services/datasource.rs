//! 数据源插件的注册表（开源剥离 OS-02）。
//!
//! 内核只认三种来源：`file` / `manual`（粘贴）/ `derived`（复合）。其余来源由插件在启动时
//! 注册一个 [`DataSourceAdapter`]；内核只在两处问注册表：
//!
//! - **新建数据集**：来源没注册 → 拒（[`DataSourceRegistry::creatable`]）。
//! - **记来源快照**：插件的导入复用内核的文件流水线（落临时文件 → `start_file_import`），
//!   临时文件不是真正的来源，所以由插件把前端带来的来源事实验成自己的类型、在导入成功后
//!   写进血缘（[`DataSourceAdapter::prepare_origin`]）。
//!
//! 读路径只在一处问：**读来源快照**时插件可以补上自己记的那部分（[`DataSourceAdapter::read_origin`]，
//! 例如报表与筛选）。插件没装（公开版打开内部版的工作区）时这一块是空的，数据集照常可读可查，
//! 只是新建与记来源被拒。各来源的预览 / 取数走插件自己的命令，不在这里统一。

use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use rusqlite::Connection;

use crate::domain::dataset::SourceKind;
use crate::error::AppError;

/// 验过的来源事实：导入成功后对目标数据集写一次血缘。失败由调用方记日志，不让导入失败。
pub type PreparedOrigin = Box<dyn FnOnce(&Connection, &str) -> Result<(), AppError> + Send>;

/// 插件自己记的那份来源快照（读的时候交给内核，原样带到前端，由插件注册的渲染器解读）。
#[derive(Debug, Clone, PartialEq)]
pub struct OriginSnapshot {
    /// 源端按自身上限截断过（这个数据集不是全量）。内核据此标质量提示。
    pub truncated: bool,
    /// 插件自己的快照内容；内核不认识里面是什么。
    pub detail: serde_json::Value,
}

/// 一个插件来源。
pub trait DataSourceAdapter: Send + Sync {
    /// 落进 `datasets.source_kind` 的那个字符串。不能与内核来源重名。
    fn kind(&self) -> &'static str;

    /// 把导入请求里带的来源事实（JSON）验成本来源自己的类型。在起任务**之前**调用，
    /// 不合法就让命令直接报错。默认：这个来源不记来源快照。
    fn prepare_origin(&self, _detail: serde_json::Value) -> Result<PreparedOrigin, AppError> {
        Err(AppError::InvalidInput(format!(
            "source '{}' does not record an import origin",
            self.kind()
        )))
    }

    /// 读这个数据集的来源快照里**插件自己记的那部分**。默认：没有。
    fn read_origin(
        &self,
        _conn: &Connection,
        _dataset_id: &str,
    ) -> Result<Option<OriginSnapshot>, AppError> {
        Ok(None)
    }
}

/// 进程内的来源表。启动时注册，之后只读；用锁是为了让插件能在自己的 `setup` 里注册。
#[derive(Default)]
pub struct DataSourceRegistry {
    adapters: RwLock<HashMap<&'static str, Arc<dyn DataSourceAdapter>>>,
}

impl DataSourceRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    /// 注册一个插件来源。与内核来源重名或重复注册都是编程错误，直接报出来。
    pub fn register(&self, adapter: Arc<dyn DataSourceAdapter>) -> Result<(), AppError> {
        let kind = adapter.kind();
        if SourceKind::from(kind).is_core() {
            return Err(AppError::Internal(format!(
                "source kind '{kind}' is reserved by the core"
            )));
        }
        let mut map = self
            .adapters
            .write()
            .map_err(|_| AppError::Internal("data source registry poisoned".into()))?;
        if map.contains_key(kind) {
            return Err(AppError::Internal(format!(
                "source kind '{kind}' registered twice"
            )));
        }
        map.insert(kind, adapter);
        Ok(())
    }

    /// 查一个插件来源；内核来源与没装的插件都返回 `None`。
    pub fn get(&self, kind: &str) -> Option<Arc<dyn DataSourceAdapter>> {
        self.adapters.read().ok()?.get(kind).cloned()
    }

    /// 新建数据集时的来源校验：内核来源或已注册的插件来源才能建。
    pub fn creatable(&self, kind: &str) -> Result<SourceKind, AppError> {
        let parsed = SourceKind::from(kind);
        if parsed.is_core() || self.get(kind).is_some() {
            Ok(parsed)
        } else {
            Err(AppError::InvalidInput(format!(
                "source plugin not installed: {kind}"
            )))
        }
    }

    /// 导入请求里的来源事实 → 交给对应插件验。来源没装就拒。
    pub fn prepare_origin(
        &self,
        kind: &str,
        detail: serde_json::Value,
    ) -> Result<PreparedOrigin, AppError> {
        let adapter = self.get(kind).ok_or_else(|| {
            AppError::InvalidInput(format!("source plugin not installed: {kind}"))
        })?;
        adapter.prepare_origin(detail)
    }

    /// 读来源快照时插件补的那部分；内核来源与没装的插件都是 `None`（不报错：读路径不因插件缺席而失败）。
    pub fn read_origin(
        &self,
        kind: &str,
        conn: &Connection,
        dataset_id: &str,
    ) -> Result<Option<OriginSnapshot>, AppError> {
        match self.get(kind) {
            Some(adapter) => adapter.read_origin(conn, dataset_id),
            None => Ok(None),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    /// 一个最小的插件来源：把来源事实里的 `name` 记进一个共享列表。
    struct Probe(Arc<Mutex<Vec<String>>>);

    impl DataSourceAdapter for Probe {
        fn kind(&self) -> &'static str {
            "probe"
        }
        fn prepare_origin(&self, detail: serde_json::Value) -> Result<PreparedOrigin, AppError> {
            let name = detail
                .get("name")
                .and_then(|v| v.as_str())
                .ok_or_else(|| AppError::InvalidInput("name required".into()))?
                .to_string();
            let seen = self.0.clone();
            Ok(Box::new(move |_conn, dataset_id| {
                seen.lock().unwrap().push(format!("{dataset_id}:{name}"));
                Ok(())
            }))
        }
    }

    /// 只有 kind、不记来源快照的插件（默认实现）。
    struct Bare;
    impl DataSourceAdapter for Bare {
        fn kind(&self) -> &'static str {
            "bare"
        }
    }

    #[test]
    fn core_kinds_are_creatable_without_any_plugin() {
        let reg = DataSourceRegistry::new();
        assert_eq!(reg.creatable("file").unwrap(), SourceKind::File);
        assert_eq!(reg.creatable("manual").unwrap(), SourceKind::Manual);
        assert_eq!(reg.creatable("derived").unwrap(), SourceKind::Derived);
    }

    #[test]
    fn plugin_kind_is_rejected_until_registered() {
        let reg = DataSourceRegistry::new();
        let err = reg.creatable("probe").unwrap_err();
        assert!(matches!(err, AppError::InvalidInput(m) if m.contains("not installed")));

        reg.register(Arc::new(Probe(Default::default()))).unwrap();
        assert_eq!(
            reg.creatable("probe").unwrap(),
            SourceKind::Other("probe".into())
        );
    }

    #[test]
    fn register_rejects_core_names_and_duplicates() {
        struct Fake;
        impl DataSourceAdapter for Fake {
            fn kind(&self) -> &'static str {
                "file"
            }
        }
        let reg = DataSourceRegistry::new();
        assert!(reg.register(Arc::new(Fake)).is_err());
        reg.register(Arc::new(Bare)).unwrap();
        assert!(reg.register(Arc::new(Bare)).is_err());
    }

    #[test]
    fn prepare_origin_validates_up_front_and_records_later() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let reg = DataSourceRegistry::new();
        reg.register(Arc::new(Probe(seen.clone()))).unwrap();

        // 不合法的来源事实在起任务之前就被拒，什么都不写。
        assert!(reg.prepare_origin("probe", serde_json::json!({})).is_err());
        assert!(seen.lock().unwrap().is_empty());

        let record = reg
            .prepare_origin("probe", serde_json::json!({ "name": "r1" }))
            .unwrap();
        let conn = Connection::open_in_memory().unwrap();
        record(&conn, "ds-1").unwrap();
        assert_eq!(*seen.lock().unwrap(), vec!["ds-1:r1".to_string()]);
    }

    #[test]
    fn prepare_origin_degrades_when_plugin_missing_or_records_nothing() {
        let reg = DataSourceRegistry::new();
        let err = reg
            .prepare_origin("probe", serde_json::json!({ "name": "r1" }))
            .err()
            .unwrap();
        assert!(matches!(err, AppError::InvalidInput(m) if m.contains("not installed")));

        reg.register(Arc::new(Bare)).unwrap();
        let err = reg
            .prepare_origin("bare", serde_json::json!({}))
            .err()
            .unwrap();
        assert!(matches!(err, AppError::InvalidInput(m) if m.contains("does not record")));
    }

    #[test]
    fn read_origin_is_empty_for_core_kinds_and_missing_plugins() {
        struct Snap;
        impl DataSourceAdapter for Snap {
            fn kind(&self) -> &'static str {
                "snap"
            }
            fn read_origin(
                &self,
                _conn: &Connection,
                dataset_id: &str,
            ) -> Result<Option<OriginSnapshot>, AppError> {
                Ok(Some(OriginSnapshot {
                    truncated: true,
                    detail: serde_json::json!({ "of": dataset_id }),
                }))
            }
        }
        let reg = DataSourceRegistry::new();
        let conn = Connection::open_in_memory().unwrap();
        assert_eq!(
            reg.read_origin("snap", &conn, "ds").unwrap(),
            None,
            "插件没装：读路径照常"
        );
        reg.register(Arc::new(Snap)).unwrap();
        reg.register(Arc::new(Bare)).unwrap();
        assert_eq!(reg.read_origin("file", &conn, "ds").unwrap(), None);
        assert_eq!(reg.read_origin("bare", &conn, "ds").unwrap(), None);
        let got = reg.read_origin("snap", &conn, "ds").unwrap().unwrap();
        assert!(got.truncated);
        assert_eq!(got.detail["of"], "ds");
    }
}
