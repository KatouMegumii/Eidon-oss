import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 拖动虚影**只有一份**（2026-11-06 收编）。
 *
 * 收编前仓里有三套：数据集详情 `.dw-drag-ghost`（自己克隆 + 自己挂一层 portal）、
 * 画布左栏 `.layer-ghost`（React 画的假行）、侧栏（干脆没有虚影，只有半透明 + 插入线）。
 * 现在统一走 `lib/dragGhost.ts`（克隆被拖元素 → 挂进 `.drag-ghost__layer`），
 * 视觉只有 `.drag-ghost` 这一份。
 */
const CONTROLS = resolve(process.cwd(), 'src/styles/controls.css')
const controls = readFileSync(CONTROLS, 'utf8')

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return cssFiles(full)
    return entry.name.endsWith('.css') ? [full] : []
  })
}

function block(css: string, selector: string): string {
  const i = css.indexOf(`\n${selector}`)
  expect(i, `找不到规则：${selector}`).toBeGreaterThan(-1)
  return css.slice(i + 1, css.indexOf('}', i) + 1)
}

describe('拖动虚影（唯一一份）', () => {
  it('虚影层与虚影本身的样式都在共享样式表里', () => {
    const layer = block(controls, '.drag-ghost__layer {')
    expect(layer).toContain('position: fixed')
    expect(layer).toContain('pointer-events: none')
    expect(layer).toContain('z-index: var(--z-menu)')

    const ghost = block(controls, '.drag-ghost {')
    expect(ghost).toContain('position: fixed')
    expect(ghost).toContain('pointer-events: none')
    expect(ghost).toContain('opacity: 0.92')
    expect(ghost).toContain('box-shadow: var(--shadow-pop-lg)')
    // 6px 偏移：不挡住指针本身，才看得见落点
    expect(ghost).toContain('transform: translate(6px, 6px)')
  })

  it('旧的第二份 / 第三份已经删干净（画布 .layer-ghost、数据集 .dw-drag-ghost）', () => {
    const offenders: string[] = []
    for (const file of [
      ...cssFiles(resolve(process.cwd(), 'src/products')),
      ...cssFiles(resolve(process.cwd(), 'src/features')),
      CONTROLS,
    ]) {
      const css = readFileSync(file, 'utf8')
      if (/\.(layer-ghost|dw-drag-ghost)\b/.test(css)) {
        offenders.push(relative(process.cwd(), file).split('\\').join('/'))
      }
    }
    expect(offenders).toEqual([])
  })
})
