-- 端点的凭据来源（OS-04c，`docs/ENGINEERING.md` §7）。
--
-- NULL = token 手填（存在密钥存储里，内核的做法）；非空 = 由这个**模型提供方**插件给 token
-- （按需换 / 续期），也可能顺带给模型列表与额度。值是插件注册的提供方 id。
-- 提供方没装（公开版打开内部版的数据）时端点照常列出，只是取 token 会报"插件未安装"。
ALTER TABLE ai_endpoints ADD COLUMN provider TEXT;
