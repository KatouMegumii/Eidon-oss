-- 把 `query_plans` 泛化为「查询定义」：既可以是可视化配置（QueryPlan），
-- 也可以是用户手写的只读 SQL。
--
-- 为什么复用同一张表而不是新建 `sql_queries`：图表（chart_specs）挂的是「一次查询」，
-- 而「一次查询」有两种表达方式。分成两张表意味着图表外键、级联删除、列表查询全都要
-- 各写一遍，还会出现「这个图表到底挂在哪张表」的分支。这里把差异收敛到 `kind`
-- 一列上：`plan` 用 `plan_json`，`sql` 用 `sql_text`，执行/重开由 `kind` 决定走哪条路。
--
-- `source_version_ids`：手写 SQL 可以引用多个版本（join 多个数据集），所以血缘不再是
-- 单个 `version_id` 能表达的事实。存 JSON 数组而不是关联表：血缘只需要整体读写
-- （列表页展示、删除版本时的级联检查），不需要按版本反查。
--
-- `version_id` 仍然保留且 NOT NULL：可视化计划永远只有一个版本；SQL 定义这里存
-- **第一个**来源版本（保证外键有效、保证版本被删时定义跟着走），完整来源看
-- `source_version_ids`。
ALTER TABLE query_plans ADD COLUMN kind TEXT NOT NULL DEFAULT 'plan';

-- SQL 定义的正文；可视化计划为 NULL。
ALTER TABLE query_plans ADD COLUMN sql_text TEXT;

-- 该查询引用到的数据集版本 id（JSON 数组），血缘用。
ALTER TABLE query_plans ADD COLUMN source_version_ids TEXT NOT NULL DEFAULT '[]';
