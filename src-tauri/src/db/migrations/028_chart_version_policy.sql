-- 图表的版本策略：跟随数据集最新版本（latest）还是钉在保存时那个版本（pinned）。
--
-- 为什么要有这一条：数据集"刷新"会产生新版本（旧版本不可变、也不会消失）。一个看板
-- 图表通常希望跟着最新数据走（latest），而一份已核对过的分析报告常常要钉住口径
-- （pinned）。两者都要支持，所以策略是**图表自己的属性**，不是全局开关。
--
-- 注意：`query_plans.plan_json` 里始终是**具体版本 id**（执行层不接受 latest 这种
-- 模糊目标）；latest 的解析发生在打开/运行前一刻，解析后仍要过一遍校验——字段可能
-- 已经变了，那时要给用户逐项说明，而不是拿旧计划去查新数据。
ALTER TABLE chart_specs ADD COLUMN version_policy TEXT NOT NULL DEFAULT 'pinned';
