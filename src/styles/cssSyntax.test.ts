import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 样式表的**语法守卫**（用户 2026-10-21 报 Vite 白屏：
 * `postcss-import: import.css:244:3: Unknown word border-`）。
 *
 * 当时的根因是一次批量改 hover 的脚本用了
 * `re.sub(r'color:\s*[^;]+;', '', body)` —— 它会**从 `border-color:` 中间切开**
 * （`color: X;` 被当成命中），于是 `border-color: var(--separator-default);`
 * 变成了一个孤零零的 `border-`。
 *
 * 这类损坏 lint / type-check / 字符串断言**全都看不见**（它们不解析 CSS），
 * 只有构建（postcss）才会炸。所以在单测里直接扫一遍：
 *   ① 去掉注释后花括号必须配平；
 *   ② 不许出现「属性名被切断」的残句（`border-` / `background-` / `outline-` …）。
 */
/** 全仓样式表：`src/styles` + 各 feature 自己的样式表（D 档按归属拆出去的那些）。 */
function cssFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...cssFiles(full))
    else if (entry.name.endsWith('.css')) out.push(full)
  }
  return out
}
const files = [
  ...cssFiles(resolve(process.cwd(), 'src/styles')),
  ...cssFiles(resolve(process.cwd(), 'src/features')),
]
const label = (p: string) => relative(process.cwd(), p).split('\\').join('/')

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

describe('样式表语法守卫', () => {
  it('每份样式表的花括号都配平（注释先剥掉）', () => {
    for (const file of files) {
      const css = strip(readFileSync(file, 'utf8'))
      const open = (css.match(/{/g) ?? []).length
      const close = (css.match(/}/g) ?? []).length
      expect(open, `${label(file)}: { ${open} 个、} ${close} 个`).toBe(close)
    }
  })

  it('没有「属性名被切断」的残句（border- / background- / outline- …）', () => {
    const truncated = /^[ \t]*[a-z-]+-[ \t]*(;|$)/gm
    const offenders: string[] = []
    for (const file of files) {
      const css = strip(readFileSync(file, 'utf8'))
      css.split('\n').forEach((line, i) => {
        if (truncated.test(line)) offenders.push(`${label(file)}:${i + 1}  ${line.trim()}`)
        truncated.lastIndex = 0
      })
    }
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('自定义属性不许自引用（`--x: var(--x)` 会让整条声明静默失效）', () => {
    // 2026-10-22 踩过：批量"同值替换"把**定义行本身**也换了 →
    // `--dash-surface: var(--dash-surface)`；CSS 成环 = guaranteed-invalid，
    // 所有 `var(--dash-surface)` 静默失效（面板底掉成透明），而 lint / 单测 / 构建都看不出来。
    const bad: string[] = []
    for (const file of files) {
      const cssText = readFileSync(file, 'utf8')
      for (const m of cssText.matchAll(/(--[\w-]+)\s*:\s*var\(\1\)/g)) {
        bad.push(`${relative(process.cwd(), file)} ${m[1]}`)
      }
    }
    expect(bad, '这些变量定义成了自己，整条声明会被浏览器丢弃').toEqual([])
  })

  describe('样式表 · 同一个类不许在同一个文件里定义两遍（棘轮）', () => {
    /**
     * 同一文件里同名**顶层**规则定义多次时，**后面的覆盖前面的** —— 早期那份里凡是后来没重写的
     * 声明，都已经不起作用了（死代码）；而读的人会以为它还在生效。
     *
     * 2026-10-23 修正口径：原来的行首正则把 `@media` / `@supports` 里**顶格写的**覆盖也算了进来
     * （14 条伪重复）。那些是“窄屏 / reduced-motion 下的覆盖”，不是同一层的两份定义，合并会改行为；
     * 现在按花括号深度跳过整个 at-rule。真实顶层重复 **22 条已全部合并清零**（`ai-chat.css` 16 条）。
     */
    const CAP = 0

    /** 只数**不在任何 at-rule 里**的单类规则。 */
    function extraDefinitions(cssText: string): number {
      const clean = cssText.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
      const tops: string[] = []
      let i = 0
      let depth = 0
      let start = 0
      while (i < clean.length) {
        const c = clean[i]
        if (c === '{') {
          const header = clean.slice(start, i).trim()
          if (header.startsWith('@')) {
            depth++
            i++
            start = i
            continue
          }
          // 整块跳过规则体；只有 depth === 0 的才是顶层规则
          let d = 1
          let j = i + 1
          while (j < clean.length && d > 0) {
            if (clean[j] === '{') d++
            else if (clean[j] === '}') d--
            j++
          }
          if (depth === 0) tops.push(header)
          i = j
          start = i
          continue
        }
        if (c === '}') {
          depth = Math.max(0, depth - 1)
          i++
          start = i
          continue
        }
        i++
      }
      const counts = new Map<string, number>()
      for (const sel of tops) {
        if (sel.startsWith('.') && !/[,\s:]/.test(sel)) counts.set(sel, (counts.get(sel) ?? 0) + 1)
      }
      let extra = 0
      for (const n of counts.values()) extra += n - 1
      return extra
    }

    it(`多余定义总数不超过 ${CAP}（只许变少）`, () => {
      let total = 0
      const perFile: string[] = []
      for (const file of files) {
        const n = extraDefinitions(readFileSync(file, 'utf8'))
        if (n > 0) perFile.push(`${relative(process.cwd(), file)}: ${n}`)
        total += n
      }
      if (total > 0) expect(perFile.length).toBeGreaterThanOrEqual(1)
      expect(
        total,
        `同一个类在同一文件里重复定义（当前:\n${perFile.join('\n')}）`,
      ).toBeLessThanOrEqual(CAP)
    })

    it('自检：这条规则确实能抓到重复，但不把 at-rule 里的覆盖算进来', () => {
      expect(extraDefinitions('.a { color: red }\n.a { color: blue }\n')).toBe(1)
      expect(extraDefinitions('.a { color: red }\n.b { color: blue }\n')).toBe(0)
      expect(
        extraDefinitions('.a { color: red }\n@media (max-width: 480px) {\n.a { color: blue }\n}\n'),
      ).toBe(0)
      expect(
        extraDefinitions(
          '@supports (display: grid) {\n.a { display: grid }\n}\n.a { display: flex }\n',
        ),
      ).toBe(0)
    })
  })
})

describe('样式表 · 批量替换事故的形状', () => {
  /** 这一条扫**全仓**样式表（含 `src/products/*` 的子产品样式）：替换脚本不分目录。 */
  const everyCss = [...files, ...cssFiles(resolve(process.cwd(), 'src/products'))]
  /**
   * 2026-11-06 的实例：一次"视觉值零字面量"的替换把 `transition: padding-left 180ms …`
   * 改成了 `… 1var(--dur-80) …` —— 它把 `180ms` 里的 `80ms` 当成目标换掉了。
   * 结果整条 `transition` 非法、被浏览器整条丢弃：侧栏在动、标题原地瞬移。
   *
   * 数字**紧贴** `var(` 在任何值里都不成立，所以这条只可能是替换事故，不会误报。
   */
  it('数值不许粘在 var() 前面（`1var(--x)` 这种）', () => {
    const glued = /\d(?:\d|\.)*var\(--/g
    const offenders: string[] = []
    for (const file of everyCss) {
      const css = strip(readFileSync(file, 'utf8'))
      for (const hit of css.matchAll(glued)) {
        offenders.push(
          `${label(file)}: …${css.slice(Math.max(0, (hit.index ?? 0) - 24), (hit.index ?? 0) + 24)}…`,
        )
      }
    }
    expect(offenders, '批量替换把时长/尺寸切坏了，这些值浏览器会整条丢掉').toEqual([])
  })

  it('自检：这条规则抓得住 180ms → 1var(--dur-80) 那种形状', () => {
    expect(
      'transition: padding-left 1var(--dur-80) ease;'.match(/\d(?:\d|\.)*var\(--/g),
    ).not.toBeNull()
    // 合法的写法不该红
    expect('transition: padding-left var(--dur-180) ease;'.match(/\d(?:\d|\.)*var\(--/g)).toBeNull()
    expect('calc(var(--dur-80) + 100ms)'.match(/\d(?:\d|\.)*var\(--/g)).toBeNull()
  })
})
