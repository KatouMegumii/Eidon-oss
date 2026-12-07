import type { EndpointProtocol } from '../../../lib/aiEndpointApi'

export const PROTOCOL_LABEL: Record<EndpointProtocol, string> = {
  openai: 'OpenAI 兼容',
  anthropic: 'Anthropic',
}

/** 新增端点时类型格子给的起点：协议必有，名称与地址是预设才有；其余（Key、默认模型）照常由用户填。 */
export interface EndpointPreset {
  protocol: EndpointProtocol
  label?: string
  base_url?: string
}

/**
 * 常见服务的预设（S2）。地址照各家公开文档（2026-12-04 核对）：
 * - OpenAI：`https://api.openai.com/v1`（developers.openai.com/api/reference/overview）
 * - DeepSeek：`https://api.deepseek.com`（api-docs.deepseek.com）
 * - OpenRouter：`https://openrouter.ai/api/v1`（openrouter.ai/docs/quickstart）
 * - Ollama：`http://localhost:11434/v1`（docs.ollama.com/api/openai-compatibility）
 * 都是 OpenAI 兼容协议：代理在 base URL 后面接 `/chat/completions`。
 */
export const SERVICE_PRESETS: (EndpointPreset & { id: string; label: string; base_url: string })[] =
  [
    {
      id: 'openai-service',
      label: 'OpenAI',
      protocol: 'openai',
      base_url: 'https://api.openai.com/v1',
    },
    { id: 'deepseek', label: 'DeepSeek', protocol: 'openai', base_url: 'https://api.deepseek.com' },
    {
      id: 'openrouter',
      label: 'OpenRouter',
      protocol: 'openai',
      base_url: 'https://openrouter.ai/api/v1',
    },
    {
      id: 'ollama',
      label: '本地 Ollama',
      protocol: 'openai',
      base_url: 'http://localhost:11434/v1',
    },
  ]
