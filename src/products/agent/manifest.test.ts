import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentProduct } from './manifest'

describe('agent product · manifest', () => {
  it('声明 id / 路由 / data-product / appEntries', () => {
    expect(agentProduct.id).toBe('agent')
    expect(agentProduct.path).toBe('chat')
    expect(agentProduct.sessionPath).toBe('chat/:sessionId')
    expect(agentProduct.dataProduct).toBe('agent')
    expect(agentProduct.appEntries).toEqual(['AgentEntry'])
  })

  it('AgentWindow 根节点真的挂了 manifest 的 data-product', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/products/agent/AgentWindow.tsx'),
      'utf8',
    )
    expect(source).toContain('data-product={agentProduct.dataProduct}')
  })
})
