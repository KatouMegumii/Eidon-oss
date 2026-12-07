pub mod commands;
pub mod db;
pub mod domain;
pub mod error;
pub mod repo;
pub mod services;
mod startup;
pub mod state;

// 内部连接器（OS-05）：目录在、且没设 `EIDON_PUBLIC=1` 时由 `build.rs` 打开这个 cfg。
#[cfg(eidon_internal)]
#[path = "../../connectors-internal/rust/mod.rs"]
pub mod internal;

// 分析功能（可视化计划驱动）已整体停用：那一小撮命令（`run_query_plan` + 非 SQL 图表 CRUD）
// 已删除；留下的这几个是**复合数据集**的 SQL 作者面在用的（同一张 analysis_charts 表）。
use commands::agent_goal::agent_session_set_goal;
use commands::agent_memory::{
    agent_memory_add, agent_memory_list, agent_memory_remove, agent_memory_update,
};
use commands::agent_session::{
    agent_run_record, agent_runs_list, agent_session_delete, agent_session_fork,
    agent_session_load, agent_session_rename, agent_session_reveal, agent_session_save,
    agent_session_set_archived, agent_session_set_pinned, agent_session_update_settings,
    agent_sessions_list, agent_token_activity,
};
use commands::ai_endpoint::{
    ai_endpoint_delete, ai_endpoint_models, ai_endpoint_quota, ai_endpoint_save, ai_endpoint_test,
    ai_endpoints_list, ai_proxy_stream, cancel_ai_proxy,
};
use commands::data_connection::{
    data_connection_authorize, data_connection_cancel_fetch, data_connection_delete,
    data_connection_login, data_connection_login_cancel, data_connection_logout,
    data_connection_fetch, data_connection_preview, data_connection_save, data_connection_test,
    data_connections_list,
};
use commands::icons::{icon_pick_image, icon_set};
use commands::dataset::{
    add_project_dataset_link, archive_dataset, create_composite_dataset, create_dataset,
    create_dataset_version, create_workspace_dataset, dataset_usage, delete_creating_version,
    delete_dataset, delete_dataset_without_versions, get_dataset, get_dataset_source_detail,
    list_all_datasets, list_dataset_versions, list_datasets, list_version_fields,
    remove_project_dataset_link, rename_dataset, rename_dataset_field,
    set_dataset_field_display_config, set_dataset_field_display_format,
    set_dataset_field_display_layout, set_dataset_field_dtype, set_dataset_field_null_display,
    set_dataset_field_semantic_role, set_dataset_field_text_display, set_dataset_field_visible,
};
use commands::export::write_text_file;
use commands::file_ingest::{
    get_import_config, import_file_metadata, pick_import_file, preview_fields, preview_import_file,
    preview_paste_text, preview_version_data, profile_version, save_import_config,
    start_file_import, start_paste_import, validate_field_dtype, xlsx_sheets,
};
use commands::health::health_check;
use commands::import_job::{
    cancel_import_job, get_import_job, list_all_import_jobs, list_import_jobs,
    list_project_import_jobs, start_import_job,
};
use commands::local_profile::{local_profile_get, local_profile_set};
use commands::local_sql::{
    compile_query_sql, project_sql, run_chart_query, run_sql_analysis, save_sql_analysis_chart,
    update_sql_analysis_chart,
};
use commands::model::{
    delete_model, list_models, model_output_origins, resolve_output_displays, run_model, save_model,
};
use commands::page::{create_page, delete_page, list_pages, page_reveal, rename_page};
use commands::page_layout::{
    get_page_layout, import_page_image, read_page_asset, save_page_layout,
};
use commands::project::{
    create_project, delete_project, export_project, import_project, list_projects, open_project,
    rename_project,
};
use commands::secrets::secret_storage_status;
use commands::sidebar_prefs::{sidebar_prefs_get, sidebar_prefs_set};
use commands::sql_files::{
    create_sql_folder, delete_sql_folder_move_files_up, delete_sql_node, get_sql_root,
    list_sql_tree, move_sql_file, read_sql_file, write_sql_file,
};
use commands::trash::{trash_empty, trash_list, trash_purge, trash_restore};
use commands::workspace::{
    workspace_create, workspace_current, workspace_forget, workspace_health, workspace_open,
    workspace_preflight, workspace_recent, workspace_rename, workspace_repair, workspace_reveal,
};
use state::AppState;
use tauri::{Emitter, Manager};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    init_tracing();

    // 工作区是启动的前提：它决定库、项目 / 数据集目录、SQL 目录。
    // 旧布局（单个 eidon.db）会在这里一次性迁进工作区；打不开时走原生恢复对话框
    // （换一个工作区 / 退出），绝不悄悄落到默认工作区。
    let boot = startup::bootstrap_or_recover();
    let workspace = boot.info.clone();
    let app_dir = boot.app_dir.clone();
    let watch_dir = std::path::PathBuf::from(&workspace.sql_dir);
    let projects_dir = std::path::PathBuf::from(&workspace.projects_dir);
    let datasets_dir = std::path::PathBuf::from(&workspace.datasets_dir);
    // 项目目录改成 `<名字>--<id8>`（老工作区是裸 UUID；幂等）。
    {
        let rows: Vec<(String, String)> = (|| -> Result<Vec<(String, String)>, rusqlite::Error> {
            let mut stmt = boot.conn.prepare("SELECT id, name FROM projects;")?;
            let mapped = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
            mapped.collect()
        })()
        .unwrap_or_else(|e| {
            tracing::warn!(error = %e, "project list unreadable — directory naming skipped");
            Vec::new()
        });
        if let Err(e) = services::project_paths::ensure_named_dirs(&projects_dir, &rows) {
            tracing::warn!(error = %e, "project dir naming skipped");
        }
        if let Err(e) = services::project_paths::sweep_workspace_litter(&projects_dir) {
            tracing::warn!(error = %e, "workspace litter sweep skipped");
        }
    }
    // P2：老库里的页面导出成 `.page.json`（只做一次，标记存在工作区库里）。
    // 失败**不阻断启动**：导出是幂等的（没写标记下次重来），页面仍留在老库里；
    // 自检（`workspace_health`）会把"文件数与索引对不上"如实报出来。
    if let Err(e) = services::page_store::ensure_legacy_exported(&boot.conn, &projects_dir) {
        tracing::error!(error = %e, "legacy page export failed — will retry next start");
    }
    // P4：老库里的对话导出成 `sessions/` 下的文件（只做一次）。
    if let Err(e) = services::agent_session::ensure_legacy_exported(
        &boot.conn,
        std::path::Path::new(&workspace.root),
    ) {
        tracing::error!(error = %e, "legacy session export failed — will retry next start");
    }
    // P4 v2：老的两文件（session.json + messages.jsonl）合成一个只追加日志。
    if let Err(e) =
        services::session_store::migrate_v1_files(&boot.conn, std::path::Path::new(&workspace.root))
    {
        tracing::error!(error = %e, "session log migration failed — will retry next start");
    }
    if let Err(e) =
        services::session_store::normalize_file_names(std::path::Path::new(&workspace.root))
    {
        tracing::warn!(error = %e, "session file naming skipped");
    }
    // P3a：数据集元数据镜像到 `dataset.json` / `version.json`；DB 空时按文件重建索引。
    if let Err(e) = services::dataset_store::ensure_files(&boot.conn, &datasets_dir) {
        tracing::error!(error = %e, "dataset metadata sync failed — will retry on next write");
    }
    // 启动快照（Step 03）：清单 + `workspace.db`（VACUUM INTO），保留最近 7 份。
    // 失败只记日志 —— 备份是保险，不该把应用卡在启动。
    {
        let workspace_root = std::path::Path::new(&workspace.root);
        if let Err(e) = services::workspace_backup::snapshot_on_start(
            &boot.conn,
            workspace_root,
            &workspace_root.join("eidon.workspace.json"),
        ) {
            tracing::warn!(error = %e, "startup snapshot failed");
        }
    }

    let conn = boot.conn;
    let global_conn = boot.global;
    // 内部版的托管 AI 端点（Coding Plan）：内核不种端点，插件在这里幂等种下（OS-04）。
    #[cfg(eidon_internal)]
    if let Err(e) = internal::seed(&global_conn) {
        tracing::warn!(error = %e, "seeding internal AI endpoint failed");
    }
    // `app_dir` 就是 `workspace::app_data_dir()` 的结果（bootstrap 已经确认可写）。
    let secrets_path = app_dir.join("secrets.dat");
    services::keychain::init(secrets_path);
    // 内部版：老格式 secrets.dat 的解密器（钥匙不在内核里）。
    #[cfg(eidon_internal)]
    internal::install_legacy_secrets();

    // Recover jobs that were running when the app was last killed.
    if let Err(e) = services::import_job::recover_stale_jobs(&conn) {
        tracing::warn!(?e, "failed to recover stale import jobs");
    }

    tauri::Builder::default()
        // 单实例：第二个进程只负责把已有窗口拉到前面，不再开第二份库 / 两份进程写同一个工作区。
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage({
            let state = AppState::new(conn, global_conn, workspace, app_dir.clone());
            // 内核自己的两种查询来源（数据库 / MCP，OS-04b）：与插件走同一张表。
            services::data_connection::origin::register(&state.sources)
                .expect("register core query sources");
            // 内部连接器的来源与模型提供方（OS-05）。重名是编程错误。
            #[cfg(eidon_internal)]
            internal::register(&state).expect("register internal connectors");
            state
        })
        .setup(move |app| {
            // 监听 SQL 目录的文件系统变化，推送 `sql-tree-changed` 事件给前端，
            // 让文件树在外部改动（外部编辑器保存等）后自动刷新。
            let handle = app.handle().clone();
            std::thread::spawn(move || watch_sql_dir(watch_dir, handle));
            // 页面文件被外部编辑器改过 / 新增 / 删除：推一条事件，前端刷新产物列表。
            let pages_handle = app.handle().clone();
            let pages_dir = projects_dir.clone();
            std::thread::spawn(move || watch_pages_dir(pages_dir, pages_handle));
            // HTTP API 的浏览器登录（S6）：会话存储的位置；登录过的连接静默恢复会话。
            services::browser_session::init(app.handle().clone(), &app_dir);
            commands::data_connection::restore_browser_sessions(
                app.handle().clone(),
                &app.state::<AppState>(),
            );
            Ok(())
        })
        .invoke_handler(with_plugin_commands(tauri::generate_handler![
            health_check,
            ai_proxy_stream,
            cancel_ai_proxy,
            agent_sessions_list,
            agent_session_load,
            agent_session_save,
            agent_session_update_settings,
            agent_session_rename,
            agent_session_delete,
            agent_session_fork,
            agent_session_set_pinned,
            agent_session_set_archived,
            agent_session_reveal,
            agent_session_set_goal,
            agent_memory_list,
            agent_memory_add,
            agent_memory_remove,
            agent_memory_update,
            ai_endpoints_list,
            ai_endpoint_save,
            ai_endpoint_delete,
            ai_endpoint_models,
            ai_endpoint_test,
            ai_endpoint_quota,
            secret_storage_status,
            local_profile_get,
            local_profile_set,
            data_connections_list,
            data_connection_save,
            data_connection_delete,
            data_connection_test,
            data_connection_authorize,
            data_connection_login,
            data_connection_login_cancel,
            data_connection_logout,
            data_connection_preview,
            data_connection_fetch,
            data_connection_cancel_fetch,
            icon_pick_image,
            icon_set,
            agent_run_record,
            agent_runs_list,
            agent_token_activity,
            sidebar_prefs_get,
            sidebar_prefs_set,
            workspace_current,
            workspace_recent,
            workspace_health,
            workspace_preflight,
            workspace_open,
            workspace_create,
            workspace_rename,
            workspace_repair,
            workspace_forget,
            workspace_reveal,
            trash_list,
            trash_restore,
            trash_purge,
            trash_empty,
            create_project,
            export_project,
            import_project,
            list_projects,
            open_project,
            rename_project,
            delete_project,
            create_page,
            list_pages,
            rename_page,
            delete_page,
            page_reveal,
            get_page_layout,
            save_page_layout,
            import_page_image,
            read_page_asset,
            create_dataset,
            list_datasets,
            create_workspace_dataset,
            create_composite_dataset,
            add_project_dataset_link,
            remove_project_dataset_link,
            list_all_datasets,
            dataset_usage,
            archive_dataset,
            rename_dataset,
            delete_dataset,
            get_dataset,
            get_dataset_source_detail,
            create_dataset_version,
            delete_creating_version,
            delete_dataset_without_versions,
            list_dataset_versions,
            list_version_fields,
            rename_dataset_field,
            set_dataset_field_dtype,
            set_dataset_field_visible,
            set_dataset_field_semantic_role,
            set_dataset_field_display_format,
            set_dataset_field_display_layout,
            set_dataset_field_null_display,
            set_dataset_field_text_display,
            set_dataset_field_display_config,
            start_import_job,
            cancel_import_job,
            list_import_jobs,
            get_import_job,
            list_project_import_jobs,
            list_models,
            model_output_origins,
            resolve_output_displays,
            save_model,
            delete_model,
            run_model,
            list_all_import_jobs,
            pick_import_file,
            import_file_metadata,
            preview_import_file,
            profile_version,
            start_file_import,
            preview_version_data,
            run_sql_analysis,
            run_chart_query,
            compile_query_sql,
            update_sql_analysis_chart,
            project_sql,
            save_sql_analysis_chart,
            xlsx_sheets,
            preview_paste_text,
            preview_fields,
            start_paste_import,
            save_import_config,
            get_import_config,
            validate_field_dtype,
            get_sql_root,
            list_sql_tree,
            read_sql_file,
            write_sql_file,
            create_sql_folder,
            move_sql_file,
            delete_sql_node,
            delete_sql_folder_move_files_up,
            write_text_file,
        ]))
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// 内核的命令表外面再套一层插件的（OS-05）：插件的命令名由插件自己列（`internal::COMMANDS`），
/// 内核这里不认识任何一条。公开版没有插件，原样就是内核那份。
fn with_plugin_commands(
    core: impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static {
    move |invoke| {
        #[cfg(eidon_internal)]
        if internal::COMMANDS.contains(&invoke.message.command()) {
            return (internal::invoke_handler())(invoke);
        }
        core(invoke)
    }
}

/// 监听工作区 `projects/`：只关心 `.page.json` 的变化（assets / project.json 的写入
/// 不该让产物列表重拉），250ms 内合并成一次事件。
fn watch_pages_dir(dir: std::path::PathBuf, handle: tauri::AppHandle) {
    use notify::{RecommendedWatcher, RecursiveMode, Watcher};

    let (tx, rx) = std::sync::mpsc::channel();
    let mut watcher = match RecommendedWatcher::new(tx, notify::Config::default()) {
        Ok(w) => w,
        Err(e) => {
            tracing::warn!(?e, "pages watcher: failed to create watcher");
            return;
        }
    };
    if let Err(e) = watcher.watch(&dir, RecursiveMode::Recursive) {
        tracing::warn!(?e, "pages watcher: failed to watch dir");
        return;
    }
    let mut last_emit: Option<std::time::Instant> = None;
    for event in rx.into_iter().flatten() {
        let touched = event.paths.iter().any(|p| {
            p.to_string_lossy()
                .ends_with(crate::domain::page_file::FILE_EXTENSION)
        });
        if !touched {
            continue;
        }
        if last_emit.is_some_and(|t| t.elapsed() < std::time::Duration::from_millis(250)) {
            continue;
        }
        last_emit = Some(std::time::Instant::now());
        let _ = handle.emit("pages-changed", ());
    }
}

/// Watch the SQL directory and emit `sql-tree-changed` whenever a `.sql` file
/// or subfolder changes, so the frontend file tree can refresh on external edits.
fn watch_sql_dir(dir: std::path::PathBuf, handle: tauri::AppHandle) {
    use notify::{RecommendedWatcher, RecursiveMode, Watcher};

    let (tx, rx) = std::sync::mpsc::channel();
    let mut watcher = match RecommendedWatcher::new(tx, notify::Config::default()) {
        Ok(w) => w,
        Err(e) => {
            tracing::warn!(?e, "sql watcher: failed to create watcher");
            return;
        }
    };
    if let Err(e) = watcher.watch(&dir, RecursiveMode::Recursive) {
        tracing::warn!(?e, "sql watcher: failed to watch dir");
        return;
    }
    for _event in rx {
        let _ = handle.emit("sql-tree-changed", ());
    }
}

fn init_tracing() {
    use tracing_subscriber::{fmt, EnvFilter};

    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));

    fmt()
        .with_env_filter(filter)
        .with_target(true)
        .with_thread_ids(false)
        .init();
}

pub mod util {
    pub fn clamp(value: f64, min: f64, max: f64) -> f64 {
        value.max(min).min(max)
    }
}

#[cfg(test)]
mod tests {
    use super::util::clamp;

    #[test]
    fn clamp_within_range() {
        assert_eq!(clamp(5.0, 0.0, 10.0), 5.0);
    }

    #[test]
    fn clamp_below_min() {
        assert_eq!(clamp(-1.0, 0.0, 10.0), 0.0);
    }

    #[test]
    fn clamp_above_max() {
        assert_eq!(clamp(11.0, 0.0, 10.0), 10.0);
    }
}
