import { describe, expect, it } from 'vitest'
import { BRAND_KEYS, BRAND_PATH } from './brandIcons'
import { CONNECTOR_BRAND, endpointBrand } from './autoIcon'

/** S3：没选过图标时按类型 / 地址认内置图标；认不出交给调用方（协议图标）。 */
describe('autoIcon', () => {
  it('端点按 base URL 认常见服务（子域名也算），认不出 = null', () => {
    expect(endpointBrand('https://api.openai.com/v1')).toBe('openai')
    expect(endpointBrand('https://api.anthropic.com')).toBe('anthropic')
    expect(endpointBrand('https://api.deepseek.com')).toBe('deepseek')
    expect(endpointBrand('https://openrouter.ai/api/v1')).toBe('openrouter')
    expect(endpointBrand('http://localhost:11434/v1')).toBe('ollama')
    expect(endpointBrand('https://llm.example.com/v1')).toBeNull()
    // 只认域名本身或它的子域名，不认「名字里含有」
    expect(endpointBrand('https://openai.com.evil.example/v1')).toBeNull()
    expect(endpointBrand('不是地址')).toBeNull()
  })

  it('每种连接类型都有内置图标；除了 HTTP（通用地球）都带着 Simple Icons 的路径', () => {
    for (const brand of Object.values(CONNECTOR_BRAND)) expect(BRAND_KEYS).toContain(brand)
    for (const key of BRAND_KEYS) {
      if (key === 'http') continue
      expect(BRAND_PATH[key], key).toMatch(/^M/)
    }
  })
})
