import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 契约层的边界（2026-10-23 Release 1.3）。
 *
 * `src/contracts/*` 只放**类型**：画布 / 对话 / 外壳都依赖它，但它不依赖任何运行时。
 * 这样 `products/canvas` 不必为了一个 `CanvasChange` 去 import `lib/ai`，AI 也不必
 * import 画布内部。
 */

const ROOT = process.cwd()
const read = (file: string) => readFileSync(resolve(ROOT, file), 'utf8')

function walk(dir: string): string[] {
  return readdirSync(resolve(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = join(dir, entry.name)
    if (entry.isDirectory()) return walk(rel)
    return entry.isFile() ? [rel] : []
  })
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

describe('contracts · 类型所有权', () => {
  it('画布不再 import lib/ai（CanvasChange 走 contracts）', () => {
    const offenders = walk('src/products/canvas')
      .filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes('.test.'))
      .filter((f) => stripComments(read(f)).includes('lib/ai/'))
    expect(offenders.sort()).toEqual([])
  })

  it('CanvasChange 定义在 contracts/canvas，不在 canvasPatch', () => {
    expect(read('src/contracts/canvas.ts')).toContain('export interface CanvasChange')
    const patch = read('src/lib/ai/canvasPatch.ts')
    expect(patch).not.toContain('export interface CanvasChange')
    expect(patch).toContain("from '../../contracts/canvas'")
  })

  it('PageBridge / 工作台导航真的按契约实现（不是复制字段）', () => {
    expect(read('src/lib/bridges.ts')).toContain('export interface PageBridge extends CanvasHandle')
    // 2026-11-04 工作台导航从 store 搬进 query 缓存：原来钉的是 `WorkspaceStore extends WorkspaceNav`，
    // 现在钉读取的 hook 与写回动作的返回类型就是契约里的那两个
    expect(read('src/hooks/useWorkspaceNav.ts')).toMatch(/\): ProjectPagesView \{/)
    expect(read('src/lib/workspaceNav.ts')).toMatch(/\): WorkspaceNavActions \{/)
  })

  it('contracts 只放类型 import，不引入运行时', () => {
    for (const file of ['src/contracts/canvas.ts', 'src/contracts/workspace.ts']) {
      expect(stripComments(read(file)), `${file} 只许 import type`).not.toMatch(
        /^import (?!type )/m,
      )
    }
  })
})
