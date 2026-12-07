use crate::error::AppError;
use rusqlite::Connection;

/// A single versioned migration.
struct Migration {
    version: u32,
    sql: &'static str,
}

/// All migrations in ascending version order.
/// Adding a new migration: append — never edit existing entries.
const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        sql: include_str!("migrations/001_initial.sql"),
    },
    Migration {
        version: 2,
        sql: include_str!("migrations/002_project_lifecycle.sql"),
    },
    Migration {
        version: 3,
        sql: include_str!("migrations/003_datasets.sql"),
    },
    Migration {
        version: 4,
        sql: include_str!("migrations/004_import_jobs.sql"),
    },
    Migration {
        version: 5,
        sql: include_str!("migrations/005_dataset_fields.sql"),
    },
    Migration {
        version: 6,
        sql: include_str!("migrations/006_import_config.sql"),
    },
    Migration {
        version: 7,
        sql: include_str!("migrations/007_workspace_datasets.sql"),
    },
    Migration {
        version: 8,
        sql: include_str!("migrations/008_dataset_fields_visible.sql"),
    },
    Migration {
        version: 9,
        sql: include_str!("migrations/009_normalize_dtype_names.sql"),
    },
    Migration {
        version: 10,
        sql: include_str!("migrations/010_dataset_fields_display_format.sql"),
    },
    Migration {
        version: 11,
        sql: include_str!("migrations/011_dataset_fields_display_params.sql"),
    },
    Migration {
        version: 12,
        sql: include_str!("migrations/012_dataset_fields_null_display.sql"),
    },
    Migration {
        version: 13,
        sql: include_str!("migrations/013_dataset_fields_display_layout.sql"),
    },
    Migration {
        version: 14,
        sql: include_str!("migrations/014_dataset_fields_text_display.sql"),
    },
    Migration {
        version: 15,
        sql: include_str!("migrations/015_dataset_fields_extended_display.sql"),
    },
    Migration {
        version: 16,
        sql: include_str!("migrations/016_dataset_fields_display_as_text.sql"),
    },
    Migration {
        version: 17,
        sql: include_str!("migrations/017_dataset_fields_blank_null_display.sql"),
    },
    Migration {
        version: 18,
        sql: include_str!("migrations/018_dataset_source_details.sql"),
    },
    Migration {
        version: 19,
        sql: include_str!("migrations/019_version_num_on_success.sql"),
    },
    Migration {
        version: 20,
        sql: include_str!("migrations/020_dataset_fields_vertical_align.sql"),
    },
    Migration {
        version: 21,
        sql: include_str!("migrations/021_connections.sql"),
    },
    Migration {
        version: 22,
        sql: include_str!("migrations/022_ai_session_snapshot.sql"),
    },
    Migration {
        // 注意：**不要**用 23。23 曾被另一支功能（`023_account_sessions_email.sql`，
        // 已 revert）应用过：`_schema_versions` 里留下 23 之后，本文件里的 023 会被
        // 当成「已应用」直接跳过，列永远建不出来（真实踩到过）。迁移号一旦发布/应用
        // 过就不能回收，revert 也要在原编号留下占位。
        version: 24,
        sql: include_str!("migrations/024_plugin_source_detail.sql"),
    },
    Migration {
        // 25 = P4 的「源端截断」事实随来源快照一起落库（P5 quality 标记的一部分）。
        version: 25,
        sql: include_str!("migrations/025_plugin_source_truncated.sql"),
    },
    Migration {
        // 26/27 = P5 的持久化：查询计划与图表规格（只存 ChartSpec，不存渲染产物）。
        version: 26,
        sql: include_str!("migrations/026_query_plans.sql"),
    },
    Migration {
        version: 27,
        sql: include_str!("migrations/027_chart_specs.sql"),
    },
    Migration {
        // 28 = 图表的版本策略（跟随最新 / 钉住版本）。
        version: 28,
        sql: include_str!("migrations/028_chart_version_policy.sql"),
    },
    Migration {
        // 29 = 把 query_plans 泛化为「查询定义」：可视化计划 / 手写只读 SQL。
        version: 29,
        sql: include_str!("migrations/029_analysis_sql_definitions.sql"),
    },
    Migration {
        // 30 = 模型（Model）：可保存/可重跑/可血缘的加工定义，产物是新 DatasetVersion（§4A G1）。
        version: 30,
        sql: include_str!("migrations/030_models.sql"),
    },
    Migration {
        // 31 = 来源别名：SQL 里的表名由顺序生成的 v1/v2 改成用户可命名（§4A）。
        version: 31,
        sql: include_str!("migrations/031_model_source_aliases.sql"),
    },
    Migration {
        // 32 = 删掉没人用的 `connection_checks` 表（021 建的，`record_check` 从无调用方）。
        version: 32,
        sql: include_str!("migrations/032_drop_connection_checks.sql"),
    },
    Migration {
        // 33 = 页面（P6 第一刀）：只有"身份"这几列；画布节点/分析组件那一刀再加。
        version: 33,
        sql: include_str!("migrations/033_canvas_pages.sql"),
    },
    Migration {
        // 34 = 页面上的组件（P6 第二刀）：canvas_nodes + 板的尺寸/背景/网格/参考线。
        version: 34,
        sql: include_str!("migrations/034_canvas_nodes.sql"),
    },
    Migration {
        // 35 = 看板式栅格：列数 / 页边距 / 列间距（组件按列对齐）。
        version: 35,
        sql: include_str!("migrations/035_canvas_layout_grid.sql"),
    },
    Migration {
        // 36 = 槽位网格：组件 x/y/w/h（px）→ col/col_span/row/row_span；
        //      页面 width/height/grid/guides 与组件的 z 一起退场。
        version: 36,
        sql: include_str!("migrations/036_canvas_slots.sql"),
    },
    Migration {
        // 37 = 回到**像素坐标**（固定尺寸画布 1200×840）+ 设计稿的整套画布配置
        //      （layout / 网格显示与画法 / 吸附 / 参考线 / 标尺 / 行高）与组件的
        //      隐藏、锁定、图层顺序（ord）；槽位（col/col_span/row/row_span）换算后删掉。
        version: 37,
        sql: include_str!("migrations/037_canvas_pixels.sql"),
    },
    Migration {
        // 38 = **用户参考线**随页面一起存（一列 JSON 数组）。上一版它是前端 localStorage
        //      的权宜之计；用户 2026-10-13 点头做迁移，参考线从此是页面内容。
        version: 38,
        sql: include_str!("migrations/038_canvas_user_guides.sql"),
    },
    Migration {
        // 39 = **组合**（`group_id` 一列 parent 指针 + 组合自己也是一枚 `kind='group'` 的
        //      节点）与**节点名字**（`name`，图层树 / 右栏标题显示，可点击改名）。
        //      2026-10-13 用户："之前的组合，不是留空了吗，补全功能" +
        //      "顺便改一下现在组件的命名逻辑，用类型+n 命名……然后可以点击…改名"。
        version: 39,
        sql: include_str!("migrations/039_canvas_node_groups.sql"),
    },
    Migration {
        version: 40,
        sql: include_str!("migrations/040_page_margins.sql"),
    },
    Migration {
        version: 41,
        sql: include_str!("migrations/041_canvas_node_fill.sql"),
    },
    Migration {
        version: 42,
        sql: include_str!("migrations/042_agent_sessions.sql"),
    },
    Migration {
        version: 43,
        sql: include_str!("migrations/043_agent_session_run.sql"),
    },
    Migration {
        version: 44,
        sql: include_str!("migrations/044_agent_runs.sql"),
    },
    Migration {
        version: 45,
        sql: include_str!("migrations/045_ai_endpoints.sql"),
    },
    Migration {
        version: 46,
        sql: include_str!("migrations/046_agent_session_project.sql"),
    },
    Migration {
        version: 47,
        sql: include_str!("migrations/047_agent_session_model.sql"),
    },
    Migration {
        version: 48,
        sql: include_str!("migrations/048_agent_session_context.sql"),
    },
    Migration {
        version: 49,
        sql: include_str!("migrations/049_agent_session_pinned_archived.sql"),
    },
    Migration {
        version: 50,
        sql: include_str!("migrations/050_agent_memories.sql"),
    },
    Migration {
        version: 51,
        sql: include_str!("migrations/051_agent_session_goal.sql"),
    },
    Migration {
        version: 52,
        sql: include_str!("migrations/052_agent_memory_source.sql"),
    },
    Migration {
        // P2：页面落成文件之后的可重建索引（文件才是真相）。
        version: 53,
        sql: include_str!("migrations/053_page_index.sql"),
    },
    Migration {
        version: 54,
        sql: include_str!("migrations/054_session_index.sql"),
    },
    Migration {
        version: 55,
        sql: include_str!("migrations/055_dataset_fields_semantic_role.sql"),
    },
    Migration {
        // OS-04：端点带协议（Anthropic / OpenAI 兼容）。全局库也跑（端点在 app.db）。
        version: 56,
        sql: include_str!("migrations/056_ai_endpoint_protocol.sql"),
    },
    Migration {
        // OS-04b：数据连接（PostgreSQL / MySQL / SQLite / MCP）。只进全局库。
        version: 57,
        sql: include_str!("migrations/057_data_connections.sql"),
    },
    Migration {
        // OS-04c：端点的凭据来源（模型提供方插件）。全局库也跑。
        version: 58,
        sql: include_str!("migrations/058_ai_endpoint_provider.sql"),
    },
    Migration {
        version: 59,
        sql: include_str!("migrations/059_local_profile.sql"),
    },
    Migration {
        // S3：连接与端点的图标。全局库也跑。
        version: 60,
        sql: include_str!("migrations/060_icons.sql"),
    },
];

/// 已声明的迁移版本号（升序），供测试校验编号单调递增。
pub fn versions() -> Vec<u32> {
    MIGRATIONS.iter().map(|m| m.version).collect()
}

/// Create the schema-version tracking table if absent.
fn ensure_schema_versions(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS _schema_versions (
            version  INTEGER PRIMARY KEY,
            applied_at TEXT NOT NULL DEFAULT (datetime('now'))
        );",
    )?;
    Ok(())
}

/// 已应用过的版本号（**不是** MAX）：全局库的版本号是稀疏的（21/22/32/45），
/// 用 MAX 会把「编号比最大值小的新迁移」永远跳过（例如给已有 app.db 补 32）。
fn applied_versions(conn: &Connection) -> Result<Vec<u32>, AppError> {
    let mut stmt = conn.prepare("SELECT version FROM _schema_versions;")?;
    let rows = stmt.query_map([], |r| r.get::<_, u32>(0))?;
    rows.collect::<Result<Vec<u32>, _>>()
        .map_err(AppError::from)
}

/// Run all pending migrations inside a single transaction.
/// Any failure rolls back and returns `AppError::Migration`, which the
/// caller must treat as fatal (the app must not enter a writable state).
pub fn run(conn: &mut Connection) -> Result<(), AppError> {
    run_selected(conn, None)
}

/// 全局库（`<app_data>/Eidon/app.db`）只跑这几条迁移。
///
/// 它们建的是**跨工作区**的表：`connections` / `account_sessions`（插件的身份会话）、
/// `ai_session_snapshot`、`ai_endpoints`（56 加协议列、58 加提供方列）、`data_connections`（57）、`local_profile`（59，本机资料）；32 是 21 建出来的死表（`connection_checks`）的清理。
///
/// 1 号故意不在列表里：它建的是项目 / 数据集 / `app_settings` —— 侧栏偏好虽然存进
/// `app_settings`，但它引用的全是项目与会话 id，属于**工作区自己的视图状态**，
/// 所以留在工作区库。这里不为它建一张永远空着的表。
const GLOBAL_VERSIONS: &[u32] = &[21, 22, 32, 45, 56, 57, 58, 59, 60];

pub fn run_global(conn: &mut Connection) -> Result<(), AppError> {
    run_selected(conn, Some(GLOBAL_VERSIONS))
}

fn run_selected(conn: &mut Connection, only: Option<&[u32]>) -> Result<(), AppError> {
    ensure_schema_versions(conn)?;
    let applied = applied_versions(conn)?;

    let pending: Vec<&Migration> = MIGRATIONS
        .iter()
        .filter(|m| !applied.contains(&m.version))
        .filter(|m| only.is_none_or(|versions| versions.contains(&m.version)))
        .collect();

    if pending.is_empty() {
        return Ok(());
    }

    let tx = conn
        .transaction()
        .map_err(|e| AppError::Migration(format!("begin transaction: {e}")))?;

    for m in &pending {
        tracing::info!(version = m.version, "applying migration");
        tx.execute_batch(m.sql)
            .map_err(|e| AppError::Migration(format!("migration {}: {e}", m.version)))?;
        tx.execute(
            "INSERT INTO _schema_versions (version) VALUES (?1);",
            [m.version],
        )
        .map_err(|e| AppError::Migration(format!("record migration {}: {e}", m.version)))?;

        // Post-migration integrity checks (fatal on failure → rollback).
        if m.version == 7 {
            check_migration_007(&tx)?;
        }
    }

    tx.commit()
        .map_err(|e| AppError::Migration(format!("commit: {e}")))?;

    tracing::info!(applied = pending.len(), "migrations complete");
    Ok(())
}

/// Migration 007 made datasets workspace-owned. Every dataset must have an
/// owning project to backfill a link; an orphan (project deleted out of
/// band) would be silently unlinked, so fail the migration instead.
fn check_migration_007(conn: &Connection) -> Result<(), AppError> {
    let orphan: i64 = conn.query_row(
        "SELECT COUNT(*) FROM datasets d
         WHERE NOT EXISTS (
            SELECT 1 FROM project_dataset_links l WHERE l.dataset_id = d.id
         );",
        [],
        |r| r.get(0),
    )?;
    if orphan > 0 {
        return Err(AppError::Migration(format!(
            "migration 007: {orphan} dataset(s) have no owning project — cannot backfill links"
        )));
    }
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use rusqlite::Connection;

    /// Return a fresh in-memory connection with connection-level PRAGMAs applied
    /// and all migrations run. Used by repo and service tests.
    pub fn in_memory() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        // Apply the same connection config as db::open so FK constraints work.
        conn.execute_batch(
            "PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;",
        )
        .expect("configure in-memory db");
        conn
    }

    #[test]
    fn migrations_run_on_fresh_db() {
        let mut conn = in_memory();
        run(&mut conn).expect("migrations should succeed");
        let applied = applied_versions(&conn).unwrap();
        assert_eq!(
            applied.iter().max().copied(),
            MIGRATIONS.last().map(|m| m.version)
        );
    }

    #[test]
    fn migrations_are_idempotent() {
        let mut conn = in_memory();
        run(&mut conn).expect("first run");
        run(&mut conn).expect("second run — must not error");
    }

    #[test]
    fn schema_versions_table_exists() {
        let mut conn = in_memory();
        run(&mut conn).unwrap();
        let count: u32 = conn
            .query_row("SELECT COUNT(*) FROM _schema_versions;", [], |r| r.get(0))
            .unwrap();
        assert!(count >= 1);
    }

    /// 迁移 036 把**像素坐标**换算成**槽位**（用户老页面的位置必须原样活下来）。
    /// 折算按各页自己的栅格算：colWidth = (width − 2×页边距 − (列数−1)×列间距) / 列数。
    #[test]
    fn migration_036_converts_pixel_nodes_into_slots() {
        let conn = in_memory();
        ensure_schema_versions(&conn).expect("tracking table");
        for m in MIGRATIONS.iter().filter(|m| m.version <= 35) {
            conn.execute_batch(m.sql).expect("pre-036 migration");
            conn.execute(
                "INSERT INTO _schema_versions (version) VALUES (?1);",
                [m.version],
            )
            .unwrap();
        }

        // 一页 1280 宽 / 12 列 / 页边距 24 / 列间距 16 → 单列宽 88、列距 104
        conn.execute_batch(
            "INSERT INTO projects (id, name, description) VALUES ('p1', 'P', '');
             INSERT INTO canvas_pages (id, project_id, name, width, height, background, grid, guides_json, columns, page_margin, gutter)
             VALUES ('pg1', 'p1', '看板', 1280, 800, 'white', 8, '[{\"axis\":\"v\",\"pos\":640}]', 12, 24, 16);
             INSERT INTO canvas_pages (id, project_id, name, columns) VALUES ('pg0', 'p1', '旧页（栅格关）', 0);
             INSERT INTO canvas_nodes (id, page_id, kind, props_json, x, y, w, h, z) VALUES
               ('a', 'pg1', 'text',  '{}', 120, 66, 192, 80, 1),
               ('b', 'pg1', 'image', '{}', 1216, 0, 200, 20, 2),
               ('c', 'pg1', 'divider', '{}', -50, -30, 100, 16, 3);",
        )
        .unwrap();

        for m in MIGRATIONS.iter().filter(|m| m.version == 36) {
            conn.execute_batch(m.sql).expect("migration 036");
            conn.execute(
                "INSERT INTO _schema_versions (version) VALUES (?1);",
                [m.version],
            )
            .unwrap();
        }

        let slots = |id: &str| -> (u32, u32, u32, u32) {
            conn.query_row(
                "SELECT col, col_span, row, row_span FROM canvas_nodes WHERE id = ?1;",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap()
        };
        // 120 → 第 1 列；宽 192 = 两列（2×88+16）；66 → 第 3 行；高 80 = 5 行
        assert_eq!(slots("a"), (1, 2, 3, 5));
        // 越出右边界的被夹回栅格内：第 11 列起只有 1 列可占
        assert_eq!(slots("b"), (11, 1, 0, 1));
        // 负坐标夹到 0
        assert_eq!(slots("c"), (0, 1, 0, 1));

        let node_cols: Vec<String> = conn
            .prepare("SELECT name FROM pragma_table_info('canvas_nodes');")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        for gone in ["x", "y", "w", "h", "z"] {
            assert!(
                !node_cols.iter().any(|c| c == gone),
                "canvas_nodes.{gone} 应当已退场"
            );
        }

        let page_cols: Vec<String> = conn
            .prepare("SELECT name FROM pragma_table_info('canvas_pages');")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        for gone in ["width", "height", "grid", "guides_json"] {
            assert!(
                !page_cols.iter().any(|c| c == gone),
                "canvas_pages.{gone} 应当已退场"
            );
        }

        // 曾经"关掉栅格"的页归一成 12 列（槽位模型里没有栅格就没有位置）
        let cols: u32 = conn
            .query_row(
                "SELECT columns FROM canvas_pages WHERE id = 'pg0';",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(cols, 12);
    }

    /// 迁移 037 把**槽位**换算回**像素**（用户老页面的位置必须原样活下来），
    /// 并把图层顺序 `ord` 定成旧模型里 (row, col) 的次序。
    #[test]
    fn migration_037_converts_slot_nodes_back_into_pixels() {
        let conn = in_memory();
        ensure_schema_versions(&conn).expect("tracking table");
        for m in MIGRATIONS.iter().filter(|m| m.version <= 36) {
            conn.execute_batch(m.sql).expect("pre-037 migration");
            conn.execute(
                "INSERT INTO _schema_versions (version) VALUES (?1);",
                [m.version],
            )
            .unwrap();
        }

        // 一页 12 列 / 页边距 24 / 列间距 16，画布宽 = 037 的默认值 1200、行高默认 24：
        //   列宽 = (1200 − 2×24 − 11×16) / 12 = 81.33…；列距 = 97.33…；行距 = 24 + 16 = 40
        conn.execute_batch(
            "INSERT INTO projects (id, name, description) VALUES ('p1', 'P', '');
             INSERT INTO canvas_pages (id, project_id, name, columns, page_margin, gutter)
             VALUES ('pg1', 'p1', '看板', 12, 24, 16);
             INSERT INTO canvas_nodes (id, page_id, kind, props_json, col, col_span, row, row_span) VALUES
               ('b', 'pg1', 'image',   '{}', 11, 1,  0, 1),
               ('c', 'pg1', 'divider', '{}',  0, 12, 2, 2),
               ('a', 'pg1', 'text',    '{}',  1, 2,  3, 5);",
        )
        .unwrap();

        for m in MIGRATIONS.iter().filter(|m| m.version > 36) {
            conn.execute_batch(m.sql).expect("post-037 migration");
            conn.execute(
                "INSERT INTO _schema_versions (version) VALUES (?1);",
                [m.version],
            )
            .unwrap();
        }

        let rect = |id: &str| -> (f64, f64, f64, f64, i64) {
            conn.query_row(
                "SELECT x, y, w, h, ord FROM canvas_nodes WHERE id = ?1;",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .unwrap()
        };
        let close = |a: f64, b: f64| (a - b).abs() < 1e-6;

        // 第 11 列（最后一列）：x = 24 + 11×97.33…，w = 一列宽；形状列最小 → ord 0
        let (x, y, w, h, ord) = rect("b");
        assert!(close(x, 1094.6666666666667), "got x={x}");
        assert!(close(y, 24.0), "got y={y}");
        assert!(close(w, 81.33333333333333), "got w={w}");
        assert!(close(h, 24.0), "got h={h}");
        assert_eq!(ord, 0);

        // 跨满 12 列：宽正好是内容宽（1200 − 2×24 = 1152），高 = 2×40 − 16
        let (x, y, w, h, ord) = rect("c");
        assert!(close(x, 24.0), "got x={x}");
        assert!(close(y, 104.0), "got y={y}");
        assert!(close(w, 1152.0), "got w={w}");
        assert!(close(h, 64.0), "got h={h}");
        assert_eq!(ord, 1);

        // 第 1 列起、跨 2 列：x = 24 + 97.33…，w = 2×81.33… + 16，高 = 5×40 − 16
        let (x, y, w, h, ord) = rect("a");
        assert!(close(x, 121.33333333333333), "got x={x}");
        assert!(close(y, 144.0), "got y={y}");
        assert!(close(w, 178.66666666666666), "got w={w}");
        assert!(close(h, 184.0), "got h={h}");
        assert_eq!(ord, 2);

        // 图层顺序按 ord 稳定读回来（写入顺序是 b/c/a，不是这个次序）
        let mut stmt = conn
            .prepare(
                "SELECT id FROM canvas_nodes WHERE page_id = 'pg1' ORDER BY ord ASC, rowid ASC;",
            )
            .unwrap();
        let order: Vec<String> = stmt
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(order, vec!["b", "c", "a"]);

        let node_cols: Vec<String> = conn
            .prepare("SELECT name FROM pragma_table_info('canvas_nodes');")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        for gone in ["col", "col_span", "row", "row_span"] {
            assert!(
                !node_cols.iter().any(|c| c == gone),
                "canvas_nodes.{gone} 应当已退场"
            );
        }
        for present in ["x", "y", "w", "h", "hidden", "locked", "ord"] {
            assert!(
                node_cols.iter().any(|c| c == present),
                "canvas_nodes.{present} 应当登场"
            );
        }

        // 画布配置的新列都在，且是设计稿那套默认值
        let page: (u32, u32, String, i64, String, u32, i64, i64, i64, u32) = conn
            .query_row(
                "SELECT width, height, layout, grid_visible, grid_style, grid_size,
                        snap, guides, rulers, row_height
                 FROM canvas_pages WHERE id = 'pg1';",
                [],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                        r.get(6)?,
                        r.get(7)?,
                        r.get(8)?,
                        r.get(9)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(
            page,
            (
                1200,
                840,
                "free".to_string(),
                1,
                "dots".to_string(),
                8,
                1,
                1,
                1,
                24
            )
        );
        // 栅格参数原样保留
        let (columns, margin, gutter): (u32, u32, u32) = conn
            .query_row(
                "SELECT columns, page_margin, gutter FROM canvas_pages WHERE id = 'pg1';",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!((columns, margin, gutter), (12, 24, 16));
    }

    /// 迁移 038 给 `canvas_pages` 加一列 `user_guides_json`（用户参考线，JSON 数组），
    /// **老行**（迁移前建的）读回来是空列表，不需要回填。
    #[test]
    fn migration_038_adds_user_guides_defaulting_to_empty() {
        let conn = in_memory();
        ensure_schema_versions(&conn).expect("tracking table");
        for m in MIGRATIONS.iter().filter(|m| m.version <= 37) {
            conn.execute_batch(m.sql).expect("pre-038 migration");
            conn.execute(
                "INSERT INTO _schema_versions (version) VALUES (?1);",
                [m.version],
            )
            .unwrap();
        }

        // 迁移前建的页面：老行没有这一格
        conn.execute_batch(
            "INSERT INTO projects (id, name, description) VALUES ('p1', 'P', '');
             INSERT INTO canvas_pages (id, project_id, name) VALUES ('pg1', 'p1', '看板');",
        )
        .unwrap();

        for m in MIGRATIONS.iter().filter(|m| m.version == 38) {
            conn.execute_batch(m.sql).expect("migration 038");
            conn.execute(
                "INSERT INTO _schema_versions (version) VALUES (?1);",
                [m.version],
            )
            .unwrap();
        }

        let cols: Vec<String> = conn
            .prepare("SELECT name FROM pragma_table_info('canvas_pages');")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert!(
            cols.iter().any(|c| c == "user_guides_json"),
            "canvas_pages.user_guides_json 应当登场"
        );

        // 老行拿到的是默认值 `[]`（= 没有参考线），页面本身原样活着
        let (name, raw): (String, String) = conn
            .query_row(
                "SELECT name, user_guides_json FROM canvas_pages WHERE id = 'pg1';",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(name, "看板");
        assert_eq!(raw, "[]");
        assert_eq!(
            crate::domain::page::parse_guides(&raw),
            Vec::new(),
            "老行的参考线必须是空列表"
        );
    }

    #[test]
    fn migration_007_backfills_links_for_old_project_owned_datasets() {
        // Simulate a database created before migration 007: run migrations up
        // to 006, seed a project + project-owned dataset, then apply 007 and
        // verify the dataset became workspace-owned with a backfilled link.
        let conn = in_memory();
        ensure_schema_versions(&conn).expect("tracking table");

        // Apply only migrations 1..=6 (the pre-007 schema).
        for m in MIGRATIONS.iter().filter(|m| m.version <= 6) {
            conn.execute_batch(m.sql).expect("pre-007 migration");
            conn.execute(
                "INSERT INTO _schema_versions (version) VALUES (?1);",
                [m.version],
            )
            .unwrap();
        }
        // Seed a project + project-owned dataset (as the old schema allowed).
        conn.execute_batch(
            "INSERT INTO projects (id, name, description) VALUES ('proj-1', 'P', '');
             INSERT INTO datasets (id, project_id, name, source_kind)
             VALUES ('ds-1', 'proj-1', 'Old DS', 'file');",
        )
        .unwrap();

        // Now apply migration 007 (and anything after).
        for m in MIGRATIONS.iter().filter(|m| m.version > 6) {
            conn.execute_batch(m.sql).expect("post-007 migration");
            conn.execute(
                "INSERT INTO _schema_versions (version) VALUES (?1);",
                [m.version],
            )
            .unwrap();
        }

        // The dataset no longer has project_id; it is linked to the project.
        let cols: Vec<String> = conn
            .prepare("SELECT name FROM pragma_table_info('datasets');")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert!(
            !cols.iter().any(|c| c == "project_id"),
            "datasets.project_id must be dropped"
        );

        let link_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM project_dataset_links
                 WHERE project_id = 'proj-1' AND dataset_id = 'ds-1';",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(link_count, 1, "old dataset must be linked to its project");

        // Dataset row survived with its id/name/config intact.
        let name: String = conn
            .query_row("SELECT name FROM datasets WHERE id = 'ds-1';", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(name, "Old DS");
    }

    #[test]
    fn migration_007_keeps_versions_fields_jobs_and_config() {
        let conn = in_memory();
        ensure_schema_versions(&conn).expect("tracking table");
        for m in MIGRATIONS.iter().filter(|m| m.version <= 6) {
            conn.execute_batch(m.sql).expect("pre-007");
            conn.execute(
                "INSERT INTO _schema_versions (version) VALUES (?1);",
                [m.version],
            )
            .unwrap();
        }
        conn.execute_batch(
            "INSERT INTO projects (id, name, description) VALUES ('proj-1', 'P', '');
             INSERT INTO datasets (id, project_id, name, source_kind, latest_version_id, import_config_json)
             VALUES ('ds-1', 'proj-1', 'DS', 'file', 'v-1', '{\"sheet_name\":\"S1\"}');
             INSERT INTO dataset_versions (id, dataset_id, version_num, status, row_count, file_path)
             VALUES ('v-1', 'ds-1', 1, 'ready', 10, 'data/versions/v-1/data_v-1.parquet');
             INSERT INTO dataset_fields (id, version_id, name, dtype, ordinal)
             VALUES ('f-1', 'v-1', 'col', 'text', 0);
             INSERT INTO import_jobs (id, dataset_id, version_id, source_kind, status)
             VALUES ('j-1', 'ds-1', 'v-1', 'file', 'completed');",
        )
        .unwrap();

        for m in MIGRATIONS.iter().filter(|m| m.version > 6) {
            conn.execute_batch(m.sql).expect("post-007");
            conn.execute(
                "INSERT INTO _schema_versions (version) VALUES (?1);",
                [m.version],
            )
            .unwrap();
        }

        // Version + fields + jobs + config all survive.
        let version_status: String = conn
            .query_row(
                "SELECT status FROM dataset_versions WHERE id = 'v-1';",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(version_status, "ready");
        let field_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM dataset_fields WHERE version_id = 'v-1';",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(field_count, 1);
        let job_status: String = conn
            .query_row(
                "SELECT status FROM import_jobs WHERE id = 'j-1';",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(job_status, "completed");
        let cfg: String = conn
            .query_row(
                "SELECT import_config_json FROM datasets WHERE id = 'ds-1';",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(cfg, r#"{"sheet_name":"S1"}"#);
        // Latest pointer carried over (code-maintained, no FK).
        let latest: Option<String> = conn
            .query_row(
                "SELECT latest_version_id FROM datasets WHERE id = 'ds-1';",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(latest.as_deref(), Some("v-1"));
    }

    #[test]
    fn migration_007_failure_rolls_back_cleanly() {
        let mut conn = in_memory();
        ensure_schema_versions(&conn).expect("tracking table");
        for m in MIGRATIONS.iter().filter(|m| m.version <= 6) {
            conn.execute_batch(m.sql).expect("pre-007");
            conn.execute(
                "INSERT INTO _schema_versions (version) VALUES (?1);",
                [m.version],
            )
            .unwrap();
        }
        // Simulate a corrupt pre-007 DB: a dataset row whose project_id points
        // at a project that no longer exists. (Inserted with FK off, as a
        // corrupt DB could have — the migration must refuse to half-apply.)
        conn.execute_batch("PRAGMA foreign_keys = OFF;").unwrap();
        conn.execute_batch(
            "INSERT INTO datasets (id, project_id, name, source_kind)
             VALUES ('ds-orphan', 'ghost-project', 'Orphan', 'file');",
        )
        .unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();

        // Running the real runner on this DB must fail at migration 007
        // (orphan dataset → cannot backfill a link) and roll back.
        let result = run(&mut conn);

        assert!(
            result.is_err(),
            "migration 007 must fail on an orphan dataset"
        );
        // The version must not advance past 6 (rolled back).
        let v: u32 = conn
            .query_row(
                "SELECT COALESCE(MAX(version), 0) FROM _schema_versions;",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(v, 6, "version must not advance on failure");
        // Old tables still exist (rollback restored them).
        let has_old: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='datasets';",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(has_old, 1);
        // The snapshot table from 007 is gone (rolled back).
        let has_snap: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='_mig_dataset_project';",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(has_snap, 0);
    }
}
