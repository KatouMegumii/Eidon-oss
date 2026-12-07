/**
 * AI 端点（P7 · 拓展：多端点；OS-04：协议 + 设置界面）。
 *
 * 端点原来是**硬编码在 Rust 里**的一个常量，所以用户换不了。现在它是数据：
 * 每个端点有名字、协议、base URL，以及自己的一份 token（token 在 Keychain，**不进前端**）。
 */
import type { IconView } from './iconApi'
import { invoke } from './invoke'

/**
 * 端点说的协议：决定代理放行的路径、鉴权头，以及前端用 `pi-ai` 的哪个适配器。
 * - `anthropic`：Anthropic Messages（base URL 不带 `/v1`）。
 * - `openai`：OpenAI Chat Completions 兼容（base URL 一般以 `/v1` 结尾）。
 */
export type EndpointProtocol = 'anthropic' | 'openai'

export interface AiEndpoint {
  id: string
  label: string
  base_url: string
  protocol: EndpointProtocol
  /** 手填的默认模型（拉不到模型列表时用它）。 */
  default_model: string | null
  /** token 在 Keychain 的哪个账号下（前端只用来显示"配没配"，拿不到值）。 */
  secret_account: string
  created_at: number
  last_used_at: number | null
  /** 这个端点配没配 token —— 没配时界面直说，而不是等请求失败。 */
  has_token: boolean
  /** 凭据来源：`null` = 手填；否则是给 token 的模型提供方插件（OS-04c）。 */
  provider?: string | null
  /** 用户选的图标；没有 = 自动（S3，按 base URL 认常见服务） */
  icon?: IconView | null
}

/** 端点的额度：只有模型提供方给得出。 */
export interface EndpointQuota {
  plan: string | null
  used: number
  remaining: number
  unit: string
}

export interface SaveAiEndpointRequest {
  id: string
  label: string
  base_url: string
  protocol: EndpointProtocol
  default_model?: string | null
  /** 省略 / null = **不动**已存的 token；空串 = 清掉（本地服务不要 key）。 */
  token?: string | null
}

export interface EndpointModel {
  id: string
  name: string
}

/** 「测试」：真发一次带工具的调用。连不上会抛错；连上了但不调工具 → `tool_call: false`。 */
export interface EndpointTestResult {
  model: string
  tool_call: boolean
  message: string
}

export const aiEndpointApi = {
  list: (): Promise<AiEndpoint[]> => invoke<AiEndpoint[]>('ai_endpoints_list'),

  save: (request: SaveAiEndpointRequest): Promise<AiEndpoint> =>
    invoke<AiEndpoint>('ai_endpoint_save', { request }),

  remove: (id: string): Promise<boolean> => invoke<boolean>('ai_endpoint_delete', { id }),

  models: (id: string): Promise<EndpointModel[]> =>
    invoke<EndpointModel[]>('ai_endpoint_models', { id }),

  test: (id: string, model: string): Promise<EndpointTestResult> =>
    invoke<EndpointTestResult>('ai_endpoint_test', { id, model }),

  quota: (id: string): Promise<EndpointQuota | null> =>
    invoke<EndpointQuota | null>('ai_endpoint_quota', { id }),
}

/**
 * 某个端点可选的模型：先拉 `/models`；拉不到（服务没实现 / 本地没起）且手填了默认模型，
 * 就只给那一个 —— 能对话比"列表为空"强。都没有才把错误抛出去。
 */
export async function modelsForEndpoint(
  endpoint: AiEndpoint,
  listModels: (id: string) => Promise<EndpointModel[]> = aiEndpointApi.models,
): Promise<EndpointModel[]> {
  const fallback = endpoint.default_model
    ? [{ id: endpoint.default_model, name: endpoint.default_model }]
    : []
  try {
    const listed = await listModels(endpoint.id)
    if (listed.length === 0) return fallback
    // 手填的默认模型排第一（用户明确想用它），不在列表里也补上。
    if (!endpoint.default_model) return listed
    const rest = listed.filter((m) => m.id !== endpoint.default_model)
    return [...fallback, ...rest]
  } catch (err) {
    if (fallback.length > 0) return fallback
    throw err
  }
}
