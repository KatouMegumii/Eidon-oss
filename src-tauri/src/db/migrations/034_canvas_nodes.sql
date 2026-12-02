-- 页面上的组件（P6 第二刀）：一个节点 = 一层 props + 一块摆放。
--
-- 为什么节点 id 由**前端**生成（uuid）：撤销/重做、增量编辑、以及"改一处不重建整页"都要求
-- 身份稳定；让数据库生成 id 就意味着每次保存都是新对象，前端得自己维护一套映射。
--
-- 为什么 props 存 JSON 而不是拆列：组件类型会往下长（文本/图片/形状/分割线，之后还有分析），
-- 每种组件的属性集合不一样；拆列意味着每加一种组件就迁移一次。读回来**一律过 serde 校验**
-- （`domain::page_layout::normalize_props`，deny_unknown_fields + 逐字段范围），
-- 与 `query_plans` / `models` 同一套做法。
--
-- 红线照旧：**只存 ChartSpec 的引用**（分析组件以后是 `props.chart_id`），绝不存 ECharts option；
-- 图片存的是项目内的**相对路径**（`assets/<uuid>.<ext>`），不存绝对路径、不进库二进制。

ALTER TABLE canvas_pages ADD COLUMN width INTEGER NOT NULL DEFAULT 1280;
ALTER TABLE canvas_pages ADD COLUMN height INTEGER NOT NULL DEFAULT 800;
ALTER TABLE canvas_pages ADD COLUMN background TEXT NOT NULL DEFAULT 'white';
-- 背景网格的格边长（px）；0 = 不显示网格（吸附也跟着关）
ALTER TABLE canvas_pages ADD COLUMN grid INTEGER NOT NULL DEFAULT 8;
-- 页面级参考线：[{axis:'v'|'h', pos:number}]（吸附的目标之一）
ALTER TABLE canvas_pages ADD COLUMN guides_json TEXT NOT NULL DEFAULT '[]';

CREATE TABLE IF NOT EXISTS canvas_nodes (
    id         TEXT PRIMARY KEY,   -- 前端生成的 UUID v4
    page_id    TEXT NOT NULL REFERENCES canvas_pages(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL,      -- 'text' | 'image' | 'shape' | 'divider'
    props_json TEXT NOT NULL DEFAULT '{}',
    x          REAL NOT NULL,
    y          REAL NOT NULL,
    w          REAL NOT NULL,
    h          REAL NOT NULL,
    z          INTEGER NOT NULL,   -- 图层顺序（越大越上）
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 读一整页按 z 排（画布就是按这个顺序画的）；保存是"整页替换"（一个事务里删干净再写回来），
-- 所以这里要一条能覆盖 page_id 的索引。
CREATE INDEX IF NOT EXISTS idx_canvas_nodes_page ON canvas_nodes(page_id, z);
