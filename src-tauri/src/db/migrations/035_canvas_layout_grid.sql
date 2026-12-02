-- 看板式栅格（P6 第二刀 · 网格改版）：页面按**列**切，组件按列对齐。
--
-- 为什么不是"文档点阵"（Photoshop 那种格）：这一页是**看板/报表**，主流做法（Grafana 24 列、
-- Metabase 12 列、Superset 行+列）都是列栅格 + 边距 + 列间距，组件对齐到列边界上。
-- 用户 2026-09-23："这个网格，你帮我按看板类来做吧，现在这个感觉不是很可用诶"。
--
-- columns = 0 表示不画栅格（也不按列吸附）；`grid` 仍然保留，含义收窄为**纵向行步长**。
ALTER TABLE canvas_pages ADD COLUMN columns INTEGER NOT NULL DEFAULT 12;
ALTER TABLE canvas_pages ADD COLUMN page_margin INTEGER NOT NULL DEFAULT 24;
ALTER TABLE canvas_pages ADD COLUMN gutter INTEGER NOT NULL DEFAULT 16;
