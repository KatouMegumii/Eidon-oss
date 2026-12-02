import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 交付配置守卫（2026-10-29，交付计划 ④「安全默认」）。
 *
 * 钉三件"改了会静默出事"的配置：
 *
 * 1. **生产包必须关 DevTools**。开着的包 = 任何拿到安装包的人都能打开控制台，
 *    把所有 IPC 命令与内部状态看一遍。开发时 Tauri 的 debug 构建自带 DevTools，
 *    不靠这个开关，所以关掉不影响 `tauri dev`。
 * 2. **不许半吊子加自动更新**。`tauri-plugin-updater` 一旦加进来就必须配密钥与更新源，
 *    只加插件不配源 = 应用每次启动都去问一个不存在的地址。自动更新属**发布轨道**
 *    要加就整条一起加，并且同步改这条断言。
 * 3. **CSP 可以还是 `null`，但必须"有人认领"**。`null` = 没有策略；它不是"没问题"，
 *    而是一个**写明了的已知缺口**（`docs/ENGINEERING.md` §3 的 CSP 那一条，公开与私有仓库都有这份文档）。
 *    哪天那条说明被删了，这条会红 —— 逼着"要么补策略、要么写清楚为什么不做"。
 */

const ROOT = process.cwd()
const conf = JSON.parse(readFileSync(resolve(ROOT, 'src-tauri/tauri.conf.json'), 'utf8')) as {
  app?: { windows?: { devtools?: boolean }[]; security?: { csp?: string | null } }
  plugins?: Record<string, unknown>
}
const cargo = readFileSync(resolve(ROOT, 'src-tauri/Cargo.toml'), 'utf8')
const engineering = readFileSync(resolve(ROOT, 'docs/ENGINEERING.md'), 'utf8')

describe('交付配置', () => {
  it('生产包的 DevTools 是关的', () => {
    const devtools = conf.app?.windows?.map((w) => w.devtools)
    expect(devtools, '找不到 app.windows[].devtools').toBeDefined()
    expect(
      devtools?.every((d) => d === false),
      '有窗口把 devtools 打开了',
    ).toBe(true)
  })

  it('自动更新没有被"半吊子"加进来（插件与配置必须同时在，或同时不在）', () => {
    const hasPlugin = /tauri-plugin-updater/.test(cargo)
    const hasConfig = Boolean(conf.plugins?.['updater'])
    expect(
      hasPlugin === hasConfig,
      hasPlugin
        ? 'Cargo.toml 有 updater，但 tauri.conf.json 没配 endpoints/pubkey'
        : 'tauri.conf.json 配了 updater，但 Cargo.toml 没装插件',
    ).toBe(true)
    // 现在两样都没有 —— 这是有意的（发布轨道）。要加就整条一起加。
    expect(hasPlugin).toBe(false)
  })

  it('CSP 若仍是 null，则必须在 ENGINEERING §3 里写明（不许静默背着）', () => {
    const csp = conf.app?.security?.csp
    if (csp === null || csp === undefined) {
      const rules = engineering.slice(
        engineering.indexOf('## 3. Hard rules'),
        engineering.indexOf('## 4. '),
      )
      expect(rules, 'CSP 还是 null，但 ENGINEERING §3 里没有写明这一项').toMatch(
        /CSP is still `null`/,
      )
    } else {
      expect(typeof csp).toBe('string')
      expect(csp.length).toBeGreaterThan(0)
    }
  })
})
