import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 原语守卫（2026-10-22，结构审计判据 4：原语只有一份）。
 *
 * 判据不是"有没有组件"，而是**业务代码不再手拼原语的类名**。这条守卫盯的就是这件事：
 * 新写一个 `<button className="btn …">` / `<button className="iconbtn">` / `<span className="badge …">`
 * 会在这里红。
 *
 * 三个实现细节（都是被误报逼出来的）：
 * - **只看标签内部的类名**：`const btn = e.currentTarget` 这种同名局部变量、
 *   以及 `<Button className="btn--soft-danger">` 这种"用原语 + 上下文修饰类"都**不是**违规；
 * - **先剥注释**：注释里出现 `` `.iconbtn--danger` `` 是在解释规则；
 * - **白名单按文件记、只许变短**（跟 `structure.test.ts` / `blockOwnership.test.ts` 同一套棘轮）：
 *   某处收口到原语后必须删条目，第二条用例会红。
 *
 * 反面口径也写清楚：**模块自有的 BEM 类不算违规** —— `.topbar-icon-btn`（外壳顶栏）、
 * `.usage-seg__btn`（分段控件）、`.color-swatch-btn`（色块）各自有专门外观与位置，
 * 换个名字不会让它们变成"同一个按钮"。
 */

const ROOT = process.cwd()
const SRC = resolve(ROOT, 'src')

/** 全仓 .css（表格族与样式归属的检查用）。 */
function cssFilesIn(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...cssFilesIn(full))
    else if (entry.name.endsWith('.css')) out.push(full)
  }
  return out
}
const CONTROLS = resolve(SRC, 'components/controls')

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else if (/\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name)) out.push(full)
  }
  return out
}

/** 原语自己的目录不参与扫描：那里就是"唯一一份"的家。 */
const FILES = walk(SRC).filter((f) => !f.startsWith(CONTROLS))

const rel = (p: string) => relative(ROOT, p).split('/').join('/')

/** 去掉块注释与行注释（`{/* … *\/}` 也落在块注释里）。 */
function stripComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => {
      const i = line.indexOf('//')
      return i >= 0 ? line.slice(0, i) : line
    })
    .join('\n')
}

/**
 * 取某个 JSX 元素的所有**开始标签**文本（到手写标签的 `>` 为止）。
 * 用花括号深度判断标签结束，跳过 `=>` 与 `{…}` 里的 `>`。
 */
function openingTags(text: string, name: string): string[] {
  const out: string[] = []
  let i = 0
  const open = `<${name}`
  while ((i = text.indexOf(open, i)) !== -1) {
    // 排除 `<buttonXxx` 这种更长的标签名
    const next = text[i + open.length]
    if (next && !/[\s/>]/.test(next)) {
      i += open.length
      continue
    }
    let depth = 0
    let j = i + open.length
    for (; j < text.length; j++) {
      const c = text[j]
      if (c === '{') depth++
      else if (c === '}') depth--
      else if (c === '>' && depth === 0 && text[j - 1] !== '=') break
    }
    out.push(text.slice(i, j + 1))
    i = j + 1
  }
  return out
}

type Rule = {
  id: string
  /** 命中即违规（只在**该元素的开始标签内部**找）。 */
  tag: string
  pattern: RegExp
  /** 还没迁完的现场：文件 → 为什么。只许变短。 */
  allow: Record<string, string>
}

const RULES: Rule[] = [
  {
    id: '按钮要走 Button',
    tag: 'button',
    // 独立 token：`topbar-icon-btn` / `usage-seg__btn` 是模块自有 BEM 类，不算
    pattern: /(?<=['"`\s])btn(?=['"`\s]|--)/,
    allow: {},
  },
  {
    id: '图标按钮要走 IconButton',
    tag: 'button',
    pattern: /\biconbtn\b/,
    allow: {},
  },
  {
    id: '徽章要走 Badge',
    tag: 'span',
    // 前面必须是引号/空白/反引号：`cjoin__card-badge` 这类**复合类名**不算手拼 `badge`
    pattern: /(?<=['"`\s])badge\b/,
    allow: {},
  },
  {
    id: '页签要走 Tabs',
    tag: 'div',
    // 手写一行互斥按钮当页签：`role="tablist"` 或 `.mode-tabs` / `.inspector-tabs` 这类页面自建行
    pattern: /role="tablist"|(?<=['"`\s])(?:mode-tabs|inspector-tabs)(?=['"`\s])/,
    allow: {},
  },
  {
    id: '标签行要走 FieldRow',
    tag: 'div',
    pattern: /(?<=['"`\s])field-row-label(?=['"`\s])/,
    allow: {},
  },
  {
    id: '文本框要走 Input',
    tag: 'input',
    // 两套类名都收进原语了：`field-input`（默认档）与 `modal-form__input`（弹窗表单档）。
    // `width/style/type` 之类照常传，只有这两个"外观类"不许自己写。
    pattern: /(?<=['"` ])(field-input|modal-form__input)(?=['"` ])/,
    allow: {
      // 原语自己就是写这两个类的地方
    },
  },
  {
    id: '开关要走 Switch',
    tag: 'button',
    pattern: /role="switch"|\b(?:ap-switch|preview-switch)\b/,
    allow: {},
  },
  {
    id: '拖动条要走 Splitter',
    tag: 'div',
    // `.splitbar` 有伪元素命中带与跨文件覆盖（`.dash` / 轨迹抽屉），CSS Modules 搬不动它，
    // 所以唯一性只能靠"类名只出现在原语里"。2026-11-03 之前六个文件各自写一份标记 + handler，
    // 插件的查询与报表导入还各自接了 document 监听 —— 这条盯的就是它不回来。
    pattern: /(?<=['"`\s])splitbar(?=['"`\s]|--)/,
    allow: {},
  },
]

describe('原语 · 业务代码不许自己拼', () => {
  const cache = new Map<string, string[]>()
  const tagsOf = (file: string, tag: string) => {
    const key = `${file}::${tag}`
    if (!cache.has(key)) cache.set(key, openingTags(stripComments(readFileSync(file, 'utf8')), tag))
    return cache.get(key)!
  }

  for (const rule of RULES) {
    it(`${rule.id}`, () => {
      const offenders = FILES.map((f) => rel(f))
        .filter((f) => !(f in rule.allow))
        .filter((f) => tagsOf(resolve(ROOT, f), rule.tag).some((t) => rule.pattern.test(t)))
        .sort()
      expect(offenders, `${rule.id}：改用 components/controls 里的原语`).toEqual([])
    })
  }

  it('白名单只许变短：已经不手拼的文件必须删掉条目', () => {
    const stale: string[] = []
    for (const rule of RULES) {
      for (const file of Object.keys(rule.allow)) {
        if (!tagsOf(resolve(ROOT, file), rule.tag).some((t) => rule.pattern.test(t))) {
          stale.push(`${file}（${rule.id}）`)
        }
      }
    }
    expect(stale.sort(), '这些文件已经收口了，请从白名单删掉（棘轮只许变短）').toEqual([])
  })
})

describe('原语 · `.dash` 岛对共享件的覆盖（契约）', () => {
  /**
   * 岛内允许覆盖共享原语的外观，但**只许这几处**、且与全站同一套语义
   * （`docs/ENGINEERING.md` §4.4）。新增一处 = 改契约，必须同时改这张表，
   * 于是 review 时看得见"又给共享件打了一个补丁"。
   */
  const ALLOWED = new Set(['btn', 'modal', 'toast', 'splitbar'])

  it('只覆盖白名单里的共享原语', () => {
    const css = readFileSync(
      resolve(ROOT, 'src/products/canvas/dashboardBuilder.css'),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '')
    const hit = new Set<string>()
    for (const m of css.matchAll(
      /\.dash\s+(?:\.|#)?(btn|iconbtn|sel|modal|toast|splitbar|switch|badge|field-row|tabs)(?![\w-])/g,
    )) {
      hit.add(m[1])
    }
    // `switch` / `badge` / `field-row` / `tabs` 在岛内是**自有类**（设计稿本来就不同名），
    // 只有下面这几个是"给共享原语打补丁"，必须走白名单。
    // 守卫自己别静默失效：正则写坏（比如忘了捕获组）时要红，而不是"什么都没抓到也算过"
    expect(hit.size, '一个共享原语都没扫到 —— 正则大概写坏了').toBeGreaterThan(0)
    const patched = [...hit].filter((n) =>
      ['btn', 'modal', 'toast', 'splitbar', 'sel', 'iconbtn'].includes(n),
    )
    const extra = patched.filter((n) => !ALLOWED.has(n))
    expect(
      extra.sort(),
      '这些共享原语被岛内覆盖了：要么加进 ALLOWED 并在测试里写清理由，要么别覆盖',
    ).toEqual([])
  })

  describe('原语 · 字段格式弹窗只有一份（判据 4）', () => {
    /**
     * `.modal-overlay > .modal.modal--field-format > FormatEditorForField` 这个组合曾在**五处**
     * 各写一遍（数据集字段 / 复合数据集 / 查询结果 / 报表 / 新建数据集），差别只有
     * `lockDtype` / `error` / `busy`。2026-10-22 收成 `features/import/FieldFormatDialog.tsx`。
     *
     * 这条断言钉住"壳只有一份"：那两层 div 再出现在别处就红 —— 漏写 `stopPropagation`
     * 会让"点输入框也关窗"这种 bug 长回来。
     */
    it('只有 FieldFormatDialog 能写那两层壳', () => {
      const offenders: string[] = []
      for (const file of walk(SRC)) {
        if (file.endsWith('/FieldFormatDialog.tsx')) continue
        const text = readFileSync(file, 'utf8')
        if (text.includes('modal--field-format')) offenders.push(rel(file))
      }
      expect(
        offenders.sort(),
        '用 <FieldFormatDialog>（features/import/FieldFormatDialog.tsx）',
      ).toEqual([])
    })
  })

  describe('原语 · 弹窗壳（`.modal-overlay`）只有一处能手写', () => {
    /**
     * 模态层只有一个家：`components/modals/DialogLayer.tsx`（Base UI Dialog，2026-11-04 浮层第 6 步）。
     * `Modal` / `ConfirmDialog` / `FieldFormatDialog` 与建模那几张卡（`flist` / `fcard` / `sqlpeek`）
     * 都走它 —— 遮罩、role / aria-modal、焦点圈在卡里、关掉回到打开前、Esc 只关最上面那层、
     * 嵌套的按打开先后叠放，全在这一处。
     *
     * 比原来那条更严：原来只钉 `className="modal-overlay`（`Modal.tsx` / `FieldFormatDialog.tsx`
     * 两个家），建模的 `dlg-overlay` / `fcard-overlay` 和自写的 `aria-modal` 不在管辖内，
     * 结果那几张卡各写一份 Esc 监听、没有焦点陷阱、靠 `--z-modal-top` 往上垫。
     * 现在三种遮罩、`aria-modal`、`@base-ui/react/dialog` 一律只许出现在 DialogLayer 里。
     *
     * KNOWN：Agent 的看大图（全屏图片预览，不是对话框的形状），下一步之外再收。
     */
    const HOME = 'src/components/modals/DialogLayer.tsx'
    const KNOWN: Record<string, string> = {
      'src/products/agent/AgentWindow.tsx': '看大图：自写 aria-modal 的全屏预览',
    }
    const SHELL =
      /\bclassName=["'{`]+(?:modal|dlg|fcard)-overlay\b|\baria-modal\b|@base-ui\/react\/dialog/

    it('手写壳只许出现在 DialogLayer（与登记过的文件）里', () => {
      const offenders: string[] = []
      for (const file of walk(SRC)) {
        const relPath = rel(file)
        if (relPath === HOME || relPath in KNOWN) continue
        if (SHELL.test(readFileSync(file, 'utf8'))) offenders.push(relPath)
      }
      expect(
        offenders.sort(),
        '用 <Modal> / <Modal bare> / <ConfirmDialog>，或直接 <DialogLayer>；确有必要就先登记进 KNOWN',
      ).toEqual([])
    })

    it('DialogLayer 自己确实是那个家（正则没坏）', () => {
      expect(readFileSync(resolve(ROOT, HOME), 'utf8')).toMatch(SHELL)
    })

    it('登记表只许变短：已经不用手写壳的要删掉', () => {
      const stale = Object.keys(KNOWN).filter(
        (relPath) => !SHELL.test(readFileSync(resolve(ROOT, relPath), 'utf8')),
      )
      expect(stale.sort(), '这些文件已经不手写壳了，请从 KNOWN 删掉（棘轮只许变短）').toEqual([])
    })
  })

  describe('原语 · 数字输入要走 NumberField', () => {
    /**
     * `NumberField` 有三样手写 `<input type="number">` 给不了的东西：
     * 草稿值（清空重打不被夹回）、失焦/回车才提交、拖动调值（Shift ×10 / Alt ×0.1）。
     *
     * 2026-10-23 已把 8 处历史欠账全部迁完：原语补了 `allowEmpty` / `onEmpty`、可选
     * `min/max`、`className` / `placeholder` / `variant`，允许空与负数不再需要手写 input。
     * KNOWN 现在是空的；以后新代码直接用 `NumberField`，确有必要才登记进来。
     */
    const KNOWN: Record<string, string> = {}

    it('手写 type="number" 只许出现在登记过的文件里', () => {
      const offenders: string[] = []
      for (const file of walk(SRC)) {
        const relPath = rel(file)
        if (relPath.startsWith('src/components/controls/') || relPath in KNOWN) continue
        if (readFileSync(file, 'utf8').includes('type="number"')) offenders.push(relPath)
      }
      expect(offenders.sort(), '用 <NumberField>；确有必要先登记进 KNOWN').toEqual([])
    })

    it('登记表只许变短：改完要删条目', () => {
      const stale = Object.keys(KNOWN).filter(
        (relPath) => !readFileSync(resolve(ROOT, relPath), 'utf8').includes('type="number"'),
      )
      expect(stale.sort(), '这些文件已经不手写数字输入了，请从 KNOWN 删掉').toEqual([])
    })
  })

  describe('原语 · 表格样式的族数（先复用已有的，别新起第八套）', () => {
    /**
     * 判据 4 的 `Table` 一档。**结论是"暂不建组件，但也不许再长"**。
     *
     * 2026-10-22 实测：全仓 6 个 `<table>`，结构其实同构（`thead > tr > th` + `tbody`），
     * 差异在单元格里装什么（有的装 `Input`、有的是血缘清单）。所以"万能 Table"不成立。
     * 但**CSS 里确实有重复的契约**：7 套表格样式各自重推同一份表头/单元格形状
     * （左对齐 + 发丝底边 + 细字），只是 padding / 字号 / 描边档略有差异：
     *
     * | 族 | padding | 表头字号 | 底边 |
     * | --- | --- | --- | --- |
     * | `.data-preview-table` | `sp-2 sp-3` | 默认 | `separator-default` |
     * | `.cwork__preview-table` | `sp-1 sp-2` | 默认 | — |
     * | `.usage-table` | `sp-2 sp-3` | `text-caption` | `separator-subtle` |
     * | `.ofields` | `0 sp-2` | 默认 | `separator-default` |
     *
     * 统一这 7 套会动像素（padding / 字号都不同），属肉眼验收范围 —— 但**族数从此钉死**：
     * 新加表格请复用上面某一个类，或先换算口径后再合并，别默默长成第八套。
     */
    const MAX_FAMILIES = 7

    it(`表格样式族不超过 ${MAX_FAMILIES}`, () => {
      const fams = new Set<string>()
      // 表头契约的落点就是"某某 th {"这种选择器，直接扫 CSS
      for (const file of cssFilesIn(SRC)) {
        const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
        for (const m of text.matchAll(/^([^{}\n]*\bth\b[^{}]*)\{/gm)) {
          for (const part of m[1].split(',')) {
            const hit = /^(\.\S+)\s+th$/.exec(part.trim())
            if (hit) fams.add(hit[1])
          }
        }
      }
      // 自检：扫不到说明正则坏了
      expect(fams.size, '一个表格族都没扫到 —— 正则大概坏了').toBeGreaterThan(3)
      expect(
        [...fams].sort(),
        `表格样式族涨到 ${fams.size} 套（上限 ${MAX_FAMILIES}）：先复用已有的，别新起一套`,
      ).toHaveLength(fams.size)
      expect(fams.size).toBeLessThanOrEqual(MAX_FAMILIES)
    })
  })
})
