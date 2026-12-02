import { fileURLToPath } from 'node:url'
import { mergeConfig } from 'vite'
import base from './vite.config'
import { internalConnectorsEnabled } from './connectors.config'

/**
 * e2e 专用 Vite 配置（2026-10-29，交付计划 ④）。
 *
 * 只做一件事：把三个 Tauri 模块换成 `e2e/mocks/*`。
 * **生产代码不知道测试的存在** —— `lib/invoke.ts` 里没有 `if (mock)` 分支。
 *
 * 明确取舍：这条 e2e 跑的是**浏览器里的前端**（UI + 状态 + 交互），
 * 不是真 WebView。`tauri-driver` 在 macOS 上支持很弱，硬上只会得到一条不稳定的测试；
 * 真 WebView 的最后一段用「打包冒烟清单」人工兜。
 */
const mock = (p: string) => fileURLToPath(new URL(p, import.meta.url))

export default mergeConfig(base, {
  resolve: {
    alias: {
      '@tauri-apps/api/core': mock('./e2e/mocks/tauri-core.ts'),
      '@tauri-apps/api/event': mock('./e2e/mocks/tauri-event.ts'),
      '@tauri-apps/plugin-dialog': mock('./e2e/mocks/tauri-dialog.ts'),
      // 插件的命令 fixture：内部版并进来，公开版是空表（OS-06）
      '@eidon/e2e-fixtures': internalConnectorsEnabled(fileURLToPath(new URL('.', import.meta.url)))
        ? mock('./connectors-internal/e2e/fixtures.ts')
        : mock('./e2e/mocks/no-plugin-fixtures.ts'),
    },
  },
  // 显式绑 127.0.0.1：Vite 默认只监听 localhost，macOS 上可能落到 ::1，
  // Playwright 的探活/浏览器走 127.0.0.1，两边对不上就会一直等（踩过）。
  server: { host: '127.0.0.1', port: 4174, strictPort: true },
  // 预构建缓存不能和开发服务器共用 `node_modules/.vite`：这里多了 mock 别名，
  // 一跑就把那边的依赖重新预构建掉，正在跑的 `pnpm tauri dev` 随后对旧依赖回 504 Outdated Optimize Dep，
  // 懒加载的页面报 "Importing a module script failed"（踩过：/datasets 打不开）
  cacheDir: 'node_modules/.vite-e2e',
})
