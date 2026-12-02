import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 字体契约（用户 2026-10-19："这个应用的字体改成和 DSH 同款，字体簇大小也跟 DSH 一样"）。
 *
 * 取值来源是 DSH 自己的主题包（`dsh-client-ui-theme`）：
 *   --dsh-font-family-text-default / --ds-font-family-code
 *   --dsw-font-xxxs-11 / xxs-12 / xs-13 / s-14 / base-16 / l-20 / xl-24
 *
 * 这里只钉"跟 DSH 一致"这件事，不钉具体页面怎么用 —— 页面各处的字号仍然走语义 token。
 */
const css = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8')

function token(name: string): string {
  const at = css.indexOf(`--${name}:`)
  expect(at, `找不到 --${name}`).toBeGreaterThan(-1)
  return css.slice(at, css.indexOf(';', at))
}

describe('字体（照 DSH）', () => {
  it('正文字体栈与 DSH 一致：Segoe UI 在 PingFang 前，SF Pro 不再单列', () => {
    const sans = token('font-sans')
    expect(sans).toContain("'Segoe UI'")
    expect(sans.indexOf("'Segoe UI'")).toBeLessThan(sans.indexOf("'PingFang SC'"))
    expect(sans).not.toContain("'SF Pro Text'")
    expect(sans).toContain("'Helvetica Neue'")
  })

  it('等宽字体栈与 DSH 一致：SF Mono 打头', () => {
    const mono = token('font-mono')
    expect(mono.indexOf("'SF Mono'")).toBeLessThan(mono.indexOf("'JetBrains Mono'"))
    expect(mono).toContain("'Fira Code'")
    expect(mono).toContain('Consolas')
  })

  it('字号梯子 7 档：11 / 12 / 13 / 14 / 16 / 20 / 24（2026-10-22 收口）', () => {
    expect(token('text-caption')).toContain('0.6875rem') // 11
    expect(token('text-callout')).toContain('0.75rem') // 12
    // 控件/菜单那一档（DSH 的 xs-13）：菜单行、触发器、模型列表项都用它。
    expect(token('text-control')).toContain('0.8125rem') // 13
    expect(token('text-body')).toContain('0.875rem') // 14（正文/输入框）
    expect(token('text-card')).toContain('1rem') // 16
    expect(token('text-section')).toContain('1.25rem') // 20
    expect(token('text-title')).toContain('1.5rem') // 24
  })

  it('旧别名已清掉：同一档不再有两套名字', () => {
    for (const legacy of [
      'text-label',
      'text-xs',
      'text-sm',
      'text-base',
      'text-md',
      'text-lg',
      'text-xl',
      'text-2xl',
    ]) {
      expect(css, `--${legacy} 应该已经删掉`).not.toContain(`\n  --${legacy}:`)
    }
  })

  it('行高与字号配对：7 档一一对应', () => {
    expect(token('lh-caption')).toContain('16px') // 11
    expect(token('lh-callout')).toContain('18px') // 12
    expect(token('lh-control')).toContain('20px') // 13
    expect(token('lh-body')).toContain('22px') // 14
    expect(token('lh-card')).toContain('24px') // 16
    expect(token('lh-section')).toContain('28px') // 20
    expect(token('lh-title')).toContain('32px') // 24
  })

  it('全站字号只用 7 档裸值（`.dash` 设计稿与品牌字标除外）', () => {
    // 字号要么走 token，要么等于梯子里的某一档；出现 10/15/17/18/19/21/22 这类
    // "看着差不多"的值就会在这一条上红（品牌字标 18 是 DSH 的品牌字，单列例外）。
    const dir = resolve(process.cwd(), 'src/styles')
    const files = readdirSync(dir).filter((f) => f.endsWith('.css') && f !== 'dashboardBuilder.css')
    const scale = new Set(['11', '12', '13', '14', '16', '20', '24'])
    const offenders: string[] = []
    for (const f of files) {
      const text = readFileSync(resolve(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      for (const m of text.matchAll(/(?<![-\w])font-size:\s*(\d+(?:\.\d+)?)px/g)) {
        if (!scale.has(m[1])) offenders.push(`${f}: ${m[1]}px`)
      }
    }
    expect(offenders, '字号请用 --text-* 或梯子里的 7 档；真要例外请在这里列明理由').toEqual([
      'layout.css: 18px', // 品牌字标（DSH 的品牌字 18/600）
    ])
  })
})
