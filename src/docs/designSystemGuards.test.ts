import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * `docs/ENGINEERING.md` §9「守卫」表与**真实测试文件**的同步（2026-10-22 立，OS-07 起读 ENGINEERING：
 * 它是公开与私有仓库都有的那份文档；守卫只读英文版，中文版章节号一一对应）。
 *
 * 这张表的价值在于"哪条规则由哪个文件钉住"—— 它一旦漂移，下一个人就会以为某条规则没人管
 * （或者去改一个不存在的文件）。实际已经漂过一次：2026-10-22 加了四条守卫
 * （字段格式弹窗 / 弹窗壳 / 数字输入 / token 自引用），文档表里一条都没记。
 *
 * 这里不试图判断"哪条测试算守卫"（那是模糊的），只钉两件确定的事：
 * ① 表里出现的每个路径**都存在**，否则文档在指空气；
 * ② 新增的这几条规则**仍在表里** —— 删守卫时会被迫一起改文档，改不动就说明不该删。
 */
const ROOT = process.cwd()
const DOC = resolve(ROOT, 'docs/ENGINEERING.md')

/** 取 §9 那一节（从 `## 9.` 到下一个 `## `）。 */
function guardSection(): string {
  const text = readFileSync(DOC, 'utf8')
  const start = text.indexOf('## 9. Guards')
  expect(start, 'ENGINEERING.md 里找不到 §9 守卫一节').toBeGreaterThan(-1)
  const rest = text.slice(start + 3)
  const next = rest.indexOf('\n## ')
  return next === -1 ? rest : rest.slice(0, next)
}

describe('ENGINEERING §9 守卫表 —— 与真实测试文件同步', () => {
  it('表里提到的每个测试文件都存在', () => {
    const section = guardSection()
    const paths = [...section.matchAll(/`(src\/[\w./-]+\.test\.tsx?)`/g)].map((m) => m[1])
    expect(paths.length, '§9 一个测试路径都没解析出来 —— 正则大概坏了').toBeGreaterThan(5)
    const missing = [...new Set(paths)].filter((p) => !existsSync(resolve(ROOT, p)))
    expect(missing.sort(), '文档在指不存在的文件').toEqual([])
  })

  /**
   * 2026-10-22 这一批新增的守卫：规则名 → 必须出现在 §9 里的字样。
   * 加守卫时把它的名字加进来；删守卫时这里会红，逼着一起改文档。
   */
  const NEW_GUARDS: Array<[string, string]> = [
    ['字段格式弹窗只有一份', 'modal--field-format'],
    ['弹窗壳只有一个家能手写', '.modal-overlay'],
    ['数字输入要走 NumberField', 'NumberField'],
    ['自定义属性不许自引用', '--x: var(--x)'],
  ]

  it.each(NEW_GUARDS)('新增守卫仍在表里：%s', (_name, needle) => {
    expect(guardSection(), `§9 里找不到「${needle}」这一条`).toContain(needle)
  })

  it('反向自检：正则确实能从表里抓到路径', () => {
    const section = guardSection()
    const paths = [...section.matchAll(/`(src\/[\w./-]+\.test\.tsx?)`/g)].map((m) => m[1])
    // 至少这几条是长期存在的，抓不到就说明表格格式被改坏了
    expect(paths).toContain('src/styles/typography.test.ts')
    expect(paths).toContain('src/structure.test.ts')
    expect(paths).toContain('src/pageWiring.test.ts')
  })
})

/**
 * §5.6「样式契约的三档」不许悄悄消失（2026-11-03 立；OS-07 起在 ENGINEERING §5.6）。
 *
 * 为什么钉它：这一节回答的是"新样式该写全局还是写模块"，而它一旦被删掉或改写，
 * 下一个人就会按自己的直觉选（`tokens.css` 被拆成模块、或分割条被抄成两份）。
 * 只钉三件确定的事：三档都在、全局档的两个文件被点名、判定顺序还在。
 */
describe('ENGINEERING §5.6 样式契约三档', () => {
  function tierSection(): string {
    const text = readFileSync(DOC, 'utf8')
    const start = text.indexOf('### 5.6 Style contract: three tiers')
    expect(start, 'ENGINEERING.md 里找不到 §5.6').toBeGreaterThan(-1)
    const rest = text.slice(start + 4)
    const next = rest.search(/\n##+ /)
    return next === -1 ? rest : rest.slice(0, next)
  }

  it('三档与判定顺序都在', () => {
    const section = tierSection()
    expect(section).toContain('Must be global (one copy)')
    expect(section).toContain('Must be a module (travels with its component)')
    expect(section).toContain('Componentize first, then modularize')
    expect(section).toContain('Decision order')
  })

  it('全局档点名的两个文件仍在（它们必须保持全局）', () => {
    const section = tierSection()
    expect(section).toContain('styles/tokens.css')
    expect(section).toContain('styles/tables.css')
  })

  it('迁移守卫的口径还在（注入验证 + 换实现）', () => {
    const section = tierSection()
    expect(section).toContain('inject a violation')
    expect(section).toContain('computed style')
  })
})
