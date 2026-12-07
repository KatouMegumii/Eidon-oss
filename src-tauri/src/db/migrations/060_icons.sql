-- 连接与端点的图标（S3，`services::icons`）：用户的选择（内置图标的 key / 首字母 + 颜色档 / 图片文件名）的 JSON。
-- 空 = 自动（前端按类型 / 地址认）。图片本身在 `<app_data>/icons/`，不进库。
ALTER TABLE data_connections ADD COLUMN icon TEXT;
ALTER TABLE ai_endpoints ADD COLUMN icon TEXT;
