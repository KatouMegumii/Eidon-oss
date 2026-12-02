-- AI 端点的协议（OS-04）。
--
-- 原来只有 Anthropic Messages 一种（代理只放行 `/v1/messages`）。公开版要能接
-- OpenAI 兼容的端点（OpenAI / DeepSeek / 通义 / Kimi / OpenRouter / Ollama / LM Studio / vLLM），
-- 两者的路径与鉴权头不同，所以协议是端点的一部分。
--
-- 老端点一律是 Anthropic（之前也只能是它）。取值只认 'anthropic' / 'openai'，由服务层校验。
ALTER TABLE ai_endpoints ADD COLUMN protocol TEXT NOT NULL DEFAULT 'anthropic';

-- 手填的默认模型：不是每个兼容服务都实现了 `/models`，拉不到列表时靠它也能对话。
ALTER TABLE ai_endpoints ADD COLUMN default_model TEXT;
