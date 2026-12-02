import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 结构守卫（2026-10-22；尺寸上限见 `docs/ENGINEERING.md` §2.5）。
 *
 * 三件事，全部是**静态扫描**（跑 ~0.2s，不需要 jsdom）：
 *
 * 1. **依赖方向**：内核（lib / store / hooks / context）不许反向依赖 UI（pages / components / router），
 *    组件不许依赖页面，store 不许依赖组件 —— 目标拓扑见审计文档 §3.2。
 * 2. **零消费者**：新加一个没人 import 的文件会红（死代码不再悄悄留在树里）。
 * 3. **新文件上限**：400 行。表里的 34 个是历史欠账，只许变短、不许新增；
 *    某个文件降到 400 以下后，必须把它从表里删掉（否则第二条用例会红）。
 *
 * 白名单是**只许变短**的：如果某条越界边已经修好、白名单里还留着，用例会红，逼着人删条目。
 * 这不是洁癖 —— 本仓已经回退过（select 清零后涨回 14 处、控件高 9 档、z-index 26 种值）。
 */

const ROOT = process.cwd()
const SRC = resolve(ROOT, 'src')
const CODE = /\.(ts|tsx)$/
const TEST = /\.test\.(ts|tsx)$/
/** testkit 只被测试引用，是显式的测试入口；不算“零消费者”。 */
const TESTKIT = /\.testkit\.(ts|tsx)$/

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else if (CODE.test(entry.name)) out.push(full)
  }
  return out
}

const FILES = walk(SRC)
const SOURCE = FILES.filter((f) => !TEST.test(f))
const rel = (p: string) => relative(ROOT, p).split(sep).join('/')

/** 静态 import / `import(...)` / re-export 的 `from '...'`，解析到真实文件。 */
function importsOf(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  const out: string[] = []
  for (const m of text.matchAll(/(?:from\s*|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)) {
    const spec = m[1]
    let base: string
    if (spec.startsWith('.')) base = resolve(dirname(file), spec)
    else if (spec.startsWith('@/')) base = resolve(SRC, spec.slice(2))
    else continue
    const hit = [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      join(base, 'index.ts'),
      join(base, 'index.tsx'),
    ].find((p) => existsSync(p) && statSync(p).isFile())
    if (hit) out.push(hit)
  }
  return out
}

const EDGES = SOURCE.flatMap((f) => importsOf(f).map((t) => ({ from: rel(f), to: rel(t) })))
const edgeKey = (from: string, to: string) => `${from} -> ${to}`

describe('结构 · 功能切片内部（depcruise 表达不了的"同一 feature 内"约束）', () => {
  it('features 内部不许互相 import 内部文件（只能走 index.ts）', () => {
    const featuresRoot = join(SRC, 'features')
    if (!existsSync(featuresRoot)) return
    const violations = EDGES.filter((e) => {
      const a = /^src\/features\/([^/]+)\//.exec(e.from)
      const b = /^src\/features\/([^/]+)\//.exec(e.to)
      return a && b && a[1] !== b[1] && !/\/index\.(ts|tsx)$/.test(e.to)
    }).map((e) => edgeKey(e.from, e.to))
    expect([...new Set(violations)].sort(), '跨 feature 只能 import 对方的 index.ts').toEqual([])
  })
})

describe('结构 · 查询缓存的 key 只有一个出处（2026-11-04）', () => {
  it('源码里不许内联写 key 数组：一律走 `lib/queryKeys.ts` 的 `queryKeys` / `queryScopes`', () => {
    // 内联 key 抄两份就会对不上：`['project-datasets']` 这种前缀写错一个字，失效就静默落空
    const INLINE = /(?:queryKey\s*:|QueryData\s*(?:<[^>]*>)?\s*\()\s*\[/
    const violations = SOURCE.map(rel).filter(
      (f) => f !== 'src/lib/queryKeys.ts' && INLINE.test(readFileSync(resolve(ROOT, f), 'utf8')),
    )
    expect(violations, 'key 写进 queryKeys.ts，再从那里引用').toEqual([])
  })

  it('已经搬进 query 的服务端读取，`store/` 里不许再调一遍（会长出第二份副本）', () => {
    // 每搬完一类就加一行
    const MOVED = [
      /\bprojectApi\.list\b/, // 第 2 步：项目列表
      /\bpageApi\.list\b/, // 第 3 步：项目的页面
      /\bagentSessionApi\.list\(\s*[^)\s]/, // 第 3 步：项目的对话（不带参数的全局列表还归 agentStore）
      /\bimportJobApi\.(listAll|list|listForProject)\b/, // 第 4 步：导入任务
    ]
    const violations = SOURCE.map(rel).filter((f) => {
      if (!f.startsWith('src/store/')) return false
      const text = readFileSync(resolve(ROOT, f), 'utf8')
      return MOVED.some((re) => re.test(text))
    })
    expect(
      violations,
      '读这份数据走 hooks 里的 useQuery，非 React 代码读 queryClient 缓存',
    ).toEqual([])
  })

  it('第 5 步搬走的读取只在 query 定义里调（组件里不许再 effect 取数，会长出第二份副本）', () => {
    const READS: [RegExp, string][] = [
      [/\bdatasetApi\.listVersionFields\(/, 'src/lib/versionQueries.ts'],
    ]
    const violations = SOURCE.map(rel).flatMap((f) => {
      const text = readFileSync(resolve(ROOT, f), 'utf8')
      return READS.filter(([re, home]) => f !== home && re.test(text)).map(([re]) => `${f} ${re}`)
    })
    expect(violations, '用 lib 里的 query 定义（useQuery / queryClient）').toEqual([])
  })
})

describe('结构 · 零消费者', () => {
  it('没有"没人 import"的源文件（入口 / 路由页 / 测试设置除外）', () => {
    const ENTRY = new Set([
      'src/app/main.tsx',
      'src/app/App.tsx',
      'src/app/router.tsx',
      'src/test/setup.ts',
      'src/vite-env.d.ts',
      // 公开版的连接器入口：经 Vite 别名 `@eidon/connectors` 引用，不是相对路径 import（OS-05）
      'src/connectors/none.ts',
    ])
    const inbound = new Map<string, number>()
    for (const e of EDGES) inbound.set(e.to, (inbound.get(e.to) ?? 0) + 1)
    const dead = SOURCE.map(rel).filter(
      (p) =>
        !ENTRY.has(p) && !p.startsWith('src/pages/') && !TESTKIT.test(p) && !(inbound.get(p) ?? 0),
    )
    expect(dead.sort(), '这些文件没有任何消费者：要么接进流程，要么删掉').toEqual([])
  })
})

describe('结构 · 新文件上限', () => {
  /**
   * 历史欠账（>400 行）。只许变短：降到 400 以下就把它从表里删掉。
   *
   * 2026-10-23：`useCanvasEditor` / `useCredentialsPage` 不是代码变多，是 Prettier 把长行
   * 拆开后越过了 400 线（372→472 / 396→406）。两者的 per-file cap 收在
   * `components/architecture.test.ts` 的 `LIMITS` 里；等下一刀拆完，两处一起删。
   */
  const BASELINE = new Set<string>([
    'src/features/modeling/CompositeDatasetWizard.tsx',
    'src/products/canvas/PageCanvas.tsx',
    'src/features/import/DataVersionPreview.tsx',
    'src/features/modeling/JoinCanvas.tsx',
    'src/lib/joinBuilder.ts',
    'src/store/agentStore.ts',
    'src/products/agent/AgentWindow.tsx',
    'src/features/modeling/FieldEditCard.tsx',
    'src/components/controls/ColorPicker.tsx',
    'src/features/import/FormatEditor.tsx',
    'src/components/layout/WorkspaceShell.tsx',
    'src/features/import/DwDetailPanel.tsx',
    'src/features/import/SqlMonacoEditor.tsx',
    'src/features/import/CreateDatasetWizard.tsx',
    'src/features/modeling/FragmentListDialog.tsx',
    'src/products/canvas/DashInspector.tsx',
    'src/lib/pageEditor/canvas.ts',
    'src/lib/ai/transcript.ts',
    'src/components/layout/ProjectSidebarList.tsx',
    'src/features/datasets/components/DatasetLineage.tsx',
    'src/features/modeling/JoinCards.tsx',
    'src/products/canvas/DashToolbar.tsx',
    'src/lib/displayFormat.ts',
    'src/products/agent/TurnRail.tsx',
    'src/lib/pageEditor/groups.ts',
    // Prettier 换行导致的越线（见上），cap 在 architecture.test.ts
    'src/products/canvas/useCanvasEditor.tsx',
  ])
  const LIMIT = 400
  const lines = (p: string) => readFileSync(resolve(ROOT, p), 'utf8').split('\n').length - 1

  it(`新文件不得超过 ${LIMIT} 行（历史欠账见 BASELINE）`, () => {
    const offenders = SOURCE.map(rel)
      .filter((p) => !BASELINE.has(p) && lines(p) > LIMIT)
      .map((p) => `${p}（${lines(p)} 行）`)
    expect(
      offenders.sort(),
      '新东西请拆成几个小文件；确实拆不动，先在 PR 里写清理由并登记进 BASELINE',
    ).toEqual([])
  })

  it('历史欠账降到上限以下后必须从 BASELINE 删掉（棘轮只许变短）', () => {
    const stale = [...BASELINE].filter((p) => !existsSync(resolve(ROOT, p)) || lines(p) <= LIMIT)
    expect(stale.sort(), '这些文件已经不在名单该有的样子了：删掉条目，让棘轮收一格').toEqual([])
  })
})
