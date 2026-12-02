-- 图表规格（ChartSpec）的持久化形态。
--
-- 架构红线：**只**存 ChartSpec（图表类型 + 列编码 + 标题），绝不存 ECharts option
-- 或任何渲染产物。渲染永远由前端从 (ChartSpec, QueryData) 现算——这样换图表库、
-- 改配色、修渲染 bug 都不需要动数据，也不会出现"存下来的图"和真实数据不一致。
--
-- `dimension` / `measure` 存的是**输出列名**（plan 的 dimensions / 指标别名），
-- 不是原始字段名；校验时对着 plan 的输出列检查。
CREATE TABLE IF NOT EXISTS chart_specs (
    id         TEXT PRIMARY KEY,
    plan_id    TEXT NOT NULL REFERENCES query_plans(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL,
    title      TEXT NOT NULL,
    dimension  TEXT,
    measure    TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_chart_specs_plan ON chart_specs(plan_id);
