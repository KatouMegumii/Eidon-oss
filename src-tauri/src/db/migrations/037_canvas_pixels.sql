-- 画布回到**像素坐标**，并补上设计稿（DEFAULT_CANVAS）要的那些画布配置
-- （P6 第四刀，用户 2026-09-24 定案）。
--
-- 为什么把 036 的槽位模型翻回来：槽位（col/col_span/row/row_span）能表达的只有
-- "对齐到列、贴紧成行"的看板；设计稿要的是**固定尺寸的一页**（1200×840）上的
-- 自由摆放 —— 有参考线、有标尺、有自由/栅格两种模式、有图层顺序与隐藏/锁定。
-- 这些在槽位模型里没有位置（槽位连"宽 373.33px"这种列宽分数都存不下）。
--
-- 换算方向与 036 相反，公式按各页自己的栅格算（列宽可能是小数，直接写 REAL）：
--   colWidth = (width − 2×页边距 − (列数−1)×列间距) / 列数
--   colPitch = colWidth + 列间距
--   rowPitch = 行高 + 列间距
--   x = 页边距 + col × colPitch          w = col_span × colWidth + (col_span−1) × 列间距
--   y = 页边距 + row × rowPitch          h = row_span × rowPitch − 列间距
-- 越界/负值按 MAX(0, …) 夹，尺寸按 MAX(1, …) 兜底；老页面的位置必须原样活下来。
--
-- `ord`（图层顺序，越大越上）= 旧模型里 (row, col) 的行内序号，保证老页面的
-- 图层顺序稳定且可复现（不是插入顺序）。
--
-- 与 036 一样：两套坐标**不许并存**（并存必然出现"谁是权威"的歧义），
-- 所以 col/col_span/row/row_span 在同一迁移里换算完就删。

ALTER TABLE canvas_pages ADD COLUMN width INTEGER NOT NULL DEFAULT 1200;
ALTER TABLE canvas_pages ADD COLUMN height INTEGER NOT NULL DEFAULT 840;
-- 'free' = 自由摆放；'grid' = 吸附到栅格（列/行）
ALTER TABLE canvas_pages ADD COLUMN layout TEXT NOT NULL DEFAULT 'free';
ALTER TABLE canvas_pages ADD COLUMN grid_visible INTEGER NOT NULL DEFAULT 1;
-- 'dots' | 'lines'
ALTER TABLE canvas_pages ADD COLUMN grid_style TEXT NOT NULL DEFAULT 'dots';
-- 网格格边长 / 行高（px）
ALTER TABLE canvas_pages ADD COLUMN grid_size INTEGER NOT NULL DEFAULT 8;
ALTER TABLE canvas_pages ADD COLUMN snap INTEGER NOT NULL DEFAULT 1;
ALTER TABLE canvas_pages ADD COLUMN guides INTEGER NOT NULL DEFAULT 1;
ALTER TABLE canvas_pages ADD COLUMN rulers INTEGER NOT NULL DEFAULT 1;
ALTER TABLE canvas_pages ADD COLUMN row_height INTEGER NOT NULL DEFAULT 24;

ALTER TABLE canvas_nodes ADD COLUMN x REAL;
ALTER TABLE canvas_nodes ADD COLUMN y REAL;
ALTER TABLE canvas_nodes ADD COLUMN w REAL;
ALTER TABLE canvas_nodes ADD COLUMN h REAL;
ALTER TABLE canvas_nodes ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
ALTER TABLE canvas_nodes ADD COLUMN locked INTEGER NOT NULL DEFAULT 0;
-- 图层顺序：数组下标，越大越上；读出来 ORDER BY ord ASC, rowid ASC
ALTER TABLE canvas_nodes ADD COLUMN ord INTEGER NOT NULL DEFAULT 0;

-- 槽位 → 像素。(columns < 2) 的历史页（曾经可以"关掉栅格"）按 12 列算，
-- 免得除零把换算写成 NULL。
UPDATE canvas_nodes AS n
SET x = MAX(0.0, p.page_margin + n.col * p.col_pitch),
    y = MAX(0.0, p.page_margin + n.row * p.row_pitch),
    w = MAX(1.0, n.col_span * p.col_width + (n.col_span - 1) * p.gutter),
    h = MAX(1.0, n.row_span * p.row_pitch - p.gutter)
FROM (
    SELECT id,
           page_margin,
           gutter,
           row_height + gutter AS row_pitch,
           (width - 2.0 * page_margin - (columns - 1) * gutter) * 1.0 / columns AS col_width,
           (width - 2.0 * page_margin - (columns - 1) * gutter) * 1.0 / columns + gutter AS col_pitch
    FROM (
        SELECT id, page_margin, gutter, row_height, width,
               CASE WHEN columns < 2 THEN 12 ELSE columns END AS columns
        FROM canvas_pages
    )
) AS p
WHERE p.id = n.page_id;

-- 图层顺序：按每一页内 (row, col) 的次序编号（0 起），与读回来时的顺序一致
UPDATE canvas_nodes AS n
SET ord = (
    SELECT COUNT(*)
    FROM canvas_nodes AS m
    WHERE m.page_id = n.page_id
      AND (m.row < n.row OR (m.row = n.row AND m.col < n.col))
);

-- 索引先删（col/row 要退场，被索引引用的列删不掉），换成"一页按图层顺序读回来"
DROP INDEX IF EXISTS idx_canvas_nodes_page;

ALTER TABLE canvas_nodes DROP COLUMN col;
ALTER TABLE canvas_nodes DROP COLUMN col_span;
ALTER TABLE canvas_nodes DROP COLUMN row;
ALTER TABLE canvas_nodes DROP COLUMN row_span;

CREATE INDEX IF NOT EXISTS idx_canvas_nodes_page ON canvas_nodes(page_id, ord);
