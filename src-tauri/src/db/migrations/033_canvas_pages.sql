-- 页面（Page）：项目下的一张画布。
--
-- 为什么只有"身份"这几列：这一刀做的是**空白页面**——能建、能列、能进去、重开还在。
-- 页面上的内容（分析组件）在后面的切片里落到 `canvas_nodes`，与页面 id 挂钩；现在就把
-- 版面/节点字段堆在这里，等于先写一套还没有写入方的结构，读的人会以为"已经支持组件了"。
--
-- 为什么名字不唯一：项目里的页面靠名字找（侧栏、概览都显示名字），重名确实不好认，
-- 但**默认名是服务端按「未命名页面 N」自动编号的**（最小空号），改名也随时能改；
-- 加唯一索引只会让"改重名"变成一条需要解释的报错，而重名本身并不破坏任何东西
-- （页面是按 id 引用的）。
CREATE TABLE IF NOT EXISTS canvas_pages (
    id         TEXT PRIMARY KEY,   -- UUID v4
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 列表按创建顺序读（页面 1/2/3 在侧栏里不该因为"刚编辑过"而跳位置）。
CREATE INDEX IF NOT EXISTS idx_canvas_pages_project
    ON canvas_pages(project_id, created_at);
