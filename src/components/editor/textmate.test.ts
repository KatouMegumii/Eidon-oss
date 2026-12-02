import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { colorizeSql, ensureTextmateReady, setTextmateTheme } from './textmate'
import { loadVscodeThemes } from '../../assets/vscode-themes/index'

/**
 * 验证 textmate.ts 在浏览器/Vite 环境下的真实路径：
 *  - vscode-textmate / vscode-oniguruma 是 CommonJS/UMD，经 Vite 的 CJS interop
 *    以命名导入被正确解析（Node ESM 的 `Named export not found` 在这里必须通过）。
 *  - ensureTextmateReady 实际 fetch WASM 并实例化（mock fetch 返回真实 onig.wasm）。
 *  - colorizeSql 的输出颜色与本地 VS Code GitHub Dark 一致。
 */

const wasmBytes = readFileSync(
  resolve(process.cwd(), 'node_modules/vscode-oniguruma/release/onig.wasm'),
)

async function mockFetch(): Promise<void> {
  const realFetch = globalThis.fetch
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: Parameters<typeof fetch>[0]) => {
      if (String(url).includes('onig.wasm')) {
        const buf = wasmBytes.buffer.slice(
          wasmBytes.byteOffset,
          wasmBytes.byteOffset + wasmBytes.byteLength,
        )
        return new Response(buf as ArrayBuffer)
      }
      return realFetch(url)
    }),
  )
}

const SAMPLE = "SELECT COUNT(*) AS uv FROM t WHERE channel = 'x' -- comment"

function colorOf(spans: { text: string; color?: string }[], needle: string): string | undefined {
  return spans.find((s) => s.text.includes(needle))?.color
}

describe('TextMate SQL colorize (GitHub Dark)', () => {
  beforeAll(async () => {
    await mockFetch()
    await ensureTextmateReady()
  })
  afterAll(() => {
    vi.unstubAllGlobals()
  })
  it('colors keywords / functions / strings / comments / identifiers matching VS Code GitHub Dark', () => {
    const theme = loadVscodeThemes().find((t) => t.id === 'github-dark')
    if (!theme) throw new Error('github-dark theme missing')
    const fg = theme.colors['editor.foreground']

    const spans = colorizeSql(SAMPLE, theme.tokenColors, fg)
    // 拼接后覆盖到每个 token（不因 token 边界丢字符）
    expect(spans.map((s) => s.text).join('')).toBe(SAMPLE)

    const R = (h?: string) => (h || '').replace('#', '').toUpperCase()
    // keyword → #f97583；函数 → #79b8ff；字符串 → #9ecbff；注释 → #6a737d
    expect(R(colorOf(spans, 'SELECT'))).toBe('F97583')
    expect(R(colorOf(spans, 'COUNT'))).toBe('79B8FF')
    expect(R(colorOf(spans, "'x'"))).toBe('9ECBFF')
    expect(R(colorOf(spans, 'comment'))).toBe('6A737D')
    // 裸标识符 channel → 默认前景（editor.foreground）
    expect(colorOf(spans, 'channel')).toBe(fg)
  })

  it('setTextmateTheme returns a Monaco-ColorId-aligned colorMap (0=None/1=DefaultFg/2=DefaultBg)', () => {
    const theme = loadVscodeThemes().find((t) => t.id === 'github-dark')
    if (!theme) throw new Error('github-dark theme missing')
    const colorMap = setTextmateTheme(theme.tokenColors)
    expect(colorMap.length).toBeGreaterThan(4)
    expect(colorMap[0]).toBeUndefined()
    expect(colorMap[1]).toBe('#000000') // vscode-textmate 默认前景占位
    expect(colorMap[2]).toBe('#FFFFFF') // 默认背景占位
  })

  it('merges the include chain so 2026-dark inherits base rules (operator gray, number green)', () => {
    // 关键回归：2026-dark include dark_modern → dark_plus → dark_vs。若不合并 base，
    // `=` 会命中 2026 自己的 keyword(红) 而 `50` 命中 constant(蓝)；合并后 `=` 走
    // dark_vs 的 keyword.operator(#d4d4d4 灰)、`50` 走 constant.numeric(#b5cea8 绿)。
    const theme = loadVscodeThemes().find((t) => t.id === '2026-dark')
    if (!theme) throw new Error('2026-dark theme missing')
    const fg = theme.colors['editor.foreground']
    expect(theme.tokenColors.length).toBeGreaterThan(100) // 已合并 base，不再只有 53 条

    const spans = colorizeSql('WHERE dt = CURRENT_DATE LIMIT 50', theme.tokenColors, fg)
    const R = (h?: string) => (h || '').replace('#', '').toUpperCase()
    expect(R(colorOf(spans, '='))).toBe('D4D4D4') // keyword.operator → 灰（来自 dark_vs）
    expect(R(colorOf(spans, '50'))).toBe('B5CEA8') // constant.numeric → 绿（来自 dark_vs）
    expect(R(colorOf(spans, 'WHERE'))).toBe('FF7B72') // keyword → 红（2026 自己）
  })
})
