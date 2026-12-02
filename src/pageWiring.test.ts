import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 判据 7：**页面只接线**（2026-10-22）。
 *
 * 页面组件 ≤200 行：取数在 hook、变换在纯函数（`lib/`）、渲染在子组件。
 * 这条守卫从 `app/router.tsx` **解析出真正的路由页**（懒加载的那几个），
 * 所以以后新增页面自动被管到 —— 不用维护一张"页面清单"。
 *
 * 三个历史欠账先记进 `BASELINE`（只许变短）：某个页面降到 200 行以下，
 * 就必须把它从 BASELINE 删掉 —— 否则第二条用例会红。
 */
/**
 * 还在拆的页面：**带上限**，不是"放过"。
 *
 * 2026-10-22 改成数字：原来只有 `{ 文件: 理由 }`，等于永久豁免 —— 没人知道它"什么时候算完"。
 * 现在每个欠账页都有一个**只许变小**的上限（跟 `architecture.test.ts` 的大文件棘轮同一套）：
 * 页面变大要红，降到 200 以下要删条目，也红。
 */
const BASELINE: Record<string, { cap: number; why: string }> = {}

const LIMIT = 200
const ROOT = process.cwd()
const rel = (p: string) => p.slice(ROOT.length + 1)

/** `../features/x` / `../features/x/index` / `./HomePage` → 真实入口文件。 */
function resolveEntry(spec: string): string {
  const base = resolve(ROOT, 'src/app', spec)
  const candidates = [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]
  const hit = candidates.find((p) => existsSync(p))
  if (!hit) throw new Error(`路由里的 ${spec} 解析不到文件`)
  return hit
}

/** 懒加载的页面文件（`index.ts` 里 `export { default as X } from './X'` 那种写法）。 */
function routePages(): string[] {
  const router = readFileSync(resolve(ROOT, 'src/app/router.tsx'), 'utf8')
  const out = new Set<string>()

  for (const m of router.matchAll(
    /import\('([^']+)'\)\.then\(\(m\) => \(\{\s*default: m\.(\w+)\s*\}\)\)/g,
  )) {
    const [, spec, name] = m
    const entry = resolveEntry(spec)
    if (!/index\.tsx?$/.test(entry)) {
      out.add(rel(entry)) // 直接 import 页面文件（如 `./HomePage`）
      continue
    }
    const barrel = readFileSync(entry, 'utf8')
    const named = new RegExp(`export \\{ default as ${name} \\} from '\\./([\\w.-]+)'`).exec(barrel)
    if (!named) throw new Error(`${rel(entry)} 里找不到 ${name} 的导出`)
    out.add(rel(resolve(dirname(entry), `${named[1]}.tsx`)))
  }
  return [...out].sort()
}

const lines = (p: string) => readFileSync(resolve(ROOT, p), 'utf8').split('\n').length

describe('判据 7 · 页面只接线', () => {
  const pages = routePages()

  it('路由页都解析出来了（守卫自己别静默失效）', () => {
    // 现在有 10 个懒加载页面；少于这个数说明解析逻辑坏了，不是"都达标了"
    expect(pages.length).toBeGreaterThanOrEqual(10)
  })

  it(`路由页不超过 ${LIMIT} 行（未达标的按 BASELINE 的上限）`, () => {
    const offenders = pages
      .map((p) => ({ p, n: lines(p) }))
      .filter((r) => {
        const base = BASELINE[r.p]
        return base ? r.n > base.cap : r.n > LIMIT
      })
      .map((r) => `${r.p}（${r.n} 行，上限 ${BASELINE[r.p]?.cap ?? LIMIT}）`)
    expect(
      offenders.sort(),
      '页面只接线：取数进 hook、变换进 lib、渲染进子组件；变大或超上限都要先拆',
    ).toEqual([])
  })

  it('基线只许变短：降到 200 行以下必须删条目，且不许比上限更松', () => {
    const stale = Object.keys(BASELINE).filter((p) => lines(p) <= LIMIT)
    expect(stale.sort(), '这些页面已经达标了，请从 BASELINE 删掉（棘轮只许变短）').toEqual([])
    // 上限只许跟着实际值往下收（"按实际收紧，别留余量"）
    const slack = Object.entries(BASELINE)
      .filter(([p, b]) => lines(p) < b.cap)
      .map(([p]) => p)
    expect(slack, '这些页面已经比上限小了：把 cap 收到实际值').toEqual([])
  })
})
