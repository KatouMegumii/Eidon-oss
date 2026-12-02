-- 模型（Model）= 一段可保存、可命名、可重跑、可血缘的「加工定义」（手册 §4A G1）。
--
-- 为什么单独一张表，而不是复用 query_plans：两者回答的问题不同。
--   * `query_plans` 回答「**看什么**」——一次分析的取数定义，产物是一屏结果；
--   * `models` 回答「**怎么加工**」——一次变换，产物是**新的 DatasetVersion**（可被分析、
--     被下游模型引用）。
-- 混在一张表里会让"分析用的查询"和"要物化的加工"共享一列 produced_version_id，
-- 语义立刻含糊（哪些查询会改数据？）。
--
-- `definition_json` 存原样的定义（`{kind, plan|sql}`），理由与 query_plans 相同：
-- 结构会演进，拆列意味着每次演进都要迁移；读回来一律重新过校验器。
--
-- `source_version_ids` 存 JSON 数组（血缘）：物化产物要能回答"我是从哪些版本算出来的"。
-- 它同时是 SQL 定义的**可引用表清单**——SQL 里的 `v1`/`v2` 就按这个顺序注册成视图。
CREATE TABLE IF NOT EXISTS models (
    id                  TEXT PRIMARY KEY,
    dataset_id          TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    name                TEXT NOT NULL,
    kind                TEXT NOT NULL,
    definition_json     TEXT NOT NULL,
    source_version_ids  TEXT NOT NULL DEFAULT '[]',
    -- 最近一次运行物化出来的版本（没跑过/失败为 NULL，不写假值）。
    produced_version_id TEXT REFERENCES dataset_versions(id) ON DELETE SET NULL,
    last_run_status     TEXT,
    last_run_error      TEXT,
    last_run_at         TEXT,
    created_at          TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 同一个数据集里模型名唯一：名字是用户找它的方式，重名等于没有名字。
CREATE UNIQUE INDEX IF NOT EXISTS idx_models_dataset_name ON models(dataset_id, name);

CREATE INDEX IF NOT EXISTS idx_models_dataset ON models(dataset_id);
CREATE INDEX IF NOT EXISTS idx_models_produced ON models(produced_version_id);
