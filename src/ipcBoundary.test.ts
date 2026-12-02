import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, relative, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * IPC 边界（2026-10-26）。
 *
 * 只有 **lib 的 IPC 适配层**可以调 `invoke`：`lib/*Api.ts`、`lib/ai/rustFetch.ts`
 *（AI 传输层）和 `lib/invoke.ts`。feature / component / product 直接拼命令名会红。
 *
 * 为什么不是只查 import：`invoke<{...}>('cmd')` 的泛型会让 `grep invoke(` 漏掉，
 * 而且别名（`import { invoke as call }`）与命名空间（`ipc.invoke`）也要认。
 * 所以这里用 TypeScript AST 找调用点，不靠字符串。
 */

const require = createRequire(import.meta.url)
const ts = require('typescript') as typeof import('typescript')

const ROOT = process.cwd()
const SRC = resolve(ROOT, 'src')
const CODE = /\.(ts|tsx)$/
const TEST = /\.(test|testkit)\.(ts|tsx)$/

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return walk(full)
    return CODE.test(entry.name) ? [full] : []
  })
}

const FILES = walk(SRC).filter((file) => !TEST.test(file))
const rel = (file: string) => relative(ROOT, file).split(sep).join('/')

function parse(file: string): import('typescript').SourceFile {
  return ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
}

function parseText(name: string, text: string): import('typescript').SourceFile {
  return ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
}

type Bindings = { named: Set<string>; namespaces: Set<string> }

/** 本文件里绑定到 `lib/invoke` 的本地名字（含别名与 `* as`）。 */
function invokeBindings(sf: import('typescript').SourceFile): Bindings {
  const named = new Set<string>()
  const namespaces = new Set<string>()

  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt)) continue
    if (stmt.importClause?.isTypeOnly) continue
    if (!ts.isStringLiteral(stmt.moduleSpecifier)) continue
    if (!/(^|\/)invoke$/.test(stmt.moduleSpecifier.text)) continue

    const clause = stmt.importClause
    if (!clause) continue
    if (clause.name) named.add(clause.name.text)

    const bindings = clause.namedBindings
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        const imported = element.propertyName?.text ?? element.name.text
        if (imported === 'invoke') named.add(element.name.text)
      }
    }
    if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text)
  }

  return { named, namespaces }
}

/** `invoke(...)` / `invoke<T>(...)` / `call(...)` / `ipc.invoke(...)` 的行号。 */
function invokeCalls(sf: import('typescript').SourceFile): number[] {
  const { named, namespaces } = invokeBindings(sf)
  const lines: number[] = []
  const lineOf = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1

  function visit(node: import('typescript').Node) {
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      if (ts.isIdentifier(callee) && named.has(callee.text)) {
        lines.push(lineOf(callee.getStart(sf)))
      }
      if (
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        namespaces.has(callee.expression.text) &&
        callee.name.text === 'invoke'
      ) {
        lines.push(lineOf(callee.getStart(sf)))
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  return lines
}

function isAdapter(file: string): boolean {
  const path = rel(file)
  if (path === 'src/lib/invoke.ts') return true
  // AI 传输层：pi-ai 的 fetch 实现，命令只在这一层出现。
  if (path === 'src/lib/ai/rustFetch.ts') return true
  return /^src\/lib\/(?:.*\/)?[^/]*Api\.ts$/.test(path)
}

describe('IPC · 只从 lib 的适配层出去', () => {
  it('只有 `lib/invoke.ts` 直接 import `@tauri-apps/api/core`', () => {
    const offenders = FILES.filter((file) =>
      /from\s*['"]@tauri-apps\/api\/core['"]/.test(readFileSync(file, 'utf8')),
    )
      .map(rel)
      .filter((path) => path !== 'src/lib/invoke.ts')

    expect(offenders.sort(), '绕过包装层 = ErrorDto 不会被转成 AppInvokeError').toEqual([])
  })

  it('feature / component / product 不许直接调 invoke', () => {
    const offenders = FILES.filter((file) => !isAdapter(file)).flatMap((file) =>
      invokeCalls(parse(file)).map((line) => `${rel(file)}:${line}`),
    )

    expect(
      offenders.sort(),
      '把命令收进 `src/lib/*Api.ts`（参照 clipboardApi），业务代码不拼 Tauri 命令名',
    ).toEqual([])
  })

  it('适配层白名单是窄的（自检）', () => {
    expect(isAdapter(resolve(ROOT, 'src/lib/clipboardApi.ts'))).toBe(true)
    expect(isAdapter(resolve(ROOT, 'src/lib/ai/rustFetch.ts'))).toBe(true)
    expect(isAdapter(resolve(ROOT, 'src/features/import/CreateDatasetWizard.tsx'))).toBe(false)
  })

  it('自检：别名 / 泛型 / 命名空间都认', () => {
    const sample = [
      "import { invoke } from './invoke'",
      "import { invoke as call } from '../lib/invoke'",
      "import * as ipc from './invoke'",
      "invoke('a')",
      "invoke<{ ok: boolean }>('b', { x: 1 })",
      "call('c')",
      "ipc.invoke('d')",
    ].join('\n')

    expect(invokeCalls(parseText('sample.ts', sample))).toEqual([4, 5, 6, 7])
  })
})
