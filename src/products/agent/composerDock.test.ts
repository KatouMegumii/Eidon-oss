import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * 输入卡上方那张浮窗与输入卡**同宽**（2026-11-12）。
 *
 * 来由：第一版照队列条写了 `width: calc(100% - 32px)` —— 那是"塞在卡片下面"的
 * 形制（两边各让 16，好让下沿被卡片盖住）。可任务卡不是塞进去的，它是同一列上的
 * 兄弟，于是两侧各露一道 16px 的缝（用户 2026-11-12 圈图："这宽度是不是该对齐的啊"）。
 *
 * 这条守卫按 CSS 文本比两个盒子的 `width` / `max-width`：**逐字相同**才算对齐。
 * 谁再给浮窗单独加一圈内缩，这里就红。
 */
const CSS = readFileSync(resolve(process.cwd(), 'src/products/agent/ai-chat.css'), 'utf8')

/** 取一个顶层选择器的声明块（够用即可：这两个类都不嵌套）。 */
function block(selector: string): string {
  const start = CSS.indexOf(`\n${selector} {`)
  expect(start, `${selector} 不存在`).toBeGreaterThan(-1)
  const open = CSS.indexOf('{', start)
  const close = CSS.indexOf('\n}', open)
  return CSS.slice(open + 1, close)
}

/** 声明块里某个属性的值（去注释、去首尾空白）。 */
function value(declarations: string, property: string): string {
  const clean = declarations.replace(/\/\*[\s\S]*?\*\//g, '')
  const match = clean.match(new RegExp(`(?:^|[\\s;])${property}\\s*:\\s*([^;]+);`))
  expect(match, `缺少 ${property}`).not.toBeNull()
  return (match as RegExpMatchArray)[1].trim()
}

describe('浮窗盒子 · 与输入卡对齐', () => {
  it('宽度与最大宽度逐字相同（同一列的两个兄弟）', () => {
    const dock = block('.agent-dock')
    const composer = block('.agent__composer')

    for (const property of ['width', 'max-width']) {
      expect(value(dock, property), `浮窗的 ${property}`).toBe(value(composer, property))
    }
  })

  it('横向仍居中：左右都是 auto（不靠外边距凑位置）', () => {
    expect(value(block('.agent-dock'), 'margin')).toMatch(/^(0 )?auto\b/)
  })
})

describe('提问卡的选项 · 一个框 + 打勾 + 字变蓝（不铺底纹）', () => {
  const selected = ".agent-ask__option[aria-pressed='true']"

  it('行首那只框画的是边框，不是一块底（单选 / 多选同一只）', () => {
    const marker = block('.agent-ask__marker')
    expect(marker).toContain('border: 1px solid')
    expect(value(marker, 'background')).toBe('transparent')
  })

  it('选中不铺底纹：状态只由勾与字色说清', () => {
    expect(value(block(selected), 'background')).toBe('transparent')
  })

  it('选中的字是强调色', () => {
    const label = block(`${selected} .agent-ask__option-label`)
    expect(value(label, 'color')).toBe('var(--accent-primary)')
  })
})

describe('提问卡的选项 · 框与文字同一条基线', () => {
  it('上下内边距 + 行高 = 40（单行时框正好落在行中线上）', () => {
    const option = block('.agent-ask__option')
    expect(value(option, 'padding')).toBe('10px 8px 10px 4px')
    expect(value(block('.agent-ask__option-label'), 'line-height')).toBe('20px')
  })

  it('框自己不再下移（它和首行行框一样高，都是 20）', () => {
    const marker = block('.agent-ask__marker')
    expect(value(marker, 'height')).toBe('20px')
    expect(marker).not.toContain('margin-top')
  })
})

/**
 * 修饰类必须写在基类**之后**（2026-11-16）。
 *
 * 来由：确认卡第一版把 `.agent-dock--approve` 写在了 `.agent-dock` **前面** ——
 * 两个选择器权重一样（各一个类），源序在后的 `.agent-dock` 赢，于是实心面 / 警告描边 /
 * 圆角全被菜单材质盖掉，卡片看起来还是一条"灰边白条"（用户："这个还是好丑"）。
 * 这里按文本顺序钉住：同族修饰类一律在基类之后，谁挪上去谁红。
 */
describe('浮窗材质 · 修饰类写在基类之后（同权重靠源序）', () => {
  const indexOf = (selector: string) => CSS.indexOf(`\n${selector} {`)

  it('ask / approve 都在 .agent-dock 之后', () => {
    const base = indexOf('.agent-dock')
    expect(base, '.agent-dock 不存在').toBeGreaterThan(-1)
    for (const selector of ['.agent-dock--ask', '.agent-dock--approve']) {
      expect(indexOf(selector), `${selector} 必须排在 .agent-dock 之后`).toBeGreaterThan(base)
    }
  })

  it('确认卡是三段式：警告条 / 正文 / 动作行，材质不是菜单那套', () => {
    const card = block('.agent-dock--approve')
    expect(card).toContain('box-shadow: var(--shadow-md)')
    expect(value(card, 'background')).toBe('var(--bg-surface)')
    expect(value(card, 'backdrop-filter')).toBe('none')
    expect(value(card, 'border-radius')).toBe('var(--r-xl)')
    // 三段各自的内边距都在（条的 10/16、正文 12/16、动作行 12/16 14）
    expect(value(block('.agent-approve__strip'), 'padding')).toBe('10px var(--sp-4)')
    expect(value(block('.agent-approve__body'), 'padding')).toBe('var(--sp-3) var(--sp-4) 0')
    expect(value(block('.agent-approve__actions'), 'justify-content')).toBe('flex-end')
  })
})
