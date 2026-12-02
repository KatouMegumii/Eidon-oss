-- 页边距拆成**四边独立**（用户 2026-10-14："边距设置，四边边距都可单独设置，
-- 然后跟上面同样的位置，也加个锁 icon only 表示同步调整边距"）。
--
-- 原来只有一列 `page_margin`（迁移 035），它是"左右都按这个留白"的单值。
-- 这里**追加**四列而不是改旧列：`page_margin` 保留原值不动（迁移 036 / 037 的
-- 回填脚本按它算过列带与像素），新代码只读这四列。
--
-- 默认 24 = 迁移 035 给 `page_margin` 的默认值；已有页面按旧值回填，
-- 于是"打开老页面"看到的就是它原本的边距，不是突然变成 24。
ALTER TABLE canvas_pages ADD COLUMN margin_top INTEGER NOT NULL DEFAULT 24;
ALTER TABLE canvas_pages ADD COLUMN margin_right INTEGER NOT NULL DEFAULT 24;
ALTER TABLE canvas_pages ADD COLUMN margin_bottom INTEGER NOT NULL DEFAULT 24;
ALTER TABLE canvas_pages ADD COLUMN margin_left INTEGER NOT NULL DEFAULT 24;

UPDATE canvas_pages
SET margin_top = page_margin,
    margin_right = page_margin,
    margin_bottom = page_margin,
    margin_left = page_margin;
