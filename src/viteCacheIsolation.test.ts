import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Vite 预构建缓存隔离（2026-11-03）。
 *
 * 开发服务器（`pnpm tauri dev`）用默认的 `node_modules/.vite`。e2e 与 style:diff 的 Vite
 * 带 mock 别名，若也写进 `.vite`，会把开发服务器的依赖重新预构建掉，
 * 那边随后对旧依赖回 504 Outdated Optimize Dep，懒加载页面报 "Importing a module script failed"（踩过）。
 * 所以：e2e 配置必须显式给自己的 cacheDir；style:diff 每个服务器的缓存目录互不相同，也都不是 `.vite`。
 */

const ROOT = process.cwd()
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
const DEV_CACHE = 'node_modules/.vite'

describe('Vite 预构建缓存不和开发服务器共用', () => {
  it('vite.e2e.config.ts 显式给了自己的 cacheDir', () => {
    const m = read('vite.e2e.config.ts').match(/^\s*cacheDir:\s*['"]([^'"]+)['"]/m)
    expect(
      m,
      'vite.e2e.config.ts 没写 cacheDir，会落到开发服务器的 node_modules/.vite',
    ).not.toBeNull()
    expect(m![1].replace(/\/$/, '')).not.toBe(DEV_CACHE)
  })

  it('style:diff 两个服务器的 cacheDir 各不相同，且都不是 .vite', () => {
    const dirs = [
      ...read('scripts/style-diff/run.mjs').matchAll(
        /withServer\([^,]+,\s*join\(REPO,\s*'([^']+)'\)/g,
      ),
    ].map((m) => m[1].replace(/\/$/, ''))
    expect(dirs).toHaveLength(2)
    expect(new Set(dirs).size).toBe(2)
    expect(dirs).not.toContain(DEV_CACHE)
  })
})
