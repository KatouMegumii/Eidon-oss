import type { ConnectorKind } from '../../lib/dataConnectionApi'
import type { BrandKey } from './brandIcons'

/** 连接按类型认内置图标（类型一定认得出）。 */
export const CONNECTOR_BRAND: Record<ConnectorKind, BrandKey> = {
  postgres: 'postgresql',
  mysql: 'mysql',
  sqlite: 'sqlite',
  mcp: 'mcp',
  http: 'http',
}

/** 端点按 base URL 认常见服务；认不出 = `null`（调用方用协议图标）。 */
export function endpointBrand(baseUrl: string): BrandKey | null {
  let url: URL
  try {
    url = new URL(baseUrl)
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase()
  const port = url.port
  const is = (domain: string) => host === domain || host.endsWith(`.${domain}`)
  if (is('openai.com')) return 'openai'
  if (is('anthropic.com')) return 'anthropic'
  if (is('deepseek.com')) return 'deepseek'
  if (is('openrouter.ai')) return 'openrouter'
  if (is('ollama.com') || port === '11434') return 'ollama'
  return null
}
