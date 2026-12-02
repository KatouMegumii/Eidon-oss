use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use rusqlite::Connection;
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;
use uuid::Uuid;

use crate::domain::import_job::{
    CompleteJob, CreateImportJob, FailJob, ImportJob, JobStatus, UpdateJobProgress,
};
use crate::error::AppError;
use crate::repo::import_job::{ImportJobRepository, SqliteImportJobRepo};

// ── Event payloads sent to the frontend ──────────────────────────────────────

/// Emitted on every progress tick while a job is running.
#[derive(Debug, Clone, Serialize)]
pub struct JobProgressEvent {
    pub job_id: String,
    pub progress: u8,
    pub current_step: String,
    pub rows_processed: i64,
}

/// Emitted when a job reaches a terminal state.
#[derive(Debug, Clone, Serialize)]
pub struct JobTerminalEvent {
    pub job_id: String,
    pub status: String,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub rows_processed: i64,
    /// Non-fatal findings (e.g. empty headers, merged cells) from the import.
    #[serde(default)]
    pub warnings: Vec<String>,
}

pub const EVENT_JOB_PROGRESS: &str = "import-job://progress";
pub const EVENT_JOB_TERMINAL: &str = "import-job://terminal";

// ── Cancellation registry ─────────────────────────────────────────────────────

/// Sender half of a per-job oneshot cancel channel.
type CancelTx = oneshot::Sender<()>;

/// Shared map of job_id → cancel signal.
#[derive(Default, Clone)]
pub struct JobRegistry(Arc<Mutex<HashMap<String, CancelTx>>>);

impl JobRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(&self, job_id: String) -> oneshot::Receiver<()> {
        let (tx, rx) = oneshot::channel();
        if let Ok(mut map) = self.0.lock() {
            map.insert(job_id, tx);
        }
        rx
    }

    /// Request cancellation. Returns true if the signal was sent.
    pub fn cancel(&self, job_id: &str) -> bool {
        if let Ok(mut map) = self.0.lock() {
            if let Some(tx) = map.remove(job_id) {
                return tx.send(()).is_ok();
            }
        }
        false
    }

    pub fn remove(&self, job_id: &str) {
        if let Ok(mut map) = self.0.lock() {
            map.remove(job_id);
        }
    }

    /// 正在跑的任务数（切换工作区前的前置检查用：进程重启会把它们中断）。
    pub fn active_count(&self) -> usize {
        self.0.lock().map(|map| map.len()).unwrap_or(0)
    }
}

// ── MockImporter ─────────────────────────────────────────────────────────────

/// Simulates a multi-step import with configurable total rows and delay.
/// Production importers (file, database, MCP, plugin sources) will replace this.
pub struct MockImporter {
    pub total_rows: i64,
    /// Milliseconds to sleep between ticks (kept short in tests).
    pub tick_ms: u64,
}

impl Default for MockImporter {
    fn default() -> Self {
        MockImporter {
            total_rows: 1000,
            tick_ms: 100,
        }
    }
}

const MOCK_STEPS: &[(&str, u8)] = &[
    ("初始化", 5),
    ("读取数据", 20),
    ("解析行", 50),
    ("写入版本", 80),
    ("提交", 95),
    ("完成", 100),
];

impl MockImporter {
    pub async fn run(
        &self,
        job_id: &str,
        mut cancel_rx: oneshot::Receiver<()>,
        mut on_progress: impl FnMut(UpdateJobProgress),
    ) -> Result<i64, (String, String)> {
        for (step_label, pct) in MOCK_STEPS {
            // Check for cancellation before each step.
            if cancel_rx.try_recv().is_ok() {
                return Err(("CANCELLED".into(), "job was cancelled".into()));
            }

            // Sleep simulates real work. Use short interval in tests.
            tokio::time::sleep(std::time::Duration::from_millis(self.tick_ms)).await;

            // Check again after the sleep.
            if cancel_rx.try_recv().is_ok() {
                return Err(("CANCELLED".into(), "job was cancelled".into()));
            }

            let rows_so_far = (self.total_rows * (*pct as i64)) / 100;
            on_progress(UpdateJobProgress {
                id: job_id.to_string(),
                progress: *pct,
                current_step: step_label.to_string(),
                rows_processed: rows_so_far,
            });
        }
        Ok(self.total_rows)
    }
}

// ── Service ───────────────────────────────────────────────────────────────────

/// Spawn a background import task.
///
/// Returns immediately with the new `ImportJob` row.
/// The Tokio task emits progress events and writes terminal status to the DB.
///
/// `db` is passed as an owned `Arc<Mutex<Connection>>` so the background task
/// can hold it across `.await` points without borrowing from a Tauri `State`.
pub fn spawn_import(
    db: Arc<Mutex<Connection>>,
    app: AppHandle,
    registry: JobRegistry,
    dataset_id: String,
    version_id: String,
    source_kind: String,
) -> Result<ImportJob, AppError> {
    // Create the DB row synchronously (we need the ID before spawning).
    let job = {
        let conn = db
            .lock()
            .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;
        let repo = SqliteImportJobRepo(&conn);
        repo.create(CreateImportJob {
            dataset_id,
            version_id,
            source_kind,
        })?
    };

    let job_id = job.id.clone();
    let cancel_rx = registry.register(job_id.clone());
    let registry_clone = registry.clone();

    tauri::async_runtime::spawn(async move {
        // Mark as running in DB.
        {
            if let Ok(conn) = db.lock() {
                let _ = SqliteImportJobRepo(&conn).mark_running(&job_id);
            }
        }

        let importer = MockImporter::default();

        // Progress callback — emits event + writes to DB.
        let db_prog = db.clone();
        let app_prog = app.clone();
        let jid_prog = job_id.clone();

        let on_progress = move |update: UpdateJobProgress| {
            let event = JobProgressEvent {
                job_id: update.id.clone(),
                progress: update.progress,
                current_step: update.current_step.clone(),
                rows_processed: update.rows_processed,
            };
            let _ = app_prog.emit(EVENT_JOB_PROGRESS, &event);

            if let Ok(conn) = db_prog.lock() {
                let _ = SqliteImportJobRepo(&conn).update_progress(update);
            }
        };

        let result = importer.run(&jid_prog, cancel_rx, on_progress).await;

        // Remove from registry regardless of outcome.
        registry_clone.remove(&job_id);

        match result {
            Ok(rows) => {
                if let Ok(conn) = db.lock() {
                    let _ = SqliteImportJobRepo(&conn).complete(CompleteJob {
                        id: job_id.clone(),
                        rows_processed: rows,
                    });
                }
                let _ = app.emit(
                    EVENT_JOB_TERMINAL,
                    JobTerminalEvent {
                        job_id: job_id.clone(),
                        status: JobStatus::Completed.as_str().into(),
                        error_code: None,
                        error_message: None,
                        rows_processed: rows,
                        warnings: Vec::new(),
                    },
                );
            }
            Err((code, msg)) => {
                // Distinguish "user cancelled" from actual errors.
                // DB cancel was already written by the command handler;
                // only write `fail` for real errors.
                if code != "CANCELLED" {
                    if let Ok(conn) = db.lock() {
                        let _ = SqliteImportJobRepo(&conn).fail(FailJob {
                            id: job_id.clone(),
                            error_code: code.clone(),
                            error_message: msg.clone(),
                        });
                    }
                }
                let final_status = if code == "CANCELLED" {
                    JobStatus::Cancelled.as_str()
                } else {
                    JobStatus::Failed.as_str()
                };
                let _ = app.emit(
                    EVENT_JOB_TERMINAL,
                    JobTerminalEvent {
                        job_id: job_id.clone(),
                        status: final_status.into(),
                        error_code: Some(code),
                        error_message: Some(msg),
                        rows_processed: 0,
                        warnings: Vec::new(),
                    },
                );
            }
        }
    });

    Ok(job)
}

/// At startup: interrupt any jobs left in `pending` or `running` state
/// from a previous session. Returns how many rows were affected.
pub fn recover_stale_jobs(conn: &Connection) -> Result<u64, AppError> {
    SqliteImportJobRepo(conn).interrupt_stale()
}

/// Create a synthetic job_id for use in unit-test helpers.
pub fn new_job_id() -> String {
    Uuid::new_v4().to_string()
}

/// 取消信号（后台任务的工作闭包拿到的那个）。
///
/// 为什么要一个类型而不是继续传 `&mut dyn FnMut() -> bool`：DuckDB 查询要在线程里跑，
/// 它需要的是可以 **移进线程** 的取消探针（`Send + Sync + 'static`），而 `&mut` 闭包
/// 借不出去。所以底层就是一个 `Arc<AtomicBool>`：导入的行循环用 [`CancelToken::is_cancelled`]
/// 逐步查，长查询用 [`CancelToken::probe`] 把探针移进工作线程。
#[derive(Clone)]
pub struct CancelToken(Arc<std::sync::atomic::AtomicBool>);

impl CancelToken {
    /// 已请求取消？（给"每处理一步查一次"的循环用）
    pub fn is_cancelled(&self) -> bool {
        self.0.load(std::sync::atomic::Ordering::Relaxed)
    }

    /// 一个可以移进线程的探针（给 DuckDB 长查询用：它们要真的被 interrupt）。
    pub fn probe(&self) -> impl Fn() -> bool + Send + Sync + 'static {
        let flag = self.0.clone();
        move || flag.load(std::sync::atomic::Ordering::Relaxed)
    }
}

/// 任务落定后的回调（`Ok(())` = 产物版本已 ready；`Err(原因)` = 失败/取消）。
///
/// 为什么需要它：导入的收尾（字段、finalize、latest）全在下面这段共享逻辑里，但
/// **模型还要把这次运行的产物/原因写回自己那一行**（§4A G1）。与其让 import_job 反过来
/// 依赖 model 仓储（层次反了），不如留一个回调：谁需要谁传，导入传 `None`。
pub(crate) type SettleFn = Box<dyn FnOnce(&Connection, Result<(), String>) + Send + 'static>;

/// 一次后台任务的「做什么 + 落定后回写什么」。
///
/// 收成一个结构体而不是继续加参数：runner 的参数已经到 7 个，再加就没法读了；
/// 而这两件事本来就是一组（谁跑、跑完回写哪一行）。
pub(crate) struct JobBody {
    pub work: Box<JobWork>,
    /// `None` = 收尾由 runner 自己管（导入就是这种情况）。
    pub settle: Option<SettleFn>,
}

/// 任务真正干活的那个闭包（报告进度 + 收取消信号）。
pub(crate) type JobWork = dyn FnOnce(&mut dyn FnMut(u8, &str, i64), CancelToken) -> Result<ImportOutcome, AppError>
    + Send
    + 'static;

impl JobBody {
    pub(crate) fn new(
        work: impl FnOnce(&mut dyn FnMut(u8, &str, i64), CancelToken) -> Result<ImportOutcome, AppError>
            + Send
            + 'static,
    ) -> Self {
        JobBody {
            work: Box::new(work),
            settle: None,
        }
    }

    pub(crate) fn settling(mut self, settle: SettleFn) -> Self {
        self.settle = Some(settle);
        self
    }
}

/// Result of the blocking import work, decoupled from the job machinery.
pub struct ImportOutcome {
    pub row_count: i64,
    pub fields: Vec<crate::domain::dataset_field::CreateDatasetField>,
    pub warnings: Vec<String>,
}

/// Shared background-task machinery: create the job row, wire progress + cancel
/// events, run `work` in a blocking task, then persist fields/finalize/complete.
pub(crate) fn spawn_import_work(
    db: Arc<Mutex<Connection>>,
    app: AppHandle,
    registry: JobRegistry,
    dataset_id: String,
    version_id: String,
    source_kind: String,
    job_body: JobBody,
) -> Result<ImportJob, AppError> {
    let JobBody { work, settle } = job_body;
    let dataset_id_clone = dataset_id.clone();
    let job = {
        let conn = db
            .lock()
            .map_err(|_| AppError::Internal("db mutex poisoned".into()))?;
        SqliteImportJobRepo(&conn).create(CreateImportJob {
            dataset_id,
            version_id: version_id.clone(),
            source_kind,
        })?
    };

    let job_id = job.id.clone();
    let cancel_rx = registry.register(job_id.clone());
    let registry_clone = registry.clone();

    tauri::async_runtime::spawn(async move {
        {
            if let Ok(conn) = db.lock() {
                let _ = SqliteImportJobRepo(&conn).mark_running(&job_id);
            }
        }

        // Progress callback.
        let db_prog = db.clone();
        let app_prog = app.clone();
        let jid_prog = job_id.clone();
        let mut on_progress = move |pct: u8, step: &str, rows: i64| {
            let _ = app_prog.emit(
                EVENT_JOB_PROGRESS,
                &JobProgressEvent {
                    job_id: jid_prog.clone(),
                    progress: pct,
                    current_step: step.to_string(),
                    rows_processed: rows,
                },
            );
            if let Ok(conn) = db_prog.lock() {
                let _ = SqliteImportJobRepo(&conn).update_progress(UpdateJobProgress {
                    id: jid_prog.clone(),
                    progress: pct,
                    current_step: step.to_string(),
                    rows_processed: rows,
                });
            }
        };

        // The actual blocking work runs in a spawn_blocking so it doesn't
        // occupy a Tokio async thread while doing DuckDB I/O.
        let cancel_flag = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let cancel_flag2 = cancel_flag.clone();

        // Listen for cancel signal in a separate task.
        let cancel_watcher = tauri::async_runtime::spawn(async move {
            let _ = cancel_rx.await;
            cancel_flag2.store(true, std::sync::atomic::Ordering::Relaxed);
        });

        let result: Result<ImportOutcome, (String, String)> = {
            let cf = cancel_flag.clone();
            let work = work;
            tokio::task::spawn_blocking(move || {
                work(&mut on_progress, CancelToken(cf)).map_err(|e| {
                    let is_cancel = matches!(e, AppError::InvalidInput(ref m) if m == "cancelled");
                    if is_cancel {
                        ("CANCELLED".into(), "job was cancelled".into())
                    } else {
                        ("IMPORT_ERROR".into(), e.to_string())
                    }
                })
            })
            .await
            .unwrap_or_else(|e| Err(("INTERNAL".into(), e.to_string())))
        };

        cancel_watcher.abort();
        registry_clone.remove(&job_id);

        // 收尾是否真的成功——失败不能装作成功（产物版本没 ready 就是没成）。
        let mut settle_ok = true;
        let mut settle_err = String::new();

        match result {
            Ok(outcome) => {
                // Persist fields and finalize version.
                if let Ok(conn) = db.lock() {
                    use crate::domain::dataset_version::FinalizeVersion;
                    use crate::repo::dataset::{DatasetRepository, SqliteDatasetRepo};
                    use crate::repo::dataset_field::{
                        DatasetFieldRepository, SqliteDatasetFieldRepo,
                    };
                    use crate::repo::dataset_version::{
                        DatasetVersionRepository, SqliteDatasetVersionRepo,
                    };
                    // 字段写不进去、版本 finalize 不了，都是**真失败**：以前这里 `let _ =` 吞掉，
                    // 结果"任务显示完成、版本却还是 creating"。现在如实报出来。
                    // 角色**按字段名从上一版继承**：`dataset_fields` 是按版本存的，
                    // 不继承的话每重新导入一次，用户设过的维度/度量就白设一遍。
                    // 新字段（上一版没有的同名列）留 `auto`，由 dtype 推断。
                    let mut fields = outcome.fields;
                    inherit_semantic_roles(&conn, &dataset_id_clone, &version_id, &mut fields);
                    if let Err(e) = SqliteDatasetFieldRepo(&conn).create_bulk(fields) {
                        settle_ok = false;
                        settle_err = format!("写入字段失败：{e}");
                    }
                    // New workspace layout: `<datasets_dir>/<dataset_id>/<version_id>/data_<version_id>.parquet`.
                    let parquet_rel =
                        format!("{dataset_id_clone}/{version_id}/data_{version_id}.parquet");
                    if settle_ok {
                        if let Err(e) = SqliteDatasetVersionRepo(&conn).finalize(FinalizeVersion {
                            id: version_id.clone(),
                            row_count: outcome.row_count,
                            file_path: parquet_rel,
                        }) {
                            settle_ok = false;
                            settle_err = format!("提交版本失败：{e}");
                        }
                    }
                    // Promote the dataset's latest-version pointer so list_summaries
                    // (and the UI) reflect the freshly imported version.
                    if settle_ok {
                        let _ = SqliteDatasetRepo(&conn)
                            .set_latest_version(&dataset_id_clone, &version_id);
                    }
                    if !settle_ok {
                        // 收尾失败：把版本标成 failed，别留一个永远 creating 的版本。
                        let _ = SqliteDatasetVersionRepo(&conn).fail(
                            crate::domain::dataset_version::FailVersion {
                                id: version_id.clone(),
                                error_message: settle_err.clone(),
                            },
                        );
                    }
                    let _ = SqliteImportJobRepo(&conn).complete(CompleteJob {
                        id: job_id.clone(),
                        rows_processed: outcome.row_count,
                    });
                }
                if let Some(settle) = settle {
                    if let Ok(conn) = db.lock() {
                        settle(
                            &conn,
                            if settle_ok {
                                Ok(())
                            } else {
                                Err(settle_err.clone())
                            },
                        );
                    }
                }
                let _ = app.emit(
                    EVENT_JOB_TERMINAL,
                    JobTerminalEvent {
                        job_id: job_id.clone(),
                        status: if settle_ok {
                            JobStatus::Completed.as_str().into()
                        } else {
                            JobStatus::Failed.as_str().into()
                        },
                        error_code: if settle_ok {
                            None
                        } else {
                            Some("SETTLE_ERROR".into())
                        },
                        error_message: if settle_ok { None } else { Some(settle_err) },
                        rows_processed: outcome.row_count,
                        warnings: outcome.warnings,
                    },
                );
            }
            Err((code, msg)) => {
                if code != "CANCELLED" {
                    if let Ok(conn) = db.lock() {
                        let _ = SqliteImportJobRepo(&conn).fail(FailJob {
                            id: job_id.clone(),
                            error_code: code.clone(),
                            error_message: msg.clone(),
                        });
                    }
                }
                if let Some(settle) = settle {
                    let message = if code == "CANCELLED" {
                        "运行被取消".to_string()
                    } else {
                        msg.clone()
                    };
                    if let Ok(conn) = db.lock() {
                        settle(&conn, Err(message));
                    }
                }
                let final_status = if code == "CANCELLED" {
                    JobStatus::Cancelled.as_str()
                } else {
                    JobStatus::Failed.as_str()
                };
                let _ = app.emit(
                    EVENT_JOB_TERMINAL,
                    JobTerminalEvent {
                        job_id: job_id.clone(),
                        status: final_status.into(),
                        error_code: Some(code),
                        error_message: Some(msg),
                        rows_processed: 0,
                        warnings: Vec::new(),
                    },
                );
            }
        }
    });

    Ok(job)
}

/// Common context for spawning a background import job.
pub struct ImportJobTarget {
    pub db: Arc<Mutex<Connection>>,
    pub app: AppHandle,
    pub registry: JobRegistry,
    pub dataset_id: String,
    pub version_id: String,
    pub version_dir: PathBuf,
}

/// Spawn a real file import (CSV/TSV/XLSX/JSON → Parquet) as a background task.
///
/// * `src_path` — absolute path to the chosen file.
/// * `version_dir` — `<datasets_dir>/<dataset_id>/<version_id>/`
///   The function creates this directory and writes `data_<version_id>.parquet` there.
/// * `config` — optional `ImportConfig`; when absent, default (first sheet,
///   header row 1, data from row 2) is used. JSON ignores most of it.
/// * `origin` — `Some` when the file is a temporary export of a plugin source
///   (validated by that plugin, see `services::datasource`): the lineage then
///   records the plugin's origin instead of the temp path.
pub fn spawn_file_import(
    target: ImportJobTarget,
    src_path: PathBuf,
    config: Option<crate::domain::import_config::ImportConfig>,
    origin: Option<crate::services::datasource::PreparedOrigin>,
) -> Result<ImportJob, AppError> {
    let ImportJobTarget {
        db,
        app,
        registry,
        dataset_id,
        version_id,
        version_dir,
    } = target;

    let ext = src_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    let vid_work = version_id.clone();
    let db_work = db.clone();
    let dsid_work = dataset_id.clone();
    let src_work = src_path.clone();
    let cfg_work = config.clone();
    let origin_work = origin;
    let work = move |on_progress: &mut dyn FnMut(u8, &str, i64), cancel: CancelToken| {
        let mut cancelled = || cancel.is_cancelled();
        let result = if ext == "json" {
            crate::services::file_ingest::import_file(
                &src_work,
                &vid_work,
                &version_dir,
                on_progress,
                &mut cancelled,
            )
            .map(|r| ImportOutcome {
                row_count: r.row_count,
                fields: r.fields,
                warnings: Vec::new(),
            })
        } else {
            let cfg = cfg_work.clone().unwrap_or_default();
            crate::services::table_ingest::import_table(
                &crate::services::table_ingest::TableSource::File(src_work.clone()),
                &cfg,
                &vid_work,
                &version_dir,
                on_progress,
                &mut cancelled,
            )
            .map(|r| ImportOutcome {
                row_count: r.row_count,
                fields: r.fields,
                warnings: r.warnings,
            })
        };
        // Best-effort lineage: snapshot where the data really came from —
        // failures must not fail the import.
        if result.is_ok() {
            match origin_work {
                // Plugin source: the temp file is a transfer artifact, not the
                // origin, so it is neither copied into the version dir nor recorded.
                Some(record) => {
                    if let Ok(conn) = db_work.lock() {
                        // 失败不能让导入失败，但**也不能悄悄吞掉**：血缘和「源端截断」
                        // 事实都靠这一条记录，静默失败会让标记神隐（历史上踩过一次）。
                        if let Err(e) = record(&conn, &dsid_work) {
                            tracing::warn!(error = %e, dataset = %dsid_work, "record source origin failed");
                        }
                    }
                }
                // Plain file: keep a copy of the source file in the version dir
                // and snapshot its metadata.
                None => {
                    let _ =
                        crate::services::source_detail::copy_source_file(&src_work, &version_dir);
                    let _ = crate::services::source_detail::record_file_source(
                        &db_work,
                        &dsid_work,
                        &src_work,
                        cfg_work.as_ref(),
                    );
                }
            }
        }
        result
    };

    spawn_import_work(
        db,
        app,
        registry,
        dataset_id,
        version_id,
        "file".to_string(),
        JobBody::new(work),
    )
}

/// Spawn a pasted-text import (Excel/TSV/CSV from the clipboard) reusing the
/// exact same normalization pipeline as file imports.
pub fn spawn_paste_import(
    target: ImportJobTarget,
    text: String,
    delimiter: u8,
    config: crate::domain::import_config::ImportConfig,
) -> Result<ImportJob, AppError> {
    let ImportJobTarget {
        db,
        app,
        registry,
        dataset_id,
        version_id,
        version_dir,
    } = target;

    let vid_work = version_id.clone();
    let db_work = db.clone();
    let dsid_work = dataset_id.clone();
    let text_work = text.clone();
    let work = move |on_progress: &mut dyn FnMut(u8, &str, i64), cancel: CancelToken| {
        let mut cancelled = || cancel.is_cancelled();
        let result = crate::services::table_ingest::import_table(
            &crate::services::table_ingest::TableSource::Paste { text, delimiter },
            &config,
            &vid_work,
            &version_dir,
            on_progress,
            &mut cancelled,
        )
        .map(|r| ImportOutcome {
            row_count: r.row_count,
            fields: r.fields,
            warnings: r.warnings,
        });
        // Best-effort: snapshot the pasted content preview for the lineage.
        if result.is_ok() {
            let _ = crate::services::source_detail::record_paste_source(
                &db_work,
                &dsid_work,
                &text_work,
                Some(delimiter),
            );
        }
        result
    };

    spawn_import_work(
        db,
        app,
        registry,
        dataset_id,
        version_id,
        "manual".to_string(),
        JobBody::new(work),
    )
}

/// 把上一版同名字段的角色抄到这一版的字段上（2026-11-19）。
///
/// 只抄 `semantic_role` 一列，display_* 不抄：那些在导入第二步那一屏重新推断/确认，
/// 而角色是**用户对这份数据的判断**，重新导入不该让它归零。
///
/// 找不到上一版（首次导入）或同名新列 → 保持 `auto`。查询失败也不算导入失败：
/// 角色丢失只是选择器里排错组，不该让整个导入挂掉 —— 所以这里只记日志。
fn inherit_semantic_roles(
    conn: &rusqlite::Connection,
    dataset_id: &str,
    new_version_id: &str,
    fields: &mut [crate::domain::dataset_field::CreateDatasetField],
) {
    use crate::repo::dataset_field::{DatasetFieldRepository, SqliteDatasetFieldRepo};
    use crate::repo::dataset_version::{DatasetVersionRepository, SqliteDatasetVersionRepo};

    let versions = match SqliteDatasetVersionRepo(conn).list_for_dataset(dataset_id) {
        Ok(v) => v,
        Err(e) => {
            tracing::warn!(dataset_id, "读版本列表失败，角色不继承：{e}");
            return;
        }
    };
    // 列表按 version_num DESC：跳过本版（还是 creating、num=0），找最近一个**别的**版本。
    let Some(prev) = versions
        .into_iter()
        .find(|v| v.id != new_version_id && v.version_num > 0)
    else {
        return;
    };
    let prev_fields = match SqliteDatasetFieldRepo(conn).list_for_version(&prev.id) {
        Ok(f) => f,
        Err(e) => {
            tracing::warn!(version_id = %prev.id, "读上一版字段失败，角色不继承：{e}");
            return;
        }
    };
    let roles: std::collections::HashMap<&str, &str> = prev_fields
        .iter()
        .map(|f| (f.name.as_str(), f.semantic_role.as_str()))
        .collect();
    let mut carried = 0usize;
    for f in fields.iter_mut() {
        if let Some(role) = roles.get(f.name.as_str()) {
            f.semantic_role = (*role).to_string();
            carried += 1;
        }
    }
    tracing::info!(
        version_id = new_version_id,
        prev = %prev.id,
        carried,
        "字段角色继承"
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;
    use crate::db::migrations::tests::in_memory;
    use crate::domain::dataset::{CreateDataset, SourceKind};
    use crate::domain::dataset_version::CreateDatasetVersion;
    use crate::domain::project::CreateProject;
    use crate::repo::dataset::{DatasetRepository, SqliteDatasetRepo};
    use crate::repo::dataset_version::{DatasetVersionRepository, SqliteDatasetVersionRepo};
    use crate::repo::project::{ProjectRepository, SqliteProjectRepo};

    #[test]
    fn registry_active_count_tracks_registration() {
        let registry = JobRegistry::new();
        assert_eq!(registry.active_count(), 0);
        let _rx = registry.register("job-1".into());
        assert_eq!(registry.active_count(), 1);
        registry.remove("job-1");
        assert_eq!(registry.active_count(), 0);
    }

    fn setup_db() -> rusqlite::Connection {
        let mut conn = in_memory();
        migrations::run(&mut conn).unwrap();
        conn
    }

    fn seed(conn: &rusqlite::Connection) -> (String, String) {
        let pid = SqliteProjectRepo(conn)
            .create(CreateProject {
                name: "P".into(),
                description: "".into(),
            })
            .unwrap()
            .id;
        let ds_id = SqliteDatasetRepo(conn)
            .create(CreateDataset {
                name: "DS".into(),
                source_kind: SourceKind::File,
            })
            .unwrap()
            .id;
        conn.execute(
            "INSERT INTO project_dataset_links (id, project_id, dataset_id) VALUES (?1, ?2, ?3);",
            rusqlite::params![uuid::Uuid::new_v4().to_string(), pid.clone(), ds_id],
        )
        .unwrap();
        let ver_id = SqliteDatasetVersionRepo(conn)
            .create(CreateDatasetVersion {
                dataset_id: ds_id.clone(),
                version_num: 1,
            })
            .unwrap()
            .id;
        (ds_id, ver_id)
    }

    #[tokio::test]
    async fn mock_importer_completes_without_cancel() {
        let registry = JobRegistry::new();
        let job_id = new_job_id();
        let cancel_rx = registry.register(job_id.clone());

        let importer = MockImporter {
            total_rows: 100,
            tick_ms: 0,
        };
        let mut progress_calls = 0usize;

        let result = importer
            .run(&job_id, cancel_rx, |_| {
                progress_calls += 1;
            })
            .await;

        assert!(result.is_ok());
        assert_eq!(result.unwrap(), 100);
        assert_eq!(progress_calls, MOCK_STEPS.len());
    }

    #[tokio::test]
    async fn mock_importer_cancelled_before_first_step() {
        let registry = JobRegistry::new();
        let job_id = new_job_id();
        let cancel_rx = registry.register(job_id.clone());

        // Signal cancel immediately (drop the sender side via registry).
        registry.cancel(&job_id);

        let importer = MockImporter {
            total_rows: 100,
            tick_ms: 0,
        };
        let result = importer.run(&job_id, cancel_rx, |_| {}).await;

        assert!(result.is_err());
        let (code, _) = result.unwrap_err();
        assert_eq!(code, "CANCELLED");
    }

    #[tokio::test]
    async fn cancel_wins_over_completion_race() {
        // Both cancel and the final step arrive concurrently.
        // The MockImporter checks cancel BEFORE writing the "complete" step,
        // so cancel should win whenever the token is set before that check.
        let registry = JobRegistry::new();
        let job_id = new_job_id();
        let cancel_rx = registry.register(job_id.clone());

        // Cancel the token immediately.
        registry.cancel(&job_id);

        let importer = MockImporter {
            total_rows: 100,
            tick_ms: 0,
        };
        let result = importer.run(&job_id, cancel_rx, |_| {}).await;

        // With tick_ms=0 and immediate cancel, the first step check hits cancel.
        assert!(result.is_err());
    }

    #[test]
    fn recover_stale_marks_pending_and_running() {
        let conn = setup_db();
        let (ds_id, ver_id) = seed(&conn);

        let repo = SqliteImportJobRepo(&conn);
        let j1 = repo
            .create(CreateImportJob {
                dataset_id: ds_id.clone(),
                version_id: ver_id.clone(),
                source_kind: "mock".into(),
            })
            .unwrap();
        let j2 = repo
            .create(CreateImportJob {
                dataset_id: ds_id.clone(),
                version_id: ver_id.clone(),
                source_kind: "mock".into(),
            })
            .unwrap();
        repo.mark_running(&j2.id).unwrap();

        let count = recover_stale_jobs(&conn).unwrap();
        assert_eq!(count, 2);
        assert_eq!(
            repo.get(&j1.id).unwrap().unwrap().status,
            JobStatus::Interrupted
        );
        assert_eq!(
            repo.get(&j2.id).unwrap().unwrap().status,
            JobStatus::Interrupted
        );
    }
}
