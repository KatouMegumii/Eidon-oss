import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, relative, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 内联样式不许自带视觉值（2026-10-26）。
 *
 * 为什么要有它：`subProductTokens.test.ts` / `spacingGrid.test.ts` 都**只扫 `.css`**，
 * 于是 `DashInspector.tsx` 里 `style={{ fontSize: 11, color: '#8e9caf' }}` 一路躲过了
 * 21 条守卫 —— 画布那条"0 hex / 0 数字字号"的断言看着是绿的，因为它只读
 * `dashboardBuilder.css` 这一个文件。**"少扫一个文件"和"通过"在输出上没有区别**，
 * 所以这条守卫补的是那个盲区：视觉值只能来自 token / 样式表，`style={{}}` 里只许放
 * **几何与运行时数据**（宽高、位移、缩放、进度百分比、树缩进）。
 *
 * 口径（四条，跟子产品那条同一个四分类）：
 * - **静态颜色字面量**：`'#8e9caf'` / `'rgb(0 0 0 / 20%)'` / `` `#fff` `` → 违规；
 *   `rgba(stop.c)`、`` `hsl(${hue}, 100%, 50%)` `` 这类**带插值/函数调用**的是运行时算色
 *   （ColorPicker 就是），放行。
 * - **数字字号**：`fontSize: 11` → 违规；`fontSize: 'var(--text-body)'` / `fontSize: p.size` 放行。
 * - **数字圆角**：`borderRadius: 4` → 违规；`borderRadius: p.radius` / `'50%'` 放行。
 * - **字面量字体**：`fontFamily: 'Inter, sans-serif'` → 违规；`'var(--font-sans)'` 放行。
 *
 * 为什么连"扫到了几个"也断言：AST 一旦解析不出 JSX（改错 ScriptKind、正则写错），
 * 违规数组同样是空的 —— 那时候"通过"是假的。所以要求扫描到的 style 对象数不低于一个地板。
 */

const require = createRequire(import.meta.url)
const ts = require('typescript') as typeof import('typescript')

const ROOT = process.cwd()
const SRC = resolve(ROOT, 'src')
const TEST_FILE = /\.(test|testkit)\.(ts|tsx)$/
// 至少这么多 `style={{ … }}` 才算"扫到了"（当前实测 100+；掉下来就是扫描逻辑坏了）
const SCAN_FLOOR = 80

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return walk(full)
    return entry.name.endsWith('.tsx') && !TEST_FILE.test(entry.name) ? [full] : []
  })
}

const FILES = walk(SRC)
const rel = (file: string) => relative(ROOT, file).split(sep).join('/')

const STATIC_COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla)\s*\(/i

type Violation = { at: string; what: string }

function check(file: string): { scanned: number; violations: Violation[] } {
  const text = readFileSync(file, 'utf8')
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const violations: Violation[] = []
  let scanned = 0

  const at = (node: import('typescript').Node) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
    return `${rel(file)}:${line + 1}`
  }

  const visitStyleObject = (obj: import('typescript').ObjectLiteralExpression) => {
    scanned += 1

    const scanColorLiterals = (node: import('typescript').Node) => {
      // 静态字符串：'#fff' / 'rgb(0 0 0 / 20%)' / 无插值模板 `#fff`
      const literal =
        ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node : null
      if (literal && STATIC_COLOR.test(literal.text)) {
        violations.push({ at: at(literal), what: `静态颜色 ${literal.getText(sf)}` })
      }
      ts.forEachChild(node, scanColorLiterals)
    }
    scanColorLiterals(obj)

    const scanProps = (node: import('typescript').Node) => {
      if (ts.isPropertyAssignment(node)) {
        const name = node.name.getText(sf).replace(/['"]/g, '')
        const init = node.initializer
        if (name === 'fontSize' && ts.isNumericLiteral(init)) {
          violations.push({ at: at(node), what: `数字字号 ${name}: ${init.getText(sf)}` })
        }
        if (name === 'borderRadius' && ts.isNumericLiteral(init)) {
          violations.push({ at: at(node), what: `数字圆角 ${name}: ${init.getText(sf)}` })
        }
        if (
          name === 'fontFamily' &&
          (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) &&
          !init.text.trim().startsWith('var(')
        ) {
          violations.push({ at: at(node), what: `字面量字体 ${name}: ${init.getText(sf)}` })
        }
      }
      ts.forEachChild(node, scanProps)
    }
    scanProps(obj)
  }

  const visit = (node: import('typescript').Node) => {
    if (
      ts.isJsxAttribute(node) &&
      node.name.getText(sf) === 'style' &&
      node.initializer &&
      ts.isJsxExpression(node.initializer)
    ) {
      const expr = node.initializer.expression
      if (expr && ts.isObjectLiteralExpression(expr)) visitStyleObject(expr)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)

  return { scanned, violations }
}

const RESULTS = FILES.map(check)
const VIOLATIONS = RESULTS.flatMap((r) => r.violations)
const SCANNED = RESULTS.reduce((sum, r) => sum + r.scanned, 0)

describe('内联样式不许自带视觉值（只有 token / 样式表能决定长相）', () => {
  it('扫到的 style 对象够多（防止扫描逻辑静默失效）', () => {
    expect(
      SCANNED,
      '内联样式扫描器没扫到东西 —— 先修扫描逻辑，别让这条守卫假绿',
    ).toBeGreaterThanOrEqual(SCAN_FLOOR)
  })

  it('没有静态颜色字面量 / 数字字号 / 数字圆角 / 字面量字体', () => {
    expect(
      VIOLATIONS.map((v) => `${v.at}  ${v.what}`),
      '内联 style 只放几何与运行时数据；颜色走 token（var(--text-secondary)），字号走 var(--text-caption)',
    ).toEqual([])
  })

  it('动态几何仍然允许（宽度 / 位移 / 缩放 / 进度 / 缩进）', () => {
    // 反向证明这条守卫不是"一刀切禁掉 style"：PageCanvas 里有大量几何内联样式
    const canvas = RESULTS[FILES.findIndex((f) => f.endsWith('/products/canvas/PageCanvas.tsx'))]
    expect(canvas.scanned).toBeGreaterThan(0)
    expect(canvas.violations).toEqual([])
  })
})
