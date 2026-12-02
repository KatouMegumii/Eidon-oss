import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 产品边界（2026-10-23 Release 1.5，2.3 扩到 `src/products/*`）。
 *
 * 目标不是“目录好看”，而是四件可执行的事：
 *   · 产品只由 app 组装；components / features 不认识 products；
 *   · 产品之间不互相 import 内部文件（只能走 contracts / 公共 index / manifest）；
 *   · 外部 import 产品只能碰 index / manifest / entry，不能深挖内部；
 *   · 全局样式表不 import 产品 CSS；router 不静态 import 页面 index。
 *
 * 这些都是静态扫描；跑得很快，但能挡住“搬完目录又慢慢长回去”。
 */

const ROOT = process.cwd()
const CODE = /\.(ts|tsx)$/
const TEST = /\.test\.(ts|tsx)$/
const PUBLIC_SURFACE = new Set(['index', 'manifest', 'entry'])

function walk(dir: string): string[] {
  return readdirSync(resolve(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = join(dir, entry.name)
    if (entry.isDirectory()) return walk(rel)
    return entry.isFile() ? [rel] : []
  })
}

function read(file: string): string {
  return readFileSync(resolve(ROOT, file), 'utf8')
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

/** 解析相对 / `@/` import，归一成 `src/...` 路径（不要求目标存在，用于前缀判断）。 */
function importsOf(file: string): string[] {
  const text = stripComments(read(file))
  const out: string[] = []
  for (const match of text.matchAll(/(?:from\s*|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)) {
    const spec = match[1]
    if (!spec.startsWith('.') && !spec.startsWith('@/')) continue
    const base = spec.startsWith('@/')
      ? resolve(ROOT, 'src', spec.slice(2))
      : resolve(dirname(resolve(ROOT, file)), spec)
    out.push(relative(ROOT, base).split(sep).join('/'))
  }
  return out
}

const FILES = walk('src')
  .filter((f) => CODE.test(f) && !TEST.test(f))
  .map((f) => f.split(sep).join('/'))

const productId = (path: string) => /^src\/products\/([^/]+)\//.exec(path)?.[1]

describe('产品边界 · 目录 / 公共面 / 加载', () => {
  it('components / features 不许 import products（产品只由 app 组装）', () => {
    const offenders = FILES.filter(
      (f) => f.startsWith('src/components/') || f.startsWith('src/features/'),
    ).flatMap((f) =>
      importsOf(f)
        .filter((to) => to.startsWith('src/products/'))
        .map((to) => `${f} -> ${to}`),
    )
    expect(offenders.sort()).toEqual([])
  })

  it('products 之间 / 产品不许 import app、features、另一个产品', () => {
    const offenders = FILES.filter((f) => f.startsWith('src/products/')).flatMap((f) => {
      const own = productId(f)
      return importsOf(f)
        .filter((to) => {
          if (to.startsWith('src/app/') || to.startsWith('src/features/')) return true
          const other = productId(to)
          return Boolean(other && other !== own)
        })
        .map((to) => `${f} -> ${to}`)
    })
    expect(offenders.sort()).toEqual([])
  })

  it('外部 import product 只能走 index / manifest / entry 公共面', () => {
    const offenders = FILES.filter((f) => !f.startsWith('src/products/')).flatMap((f) =>
      importsOf(f)
        .filter((to) => to.startsWith('src/products/'))
        .filter((to) => {
          const parts = to.slice('src/products/'.length).split('/')
          // `src/products/canvas` 这种目录 import 交给 index 解析，算公共面
          return parts.length > 1 && !PUBLIC_SURFACE.has(parts[1]!)
        })
        .map((to) => `${f} -> ${to}`),
    )
    expect(offenders.sort()).toEqual([])
  })

  it('外壳生产代码不 import 产品 store / 领域', () => {
    const offenders = FILES.filter((f) => f.startsWith('src/components/layout/')).filter((f) => {
      const text = stripComments(read(f))
      return text.includes('store/agentStore') || text.includes('lib/ai/')
    })
    expect(offenders.sort()).toEqual([])
  })

  it('components / features 不认产品根的类名：找产品根一律走 `[data-product]`（2026-11-04）', () => {
    // 取色盘原来写死 `closest('.dash')` 找挂载点：共享组件认得画布的类名，换个产品就挂错地方。
    // 现在走 `controls/productRoot.ts`（`[data-product]`）。字符串里再出现 `.dash` / `.agent` 选择器就红。
    const ROOT_CLASS = /['"`][^'"`\n]*\.(?:dash|agent)(?![\w-])[^'"`\n]*['"`]/
    const offenders = FILES.filter(
      (f) => f.startsWith('src/components/') || f.startsWith('src/features/'),
    ).filter((f) => ROOT_CLASS.test(stripComments(read(f))))
    expect(offenders.sort()).toEqual([])
  })

  it('全局样式表不 import 产品 CSS', () => {
    const css = read('src/styles/index.css')
    expect(css).not.toContain('products/agent/ai-chat.css')
    expect(css).not.toContain('products/canvas/dashboardBuilder.css')
  })

  it('router 动态 import 产品页；入口只走 entry / manifest', () => {
    const router = read('src/app/router.tsx')
    expect(router).toContain("from '../products/agent/entry'")
    expect(router).toContain("from '../products/agent/manifest'")
    expect(router).toContain("from '../products/canvas/manifest'")
    expect(router).toContain("import('../products/agent/index')")
    expect(router).toContain("import('../products/canvas/index')")
    expect(router).not.toContain("from '../products/agent/index'")
    expect(router).not.toContain("from '../products/canvas/index'")
  })
})
