import { defineConfig } from '@playwright/test'
import { internalConnectorsEnabled } from './connectors.config'

/**
 * e2e 配置（2026-10-29，交付计划 ④）。
 *
 * - 跑 `vite --config vite.e2e.config.ts`（Tauri 三个模块换成 mock，见那个文件）；
 * - **本机用系统 Chrome**（`channel: 'chrome'`），不下载 Playwright 自带浏览器：
 *   本机已经有 Chrome，`npx playwright install` 在这里是纯浪费；
 * - **CI 用 Playwright 自带的 chromium**（`channel` 留空 → 默认 chromium，由 workflow 安装）：
 *   ubuntu runner 上没有 Chrome，硬写 `chrome` 会让 CI 永远红。
 * - `retries: 0`：**不掩盖不稳定**。flaky 要修，不要靠重试抹平（Cal.com 那套教训）。
 */
const channel = process.env['CI'] ? undefined : 'chrome'

export default defineConfig({
  // 插件的 spec 在 `connectors-internal/e2e`：目录在、且没设 `EIDON_PUBLIC=1` 时才收（OS-06）。
  // `testMatch` 是按绝对路径匹配的，`e2e/**` 也会命中插件那个 `e2e/`，所以公开版要显式排除。
  testDir: '.',
  testMatch: '**/e2e/**/*.spec.ts',
  testIgnore: [
    '**/node_modules/**',
    ...(internalConnectorsEnabled(process.cwd()) ? [] : ['**/connectors-internal/**']),
  ],
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4174',
    ...(channel ? { channel } : {}),
    trace: 'off',
    viewport: { width: 1280, height: 800 },
  },
  webServer: {
    command: 'pnpm exec vite --config vite.e2e.config.ts',
    url: 'http://127.0.0.1:4174',
    reuseExistingServer: !process.env['CI'],
    timeout: 60_000,
  },
})
