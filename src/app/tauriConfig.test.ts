import { readdirSync, readFileSync } from 'node:fs'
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
 * 4. **远端页面没有 IPC**（S6 浏览器登录）。登录窗口加载的是第三方网站：capability 里不许有
 *    `remote`，任何 capability 的 `windows` 都不许匹配登录窗口 / 隐藏会话窗口的标签前缀
 *    （前缀从 `services/browser_session/mod.rs` 读，改名不会让这条悄悄失效）。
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

const CAP_DIR = resolve(ROOT, 'src-tauri/capabilities')
const capabilities = readdirSync(CAP_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => ({
    file: f,
    cap: JSON.parse(readFileSync(resolve(CAP_DIR, f), 'utf8')) as {
      windows?: string[]
      webviews?: string[]
      remote?: unknown
    },
  }))
const sessionRs = readFileSync(
  resolve(ROOT, 'src-tauri/src/services/browser_session/mod.rs'),
  'utf8',
)
const labelPrefix = (name: string) => {
  const m = new RegExp(`pub const ${name}: &str = "([^"]+)"`).exec(sessionRs)
  expect(m, `找不到 ${name}`).not.toBeNull()
  return m![1]
}
/** Tauri capability 的 `windows` / `webviews` 是 glob：`*` 匹配任意一串。 */
const globMatches = (pattern: string, label: string) =>
  new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(label)

describe('远端页面没有 IPC（S6 浏览器登录）', () => {
  it('有 capability 文件可查（目录挪了这条要跟着改）', () => {
    expect(capabilities.length).toBeGreaterThan(0)
  })

  it('任何 capability 都没有 remote（不给远端地址开 IPC）', () => {
    for (const { file, cap } of capabilities) {
      expect(cap.remote, `${file} 里出现了 remote`).toBeUndefined()
    }
  })

  it('任何 capability 的 windows / webviews 都匹配不到登录窗口与隐藏会话窗口', () => {
    const labels = [
      `${labelPrefix('LOGIN_LABEL_PREFIX')}conn-0123abcd`,
      `${labelPrefix('HIDDEN_LABEL_PREFIX')}restore-conn-0123abcd`,
      `${labelPrefix('HIDDEN_LABEL_PREFIX')}clear-conn-0123abcd`,
    ]
    for (const { file, cap } of capabilities) {
      for (const pattern of [...(cap.windows ?? []), ...(cap.webviews ?? [])]) {
        for (const label of labels) {
          expect(globMatches(pattern, label), `${file} 的 "${pattern}" 匹配到了 ${label}`).toBe(
            false,
          )
        }
      }
    }
  })

  it('glob 判定本身靠得住（* 能匹配，别的字符按字面）', () => {
    expect(globMatches('*', 'browser-login-x')).toBe(true)
    expect(globMatches('browser-*', 'browser-login-x')).toBe(true)
    expect(globMatches('main', 'browser-login-x')).toBe(false)
    expect(globMatches('ma.n', 'main')).toBe(false)
  })
})
