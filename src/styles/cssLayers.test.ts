import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * CSS 层序守卫（2026-11-03 上 `@layer`）。
 *
 * 层序由 `styles/layers.css` 一行声明：后面的层压过前面的层，与特异性、加载先后都无关。
 * 这套机制有三个静默失效的口子，全都是"测试绿、真机错"：
 *
 * ① **没进层的规则压过所有层**。上层当天实测：`index.html` 启动样式里那条
 *    `* { margin: 0; padding: 0 }` 没进层，一下把全站 51,450 处内外边距清零。
 *    新样式表忘了包 `@layer`，它的每条规则都会无声地赢过 pages / products 的覆盖。
 * ② **层序由"首次出现"决定**。原语的 `*.module.css` 跟着组件比 `styles/index.css` 先进页面；
 *    `layers.css` 不是第一份样式，primitives 就会排到 base 前面去。
 * ③ **层名拼错不报错**：`@layer page { }` 会新建一个排在最后的层，悄悄压过 products。
 *
 * 所以这里静态钉住：入口第一条 import、每份样式表都进且只进它目录对应的层、启动样式进 base。
 */
const ROOT = process.cwd()
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

/**
 * `scripts/` 下自带入口（`main.tsx`）的本地渲染工具：可选，不一定在。
 * 它们引应用的样式，所以也要守层序。
 */
const PROBES = readdirSync(resolve(ROOT, 'scripts'), { withFileTypes: true })
  .filter((e) => e.isDirectory() && existsSync(resolve(ROOT, 'scripts', e.name, 'main.tsx')))
  .map((e) => `scripts/${e.name}`)

function cssFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(resolve(ROOT, dir), { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...cssFiles(full))
    else if (entry.name.endsWith('.css')) out.push(full.split('\\').join('/'))
  }
  return out
}

const DECLARATION = strip(read('src/styles/layers.css')).trim()
const LAYERS = (DECLARATION.match(/^@layer\s+([\w\s,-]+);$/)?.[1] ?? '').split(/\s*,\s*/)

/** 每份样式表该进哪一层：`styles/` 下逐个点名，其余按目录。 */
const STYLES_LAYER: Record<string, string> = {
  'src/styles/tokens.css': 'base',
  'src/styles/controls.css': 'primitives',
  'src/styles/states.css': 'primitives',
  'src/styles/modals.css': 'primitives',
  'src/styles/tables.css': 'primitives',
  'src/styles/layout.css': 'layout',
  'src/styles/pages.css': 'pages',
  'src/styles/import.css': 'pages',
}
const ENTRY_SHEETS = ['src/styles/layers.css', 'src/styles/index.css']

function expectedLayer(file: string): string | undefined {
  if (file in STYLES_LAYER) return STYLES_LAYER[file]
  if (file.startsWith('src/components/controls/')) return 'primitives'
  if (file.startsWith('src/features/')) return 'pages'
  if (file.startsWith('src/products/')) return 'products'
  return undefined
}

/** 去掉注释后，顶层（花括号深度 0）只许是 `@layer 名 { … }` 块；返回这些块的层名。 */
function topLevelLayers(css: string): { names: string[]; stray: string[]; nested: number } {
  const src = strip(css)
  const names: string[] = []
  const stray: string[] = []
  let depth = 0
  let head = ''
  let quote = ''
  for (const ch of src) {
    if (quote) {
      if (ch === quote) quote = ''
      if (depth === 0) head += ch
      continue
    }
    if (ch === '"' || ch === "'") quote = ch
    if (ch === '{') {
      if (depth === 0) {
        const m = head.trim().match(/^@layer\s+([\w-]+)$/)
        if (m) names.push(m[1])
        else stray.push(head.trim().slice(0, 80))
        head = ''
      }
      depth++
    } else if (ch === '}') {
      depth--
    } else if (depth === 0) {
      head += ch
    }
  }
  if (head.trim()) stray.push(head.trim().slice(0, 80))
  const nested = (src.match(/@layer\b/g) ?? []).length - names.length
  return { names, stray, nested }
}

const IMPORTS = [
  ...strip(read('src/styles/index.css')).matchAll(/@import\s+'([^']+)'([^;]*);/g),
].map((m) => ({
  file: join('src/styles', m[1]).split('\\').join('/'),
  layer: m[2].match(/^\s*layer\((\w+)\)\s*$/)?.[1],
}))

describe('CSS 层序（@layer）', () => {
  it('layers.css 只有一行层序声明，base 在最前', () => {
    expect(LAYERS, 'layers.css 必须且只能是一条 `@layer a, b, …;`').toEqual([
      'base',
      'primitives',
      'layout',
      'pages',
      'products',
    ])
  })

  it('应用入口（以及有的话，渲染探针）的**第一条** import 都是 layers.css', () => {
    for (const [entry, spec] of [
      ['src/app/main.tsx', '../styles/layers.css'],
      // 渲染探针是可选的本地工具：目录在才验
      ...PROBES.map((dir) => [`${dir}/main.tsx`, '../../src/styles/layers.css']),
    ]) {
      const first = read(entry).match(/^import\s+(?:[^'"]*from\s+)?'([^']+)'/m)?.[1]
      expect(first, `${entry} 的第一条 import 必须是 layers.css（层序由首次出现决定）`).toBe(spec)
    }
  })

  it('index.html 的启动样式整段在 base 层里', () => {
    const blocks = [...read('index.html').matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1])
    expect(blocks.length, 'index.html 里应有启动样式').toBeGreaterThan(0)
    for (const css of blocks) {
      const { names, stray } = topLevelLayers(css)
      expect(stray, '启动样式有没进层的规则（会压过全站所有层）').toEqual([])
      expect(names, '启动样式只许进 base').toEqual(['base'])
    }
  })

  it('index.css 只有带 layer() 的 @import，且层与归属一致', () => {
    const body = strip(read('src/styles/index.css'))
      .replace(/@import\s+'[^']+'[^;]*;/g, '')
      .trim()
    expect(body, 'index.css 只放 @import，规则写进对应的样式表').toBe('')
    for (const { file, layer } of IMPORTS) {
      expect(layer, `${file} 的 @import 没写 layer(…)`).toBeDefined()
      expect(layer, `${file} 进错了层`).toBe(expectedLayer(file))
    }
  })

  it('每份样式表都进且只进它该进的层；没有层外规则、没有嵌套子层', () => {
    const imported = new Set(IMPORTS.map((i) => i.file))
    const files = [
      ...cssFiles('src'),
      ...PROBES.flatMap((dir) => cssFiles(dir).filter((f) => !f.includes('/dist/'))),
    ]
    expect(files.length, '扫不到样式表，扫描逻辑大概坏了').toBeGreaterThan(15)
    const bad: string[] = []
    for (const file of files) {
      if (ENTRY_SHEETS.includes(file)) continue
      const want = expectedLayer(file)
      if (!want) {
        bad.push(`${file}：不知道该进哪一层（在本守卫的 STYLES_LAYER 里登记）`)
        continue
      }
      const { names, stray, nested } = topLevelLayers(read(file))
      if (imported.has(file)) {
        // 由 index.css 的 layer() 指定层：文件里再包一层会变成 pages.primitives 这种子层
        if (names.length || nested)
          bad.push(`${file}：已由 index.css 指定层，文件里不许再写 @layer`)
        continue
      }
      if (stray.length) bad.push(`${file}：层外规则 ${JSON.stringify(stray.slice(0, 2))}`)
      if (nested) bad.push(`${file}：@layer 块里不许再套 @layer`)
      if (!names.length)
        bad.push(
          `${file}：没进任何层（要么包 @layer ${want} { }，要么从 index.css 带 layer() 引入）`,
        )
      for (const n of names) if (n !== want) bad.push(`${file}：进了 ${n}，应为 ${want}`)
    }
    expect(bad, '层外规则压过所有层；层名拼错会新建一个排在最后的层').toEqual([])
  })
})
