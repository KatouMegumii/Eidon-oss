import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 演进协议守卫（2026-10-29，交付计划 ⑤）。
 *
 * 方向 ⑤ 的三样东西全是**文档**，而文档最容易"写了但没人用、用了但字段缺"。
 * 这条守卫把它们变成可检查的：
 *
 * 1. `ENGINEERING.md` §2.4 必须有**三段 SOP**（加 token / 加原语 / 加页面），每段 ≥4 步；
 * 2. `.github/pull_request_template.md` 必须有**四条 DoD** 与四条门禁命令；
 * 3. CI 必须跑 `size` 与 `e2e`。
 *
 * 为什么要它：这几样东西"缺了"不会有任何症状 —— 直到某次改动绕过了流程。
 * 反向验证：删掉 PR 模板里一条 DoD / 改掉 SOP 标题 / 把 CI 的 `pnpm size` 删掉 → 都会红。
 */

const ROOT = process.cwd()
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

const engineering = read('docs/ENGINEERING.md')
const pr = read('.github/pull_request_template.md')

/**
 * 取某个标题到**下一个同级/更高级标题**之间的内容。必须跳过代码围栏：
 * 围栏里的 markdown 可能自带 `##` 标题，按行切会把一节从中间截断（踩过）。
 */
function section(doc: string, heading: string): string {
  const start = doc.indexOf(heading)
  expect(start, `找不到 ${heading}`).toBeGreaterThan(-1)
  const level = /^#+/.exec(heading)?.[0].length ?? 2
  const lines = doc.slice(start + heading.length).split('\n')
  const out: string[] = []
  let fence = false
  for (const line of lines) {
    if (/^\s*```/.test(line)) fence = !fence
    else if (!fence && /^#{1,6}\s/.test(line)) {
      const nextLevel = /^#+/.exec(line)?.[0].length ?? 6
      if (nextLevel <= level) break
    }
    out.push(line)
  }
  return out.join('\n')
}

describe('演进协议 · 三个 SOP', () => {
  const s4 = section(engineering, '### 2.4 Three SOPs')

  it('三段 SOP 都在，且各自有 ≥4 步', () => {
    for (const name of ['Add a token', 'Add a primitive', 'Add a page']) {
      const at = s4.indexOf(`**${name}`)
      expect(at, `缺 SOP：${name}`).toBeGreaterThan(-1)
      const block = s4.slice(at)
      const nextSop = block.indexOf('**Add a', 1)
      const body = nextSop === -1 ? block : block.slice(0, nextSop)
      const steps = body.match(/^\d\. /gm) ?? []
      expect(steps.length, `${name} 的步骤少于 4 步`).toBeGreaterThanOrEqual(4)
    }
  })

  it('SOP 指向守卫总表（新增守卫必须登记 + 反向验证）', () => {
    expect(s4).toMatch(/guard table \(§9\)/)
  })
})

describe('演进协议 · 任务 DoD', () => {
  it('PR 模板含四条 DoD + 四条门禁命令', () => {
    for (const item of ['pnpm verify', 'No new debt', 'Visual values use tokens', 'Docs updated']) {
      expect(pr, `PR 模板缺 DoD：${item}`).toContain(item)
    }
    for (const cmd of ['pnpm guards', 'pnpm verify', 'pnpm size', 'pnpm e2e']) {
      expect(pr, `PR 模板缺门禁命令：${cmd}`).toContain(cmd)
    }
    const boxes = pr.match(/^- \[ \] /gm) ?? []
    expect(boxes.length, 'DoD 勾选项少于 4 条').toBeGreaterThanOrEqual(4)
  })
})

describe('演进协议 · 交付出口必须进 CI', () => {
  const ci = read('.github/workflows/ci.yml')

  it('CI 跑 size 与 e2e（否则"出口"只在本机成立）', () => {
    // 2026-10-29 复核时发现的真实缺口：`size` / `e2e` 只在本地跑，CI 不跑。
    // 本地门禁不进 CI，三个月后一定衰减 —— 这条就是防止它们被悄悄拿掉。
    expect(ci, 'CI 没跑首屏体积预算（pnpm size）').toMatch(/run:\s*pnpm size/)
    expect(ci, 'CI 没跑 e2e（pnpm e2e）').toMatch(/run:\s*pnpm e2e/)
  })

  it('CI 装了 Playwright 浏览器（否则 e2e 在 runner 上起不来）', () => {
    expect(ci, 'CI 没装 Playwright 浏览器').toMatch(/playwright install/)
  })
})
