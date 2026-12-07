import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, relative, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 巨函数棘轮（2026-10-26）。
 *
 * 文件行数已有上限（`structure.test.ts` 的 400 行 / `architecture.test.ts` 的 per-file cap），
 * 但 **2,000 行的文件可以只含一个 1,879 行的函数** —— 文件 cap 拦不住这种"巨函数"。
 * 这里按函数量：600 行以上算巨函数，现存 13 个登记在 `BASELINE`，**只许变小**。
 *
 * 为什么用 TypeScript AST：正则数大括号会被字符串/模板里的 `{` 骗；AST 直接拿
 * `node.getStart()` / `node.getEnd()`，并且能认出 `const store = create(...)` 里那种
 * 匿名箭头函数（名字从外层 `VariableDeclaration` 取）。
 *
 * 新增巨函数的处理顺序：先拆成子组件/hook/纯函数；实在拆不动，再登记进来并说明原因。
 */

const require = createRequire(import.meta.url)
const ts = require('typescript') as typeof import('typescript')

const ROOT = process.cwd()
const SRC = resolve(ROOT, 'src')
const CODE = /\.(ts|tsx)$/
const TEST = /\.(test|testkit)\.(ts|tsx)$/
const LIMIT = 600

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return walk(full)
    return CODE.test(entry.name) ? [full] : []
  })
}

const FILES = walk(SRC).filter((file) => !TEST.test(file))
const rel = (file: string) => relative(ROOT, file).split(sep).join('/')

type FunctionInfo = { file: string; name: string; lines: number; start: number }

function parse(file: string, text?: string): import('typescript').SourceFile {
  return ts.createSourceFile(
    file,
    text ?? readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
}

function nameOf(node: import('typescript').Node, sf: import('typescript').SourceFile): string {
  const named = node as
    | import('typescript').FunctionDeclaration
    | import('typescript').FunctionExpression
    | import('typescript').MethodDeclaration
  if (named.name) return named.name.getText(sf)

  let current: import('typescript').Node = node
  while (current.parent) {
    const parent: import('typescript').Node = current.parent
    if (ts.isVariableDeclaration(parent)) return parent.name.getText(sf)
    if (ts.isPropertyAssignment(parent)) return parent.name.getText(sf)
    if (ts.isPropertyDeclaration(parent)) return parent.name.getText(sf)
    if (ts.isSourceFile(parent)) break
    current = parent
  }
  return '<anonymous>'
}

function functionsInText(file: string, text: string): FunctionInfo[] {
  const sf = parse(file, text)
  const lineOf = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1
  const found: FunctionInfo[] = []

  function visit(node: import('typescript').Node) {
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node)
    ) {
      const start = lineOf(node.getStart(sf))
      const end = lineOf(node.getEnd())
      found.push({
        file: rel(resolve(ROOT, file)),
        name: nameOf(node, sf),
        lines: end - start + 1,
        start,
      })
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  return found
}

function collect(): FunctionInfo[] {
  return FILES.flatMap((file) => functionsInText(rel(file), readFileSync(file, 'utf8'))).filter(
    (fn) => fn.lines >= LIMIT,
  )
}

const FOUND = collect()
const keyOf = (fn: FunctionInfo) => `${fn.file}#${fn.name}`

/**
 * 2026-10-26 基线（`pnpm test` 实测）。只许变小。
 * 格式化（Prettier）导致的行数漂移单独处理：先确认 diff 只有换行，再改 cap。
 */
const BASELINE: Record<string, number> = {
  'src/features/modeling/CompositeDatasetWizard.tsx#CompositeDatasetWizard': 1852,
  'src/products/canvas/PageCanvas.tsx#PageCanvas': 1082,
  'src/features/modeling/JoinCanvas.tsx#JoinCanvas': 937,
  'src/products/agent/AgentWindow.tsx#AgentWindow': 726,
  'src/store/agentStore.ts#useAgentStore': 786,
  'src/features/import/DwDetailPanel.tsx#DwDetailPanel': 746,
  'src/components/layout/WorkspaceShell.tsx#WorkspaceShell': 630,
  'src/features/import/CreateDatasetWizard.tsx#CreateDatasetWizard': 694,
  'src/features/modeling/FragmentListDialog.tsx#FragmentListDialog': 609,
  // 2026-11-19：新增「字段角色」一节，顺手把「前缀 / 后缀」那一对拆成 `AffixFields`
  // ——净减 8 行，cap 跟着收（棘轮：只许变小）。同日把角色那一档的本地状态抽成
  // `useRoleChoice`，再减 7 行 → 608。
  'src/features/import/FormatEditor.tsx#FormatEditor': 608,
}

describe('复杂度 · 巨函数只许变小', () => {
  it(`${LIMIT} 行以上的函数必须已登记，且不超过 cap`, () => {
    const offenders = FOUND.filter((fn) => fn.lines >= LIMIT)
      .filter((fn) => {
        const cap = BASELINE[keyOf(fn)]
        return cap === undefined || fn.lines > cap
      })
      .map((fn) => `${keyOf(fn)}: ${fn.lines} 行（cap ${BASELINE[keyOf(fn)] ?? LIMIT}）`)

    expect(
      offenders.sort(),
      '先拆成子组件 / hook / 纯函数；拆不动再登记理由。不要往巨函数里继续加代码',
    ).toEqual([])
  })

  it('基线只许变短：降下来就删条目，cap 收到实际值', () => {
    const byKey = new Map(FOUND.map((fn) => [keyOf(fn), fn]))
    const stale = Object.entries(BASELINE)
      .filter(([key, cap]) => {
        const fn = byKey.get(key)
        return !fn || fn.lines < cap
      })
      .map(([key, cap]) => `${key}: ${byKey.get(key)?.lines ?? '不存在'}（cap ${cap}）`)

    expect(stale.sort(), '已经变小了就把 cap 改小；函数没了就删条目').toEqual([])
  })

  it('自检：能认出函数名与行数', () => {
    const body = Array.from({ length: 605 }, (_, i) => `  const v${i} = ${i}`).join('\n')
    const sample = [
      'export function small() {',
      '  return 1',
      '}',
      'export const big = () => {',
      body,
      '}',
    ].join('\n')

    const found = functionsInText('sample.tsx', sample)
    expect(found.find((fn) => fn.name === 'small')?.lines).toBe(3)
    expect(found.find((fn) => fn.name === 'big')?.lines).toBeGreaterThan(LIMIT)
  })
})
