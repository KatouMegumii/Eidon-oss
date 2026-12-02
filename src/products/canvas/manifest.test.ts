import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { canvasProduct } from './manifest'

describe('canvas product · manifest', () => {
  it('声明 id / 路由段 / data-product', () => {
    expect(canvasProduct.id).toBe('canvas')
    expect(canvasProduct.path).toBe('canvas/:pageId')
    expect(canvasProduct.dataProduct).toBe('canvas')
  })

  it('工作台根节点真的挂了 manifest 的 data-product', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/products/canvas/CanvasWorkbench.tsx'),
      'utf8',
    )
    expect(source).toContain('data-product={canvasProduct.dataProduct}')
  })
})
