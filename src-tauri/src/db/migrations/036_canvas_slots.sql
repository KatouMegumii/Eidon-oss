-- 页面栅格从"自由画布"改成 **槽位网格**（P6 第三刀，用户 2026-09-23 定案）。
--
-- 组件不再有像素坐标，只有 (列, 跨列, 行, 跨行)：
--   横向 = 页面切 `columns` 列的槽位（同 Grafana / Metabase / Superset）；
--   纵向 = 行单位（行高 16px，见前端 `ROW_UNIT`），松手后由前端 compaction 向上贴紧。
-- 于是"位置"这件事从"我把它放在第 743 像素"变成"它占第 3–6 列、第 2–4 行"。
--
-- 为什么把 x/y/w/h 一次换算完就**删列**而不是并存：两套坐标同时存在必然出现
-- "谁是权威"的歧义，而这种歧义最后都会变成"某个角落的组件位置对不上"。
-- 换算按各页自己的栅格算（列距 = 单列宽 + 列间距），行 = y / 16。
--
-- 页面也不再是"固定尺寸的板"：宽度 = 容器宽度、高度 = 内容高度，所以
-- width / height / grid（旧的行步长）/ guides_json（手动参考线，槽位已经对齐）一起退场。

ALTER TABLE canvas_nodes ADD COLUMN col INTEGER NOT NULL DEFAULT 0;
ALTER TABLE canvas_nodes ADD COLUMN col_span INTEGER NOT NULL DEFAULT 1;
ALTER TABLE canvas_nodes ADD COLUMN row INTEGER NOT NULL DEFAULT 0;
ALTER TABLE canvas_nodes ADD COLUMN row_span INTEGER NOT NULL DEFAULT 1;

-- px → 槽位。(columns < 2) 的历史页（曾经可以"关掉栅格"）按 12 列算，
-- 免得除零把换算写成 NULL。
UPDATE canvas_nodes AS n
SET col = MAX(0, CAST(ROUND((n.x - p.page_margin) / p.pitch) AS INTEGER)),
    col_span = MAX(1, CAST(ROUND((n.w + p.gutter) / p.pitch) AS INTEGER)),
    row = MAX(0, CAST(ROUND((n.y - p.page_margin) / 16.0) AS INTEGER)),
    row_span = MAX(1, CAST(ROUND(n.h / 16.0) AS INTEGER))
FROM (
    SELECT id,
           page_margin,
           gutter,
           CASE WHEN columns < 2 THEN 12 ELSE columns END AS columns,
           ((width - 2 * page_margin
             - (CASE WHEN columns < 2 THEN 12 ELSE columns END - 1) * gutter) * 1.0
             / CASE WHEN columns < 2 THEN 12 ELSE columns END) + gutter AS pitch
    FROM canvas_pages
) AS p
WHERE p.id = n.page_id;

-- 夹进栅格：先夹 col（用当期值），再夹 col_span（此时 col 已是最终值）
UPDATE canvas_nodes AS n
SET col = p.columns - 1
FROM canvas_pages AS p
WHERE p.id = n.page_id AND n.col > p.columns - 1;

UPDATE canvas_nodes AS n
SET col_span = p.columns - n.col
FROM canvas_pages AS p
WHERE p.id = n.page_id AND n.col_span > p.columns - n.col;

-- 索引先删（z 要退场），换成一页按行、列读回来的索引
DROP INDEX IF EXISTS idx_canvas_nodes_page;

ALTER TABLE canvas_nodes DROP COLUMN x;
ALTER TABLE canvas_nodes DROP COLUMN y;
ALTER TABLE canvas_nodes DROP COLUMN w;
ALTER TABLE canvas_nodes DROP COLUMN h;
ALTER TABLE canvas_nodes DROP COLUMN z;

CREATE INDEX IF NOT EXISTS idx_canvas_nodes_page ON canvas_nodes(page_id, row, col);

UPDATE canvas_pages SET columns = 12 WHERE columns < 2;

ALTER TABLE canvas_pages DROP COLUMN width;
ALTER TABLE canvas_pages DROP COLUMN height;
ALTER TABLE canvas_pages DROP COLUMN grid;
ALTER TABLE canvas_pages DROP COLUMN guides_json;
