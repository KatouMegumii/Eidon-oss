-- 一次分析「要查什么」的持久化形态（强类型 QueryPlan）。
--
-- 为什么单独一张表，而不是把 plan 直接塞进 chart_specs：同一个查询可以支撑多个
-- 图表（同一份数据出二维表 + 柱状图），查询本身不该被复制多份；执行记录
-- （query_runs，后续切片）也挂在查询上，而不是挂在某个图上。
--
-- `plan_json` 存 QueryPlan 的原样 JSON（含 version_id）。之所以不拆成列：查询结构
-- 会随 P5/P6 演进（多指标、series 拆分…），拆列意味着每次演进都要迁移；这里要的是
-- 「原样存下来、原样读回去」，由 Rust 侧的校验器保证读回来的东西一定合法。
CREATE TABLE IF NOT EXISTS query_plans (
    id         TEXT PRIMARY KEY,
    version_id TEXT NOT NULL REFERENCES dataset_versions(id) ON DELETE CASCADE,
    plan_json  TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_query_plans_version ON query_plans(version_id);
