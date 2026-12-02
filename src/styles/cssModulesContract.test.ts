import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, relative, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const ts = require('typescript') as typeof import('typescript')

/**
 * §10 B 档：原语样式与组件同目录（2026-11-03 起）。
 *
 * 两个坑，都是这一轮踩出来/量出来的：
 *
 * ① **类名哈希以后，别处按类名写的引用在真机上静默失效**，而 jsdom 里
 *    （vitest 配了 `classNameStrategy: 'non-scoped'`）测试照样全绿。
 *    搬家那一轮（第 1 步）用 `generateScopedName: '[local]'` 保住了原名，代价是隔离只靠自觉；
 *    2026-11-03 第 2 步把跨文件引用全部清掉（`.dash .splitbar--static`、`.fcard__add.iconbtn`、
 *    `.ai-usage-pop.pop`、`closest('.splitbar')`、手拼的 `badge badge--gray`……）之后改成哈希。
 *    原来那条"必须是 `[local]`"的守卫换成了下面两条：配置确实哈希 + **全仓静态扫描**，
 *    任何非模块 CSS 选择器、任何非测试代码里的类名字符串碰到模块类名就红。
 *
 * ② **`localsConvention` 不能只写在 vitest 里**。试点 `tasks.module.css` 就是这么翻的车：
 *    vitest 里 `styles.jobItem` 有值（配置了 `camelCaseOnly`），`vite.config.ts` 里什么都没有，
 *    真实构建产出 `const styles = {}` —— 任务中心的行在真机上**一个类名都没有**。
 *    这里直接读构建配置断言两处一致。
 */
const ROOT = process.cwd()
const CONTROLS_CSS = readFileSync(resolve(ROOT, 'src/styles/controls.css'), 'utf8')
/**
 * 配置按**文本**断言，不 `import '../../vite.config'`：那个 import 会把 esbuild 拉进 jsdom，
 * 直接报 "new TextEncoder().encode('') instanceof Uint8Array is incorrectly false"（实测）。
 */
const VITE_CONFIG = readFileSync(resolve(ROOT, 'vite.config.ts'), 'utf8')
const VITEST_CONFIG = readFileSync(resolve(ROOT, 'vitest.config.ts'), 'utf8')

/** 已按 §10 B 档搬完的原语：组件名 / 模块文件 / 必须在模块里出现的选择器。 */
const MOVED: Array<{ name: string; file: string; selectors: string[] }> = [
  {
    name: 'Badge',
    file: 'src/components/controls/Badge.module.css',
    selectors: ['.badge {', '.badge--gray {', '.badge--rect {'],
  },
  {
    name: 'CollapsibleSection',
    file: 'src/components/controls/CollapsibleSection.module.css',
    selectors: ['.collapse-head {', '.collapse-toggle {'],
  },
  {
    name: 'Switch',
    file: 'src/components/controls/Switch.module.css',
    selectors: ['.switch {', '.switch--sm {', ".switch[aria-checked='true'] {"],
  },
  {
    name: 'IconButton',
    file: 'src/components/controls/IconButton.module.css',
    selectors: ['.iconbtn {', '.iconbtn--primary {', '.iconbtn--md {'],
  },
  {
    name: 'Popover',
    file: 'src/components/controls/Popover.module.css',
    selectors: ['.pop {'],
  },
  {
    name: 'Button',
    file: 'src/components/controls/Button.module.css',
    selectors: ['.btn {', '.btn--primary {', '.btn--sm {'],
  },
  {
    name: 'Splitter',
    file: 'src/components/controls/Splitter.module.css',
    selectors: ['.splitbar--row {', '.splitbar--col {', '.splitbar--row::before {'],
  },
  {
    name: 'Input',
    file: 'src/components/controls/Input.module.css',
    selectors: ['.field-input--panel {'],
  },
]

describe('§10 B 档 · 原语样式与组件同目录', () => {
  it('搬走的原语：模块文件在、样式在、controls.css 里不再有第二份', () => {
    for (const { name, file, selectors } of MOVED) {
      expect(existsSync(resolve(ROOT, file)), `${name} 的 module 文件不见了`).toBe(true)
      const css = readFileSync(resolve(ROOT, file), 'utf8')
      for (const sel of selectors) {
        expect(css, `${file} 里少了 ${sel}`).toContain(sel)
        expect(CONTROLS_CSS, `controls.css 里还有 ${sel} 的第二份（${name}）`).not.toContain(
          `\n${sel}`,
        )
      }
    }
  })

  it('构建配置：模块类名哈希成 `原名_m<6 位>`，且 style-diff 按同一个形状归一', () => {
    expect(VITE_CONFIG, 'vite.config.ts 少了 css.modules 配置').toContain('modules: {')
    expect(VITE_CONFIG).toContain('generateScopedName: scopedName,')
    expect(VITE_CONFIG).not.toContain("'[local]'")
    expect(VITE_CONFIG).toContain(
      "return `${name}_m${createHash('sha256').update(file).digest('hex').slice(0, 6)}`",
    )
    // 改了尾巴形状却忘了 style-diff：基线与改动两边的 portal 键、元素标签会全部对不上
    const snapshot = readFileSync(resolve(ROOT, 'scripts/style-diff/snapshot.mjs'), 'utf8')
    expect(snapshot).toContain("const bare = (c) => c.replace(/_m[0-9a-f]{6}$/, '')")
  })

  it('构建配置与测试配置对 localsConvention 的口径一致', () => {
    expect(VITE_CONFIG).toContain("localsConvention: 'camelCaseOnly'")
    // vitest 那份是独立配置（不加载 vite.config.ts），口径必须一样，否则"测试里是驼峰、
    // 真机上全是 undefined" —— 反着坏同样静默。
    expect(VITEST_CONFIG).toContain("localsConvention: 'camelCaseOnly'")
  })
})

/**
 * 模块里的类名在 `camelCaseOnly` 下必须**互不撞名**（2026-11-03 实测踩到）。
 *
 * 迁移 Button 时发现：`.btn--icon`（icon-only 方形档）与 `.btn__icon`（按钮里的图标）
 * 经 `camelCaseOnly` 转换**都会变成** `btnIcon`（`--` 与 `__` 被一并吃掉）。
 * 两个类同时住在一个 module 里时，`styles.btnIcon` 只能拿到其中一个，另一个静默消失 ——
 * 类名还在 CSS 里、DOM 上却永远挂不到，正是本仓最怕的"看起来对、实际掉样式"。
 *
 * 这也是为什么 `.btn__icon` 最后留在全局：不是偷懒，是撞名约束下的唯一选择。
 */
describe('§10 B 档 · 模块类名在 camelCaseOnly 下不撞名', () => {
  const DIR = resolve(ROOT, 'src/components/controls')
  const modules = readdirSync(DIR).filter((f) => f.endsWith('.module.css'))

  it('扫到了模块文件（地板：防止 glob 写坏后"零冲突"假绿）', () => {
    expect(modules.length).toBeGreaterThanOrEqual(7)
  })

  it.each(modules)('%s 的每个类转换后唯一', (file) => {
    const css = readFileSync(resolve(DIR, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const classes = [...css.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => m[1])
    /** 与 `localsConvention: 'camelCaseOnly'` 同一口径：`[-_]+x` → `X`。 */
    const camel = (name: string) => name.replace(/[-_]+([A-Za-z0-9])/g, (_, ch) => ch.toUpperCase())
    const seen = new Map<string, string>()
    const dupes: string[] = []
    for (const cls of new Set(classes)) {
      const key = camel(cls)
      const prev = seen.get(key)
      if (prev) dupes.push(`${prev} / ${cls} → ${key}`)
      else seen.set(key, cls)
    }
    expect(dupes, `${file} 里有类名在 camelCaseOnly 下撞了：${dupes.join('，')}`).toEqual([])
  })
})

/**
 * 模块类名只能经 `styles.x` 拿到（2026-11-03 起哈希）：别的地方按字面类名写的引用，
 * 构建里永远匹配不上，jsdom 里却照样绿 —— 所以只能靠静态扫描拦。
 *
 * 扫的范围 = 跑在**真实构建**上的东西：
 * - `src` 下所有非模块 CSS：选择器里出现模块类名（`.btn` / `.pop` / `.splitbar--static`…）；
 * - `src` 下非测试的 TS/TSX、`e2e/`（Playwright 跑真机）、`scripts/style-diff/`（采样真机）：
 *   字符串里出现 `.模块类` 这种选择器写法（`closest('.splitbar')`），或者拿模块类名当类名列表
 *   （`className="badge badge--gray"` / `cls: 'btn--tool'`）。
 *   带 `-`/`_` 的类名在任何字符串里出现都算；`btn`/`pop`/`switch` 这类普通单词只在
 *   `*className` 属性 / `cls`·`className` 字段里才算（不然 `role="switch"`、中文里的 badge 都会误报）。
 *
 * 不扫的：`src` 下的测试（vitest 是 `non-scoped`，测试里就是原名）；
 * 可选的本地渲染探针（自带 vite 配置、没配 `localsConvention`，本来就不认模块）。
 */
describe('§10 B 档 · 模块类名不许被按字面引用（类名是哈希的）', () => {
  const rel = (file: string) => relative(ROOT, file).split(sep).join('/')
  const walk = (dir: string, keep: RegExp): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : walk(full, keep)
      return keep.test(entry.name) ? [full] : []
    })
  const stripCssComments = (css: string) =>
    css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''))

  const MODULE_FILES = walk(resolve(ROOT, 'src'), /\.module\.css$/)
  const MODULE_CLASSES = new Set(
    MODULE_FILES.flatMap((file) =>
      [...stripCssComments(readFileSync(file, 'utf8')).matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map(
        (m) => m[1]!,
      ),
    ),
  )
  const isModuleClass = (name: string) => MODULE_CLASSES.has(name)
  /** 字符串里的 `.类名` 选择器写法，含复合选择器（`.flist__clear.btn`）；`$.x` / 路径里的 `/.x` 不算。 */
  const selectorRefs = (text: string) =>
    [...text.matchAll(/(?<![$/])\.(-?[A-Za-z_][\w-]*)/g)].map((m) => m[1]!).filter(isModuleClass)

  /** 非模块 CSS 里的模块类名：`文件:行 .类名`。 */
  function cssOffenders(): string[] {
    const files = walk(resolve(ROOT, 'src'), /(?<!\.module)\.css$/)
    return files.flatMap((file) =>
      stripCssComments(readFileSync(file, 'utf8'))
        .split('\n')
        .flatMap((line, i) =>
          [...line.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)]
            .map((m) => m[1]!)
            .filter(isModuleClass)
            .map((cls) => `${rel(file)}:${i + 1} .${cls}`),
        ),
    )
  }

  const CODE_FILES = [
    ...walk(resolve(ROOT, 'src'), /\.(ts|tsx)$/).filter(
      (file) => !/\.(test|testkit)\.(ts|tsx)$/.test(file) && !file.endsWith('.d.ts'),
    ),
    ...walk(resolve(ROOT, 'e2e'), /\.ts$/),
    ...walk(resolve(ROOT, 'scripts/style-diff'), /\.mjs$/),
  ]

  /** 这个字符串是不是"类名位置"：`xxxClassName=` 属性，或者 `cls` / `className` 字段。 */
  function inClassSlot(node: import('typescript').Node): boolean {
    for (let n = node.parent; n; n = n.parent) {
      if (ts.isJsxAttribute(n)) return /className$/i.test(n.name.getText())
      if (ts.isPropertyAssignment(n)) return /^(cls|className)$/.test(n.name.getText())
      if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isBlock(n)) return false
    }
    return false
  }

  /** 非测试代码里按字面写的模块类名：`文件:行 类名`。 */
  function codeOffenders(): string[] {
    return CODE_FILES.flatMap((file) => {
      const source = ts.createSourceFile(
        file,
        readFileSync(file, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
        file.endsWith('.tsx')
          ? ts.ScriptKind.TSX
          : file.endsWith('.mjs')
            ? ts.ScriptKind.JS
            : ts.ScriptKind.TS,
      )
      const hits: string[] = []
      const visit = (node: import('typescript').Node) => {
        let text: string | undefined
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) text = node.text
        else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node))
          text = node.text
        if (text !== undefined) {
          const slot = inClassSlot(node)
          const tokens = text
            .split(/\s+/)
            .filter((t) => isModuleClass(t) && (slot || /[-_]/.test(t)))
          const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1
          for (const cls of new Set([...selectorRefs(text), ...tokens]))
            hits.push(`${rel(file)}:${line} ${cls}`)
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
      return hits
    })
  }

  it('扫到了东西（地板：防止 glob / 正则写坏后"零引用"假绿）', () => {
    expect(MODULE_FILES.length).toBeGreaterThanOrEqual(9)
    for (const cls of ['btn', 'btn--tool', 'pop', 'splitbar--static', 'badge--gray', 'switch'])
      expect(MODULE_CLASSES.has(cls), `没收集到模块类 ${cls}`).toBe(true)
    expect(CODE_FILES.length).toBeGreaterThan(300)
    expect(CODE_FILES.some((f) => rel(f).startsWith('e2e/'))).toBe(true)
    expect(CODE_FILES.some((f) => rel(f).startsWith('scripts/style-diff/'))).toBe(true)
  })

  it('非模块 CSS 的选择器里没有模块类名', () => {
    expect(cssOffenders()).toEqual([])
  })

  it('非测试代码里没有按字面写的模块类名（选择器或类名列表）', () => {
    expect(codeOffenders()).toEqual([])
  })
})
