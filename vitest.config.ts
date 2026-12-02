import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'
import { connectorsEntry, internalConnectorsEnabled } from './connectors.config'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      // 内部版 / 公开版的连接器入口（OS-05，判断在 `connectors.config.ts`）。
      '@eidon/connectors': connectorsEntry(__dirname),
    },
  },
  css: {
    // `vitest.config.ts` 是**独立配置**（不加载 vite.config.ts），所以这里要再写一份，
    // 且必须与 vite.config.ts 里的 `css.modules.localsConvention` 一致 ——
    // 否则"测试里 `styles.jobItem` 是 undefined、浏览器里正常"，是最难查的一类漂移。
    modules: { localsConvention: 'camelCaseOnly' },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['src/test/setup.ts'],
    /**
     * 单测的**总预算**给到 15s（默认 5s）。
     *
     * 这不是"为了绿而放宽"：全量并行时（252 个文件 / 10 核）偶尔有重 jsdom 用例
     * 被打过 5s 线，**单独跑都过** —— 本会话攒到三次（`App.queryProvider`、`DatasetDetailPage`，
     * 每次都不是同一个文件），报的都是 `Test timed out in 5000ms`。
     * 真正卡死的用例 15s 照样红，所以放宽的是"负载抖动"这一档，不是掩盖问题。
     * （`findBy*` / `waitFor` 的轮询上限另有 `asyncUtilTimeout`，在 `src/test/setup.ts`。）
     */
    testTimeout: 15_000,
    include: [
      'src/**/*.{test,spec}.{ts,tsx}',
      // 内部连接器的测试：只在内部版跑（公开版 = 目录不在或 `EIDON_PUBLIC=1`）。
      ...(internalConnectorsEnabled(__dirname)
        ? ['connectors-internal/web/**/*.{test,spec}.{ts,tsx}']
        : []),
    ],
    // **坑**：Vitest 3 的默认值是 `css: { include: [] }` —— 一条 CSS 都不处理。
    // 于是 `import styles from './x.module.css'` 得到**空对象**，组件 className 变 undefined，
    // 而文本断言照样绿（假绿）。所以必须显式给 include，并用可读类名（jsdom 里好断言）。
    css: {
      include: [/\.module\.css$/],
      modules: { classNameStrategy: 'non-scoped' },
    },
  },
})
