import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'crypto'
import { relative, resolve } from 'path'
import { connectorsEntry } from './connectors.config'

/**
 * CSS Modules 类名 = `原名_m` + 文件路径哈希前 6 位（例：`btn--tool_m3fa9c1`）。
 *
 * - **哈希**（2026-11-03 起；之前是 `[local]` 原样）：模块类只能经 `styles.x` 拿到，
 *   别的文件写 `.btn` / `className="badge"` 一律挂不上 —— 跨文件按类名覆盖原语这条路被堵死，
 *   要改原语就改原语（或给它加档），要定位就挂调用方自己的类。守卫在 `cssModulesContract.test.ts`。
 * - **保留原名**：DevTools 里还认得出是谁；**按文件路径**哈希：同一个类名在两个模块里不会撞，
 *   构建之间稳定（不随内容变）。`_m` + 6 位十六进制这个尾巴是固定形状，
 *   `scripts/style-diff` 靠它把前后两边的类名归一（全局类名里没有这个形状）。
 * - jsdom 测试不走这里：`vitest.config.ts` 用 `non-scoped`，测试里仍是原名。
 */
function scopedName(name: string, filename: string): string {
  const file = relative(__dirname, filename.split('?')[0]!).replace(/\\/g, '/')
  return `${name}_m${createHash('sha256').update(file).digest('hex').slice(0, 6)}`
}

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      // 内部版 / 公开版的连接器入口（OS-05，判断在 `connectors.config.ts`）。
      '@eidon/connectors': connectorsEntry(__dirname),
    },
  },
  build: {
    // 分块目标：首屏只要 React + 路由；重家伙（Monaco / Markdown / SQL 解析）
    // 各自成块，按路由/or 用到时才下载，而且它们不随业务代码发版而失效（浏览器缓存得住）。
    // Monaco 早就是懒加载的独立块（`SqlMonacoEditor`），这里只补手动分组。
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return
          // Monaco 不在这里分组：它已经是懒加载的独立块（`SqlMonacoEditor`），
          // 手动并进来会让 Rollup 把它当成入口可达、首屏 modulepreload 4MB（踩过）。
          if (
            /node_modules\/(react-markdown|remark-[^/]+|micromark[^/]*|mdast[^/]*|hast[^/]*|unified|highlight\.js|lowlight)/.test(
              id,
            )
          )
            return 'markdown'
          if (/node_modules\/(node-sql-parser|sql-formatter|chevrotain|peggy)/.test(id))
            return 'sql'
          if (/node_modules\/@tauri-apps\//.test(id)) return 'tauri'
          if (
            /node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)(\/|$)/.test(id)
          )
            return 'react'
        },
      },
    },
  },
  css: {
    modules: {
      localsConvention: 'camelCaseOnly',
      generateScopedName: scopedName,
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
})
