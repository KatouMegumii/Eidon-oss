import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 右侧轮次轨道（照 DSH，用户 2026-10-20）的**形态不变量**。
 *
 * jsdom 不加载样式表，组件测试看不见几何，所以这里直接读 CSS 钉住几件事：
 *   · 轨道挂在正文右侧、竖直带按**输入卡高度**算（不是写死一半）；
 *   · 当前刻度是**蓝色长条** —— 用户点名改的唯一一处，别改回 DSH 的黑色；
 *   · 横条 20×2、靠 scaleX 变长短（矢量，不抖布局）；
 *   · 预览卡贴在轨道左侧 10px，并给足三行；
 *   · reduced-motion 下呼吸与入场都停。
 */
const css = readFileSync(resolve(process.cwd(), 'src/products/agent/ai-chat.css'), 'utf8')

function block(selector: string): string {
  const i = css.indexOf(`\n${selector}`)
  expect(i, `找不到规则：${selector}`).toBeGreaterThan(-1)
  return css.slice(i + 1, css.indexOf('}', i) + 1)
}

describe('轮次轨道（照 DSH）', () => {
  it('挂在正文右侧；竖直带按输入卡高度居中，且框高有上限', () => {
    const rail = block('.ai-turn-rail {')
    expect(rail).toContain('position: absolute')
    expect(rail).toContain('right: 12px')
    // DSH：band = 视口 - 输入卡；这里由 React 量的 --agent-composer-height 给
    expect(rail).toContain('top: calc((100% - var(--agent-composer-height, 180px)) / 2)')
    expect(rail).toContain(
      'max-height: min(max(0px, calc(100% - var(--agent-composer-height, 180px) - 64px)), 420px)',
    )
    // DSH 的 frame 也有 contain: layout；预览的 100% 以它为包含块。
    expect(rail).toContain('contain: layout')
    expect(rail).toContain('--turn-preview-height: 100px')
  })

  it('刻度横条 20×2，长短靠 scaleX（.6 / .9 / 1），不改宽度', () => {
    const mark = block('.ai-turn-rail__mark::before {')
    expect(mark).toContain('width: 20px')
    expect(mark).toContain('height: 2px')
    expect(mark).toContain('transform-origin: 100%')
    expect(mark).toContain('scaleX(0.6)')

    expect(block('.ai-turn-rail__mark--preview::before {')).toContain('scaleX(0.9)')
    const active = block('.ai-turn-rail__mark--active::before {')
    expect(active).toContain('scaleX(1)')
    // 用户 2026-10-20：DSH 选中是黑色长条，Eidon 要**蓝色**
    expect(active).toContain('background: var(--accent-primary)')
    expect(active).not.toContain('--text-primary')
  })

  it('预览卡贴在轨道左侧 10px：提示词一行、回复三行', () => {
    const preview = block('.ai-turn-rail__preview {')
    expect(preview).toContain('right: calc(100% + 10px)')
    expect(preview).toContain('max-height: var(--turn-preview-height)')
    // 照 DSH 的 elevation-panel：0.5px 描边 + 两层极浅影（不是 --shadow-md 那种浮起来的）
    expect(preview).toContain('box-shadow:')
    expect(preview).toContain('0 0 0 0.5px var(--separator-subtle)')
    expect(preview).toContain('border-radius: var(--r-lg)')
    expect(preview).toContain('pointer-events: none')
    expect(block('.ai-turn-rail__prompt {')).toContain('-webkit-line-clamp: 1')
    expect(block('.ai-turn-rail__response {')).toContain('-webkit-line-clamp: 3')
    expect(block('.ai-turn-rail__response {')).toContain('color: var(--turn-mark-hover)')
  })

  it('预览卡的 top 由 React 算好内联给（夹在轨道框里，DSH 同口径）', () => {
    // 用户 2026-10-21："图 1 是 dsh，就到最低那根条子；eidon 直接超过这个了"。
    // DSH 的卡片是 `clamp(0, center − h/2, 100% − h)`，`100%` = 轨道框高 ——
    // 所以卡片下沿停在框底（≈ 最后一根刻度再往下 6px），不会越过整条梯子。
    // 这里只钉"CSS 里不写 clamp"：夹取在组件里按框高算（lib 的 previewTopFor 有单测）。
    const preview = block('.ai-turn-rail__preview {')
    expect(preview).not.toContain('clamp(')
    expect(preview).not.toContain('var(--turn-preview-center')
    expect(preview).toContain('top: 0')
  })

  it('两端渐隐 24px；轨道自己要能滚且不露滚动条', () => {
    const scroller = block('.ai-turn-rail__scroller {')
    expect(scroller).toContain('overflow-y: auto')
    expect(scroller).toContain('scrollbar-width: none')
    expect(block('.ai-turn-rail__scroller--fade-top {')).toContain('24px')
    expect(block('.ai-turn-rail__scroller--fade-bottom {')).toContain('24px')
  })

  it('reduced-motion 下呼吸与预览入场都停', () => {
    const reduced = css.split('prefers-reduced-motion').slice(1).join('\n')
    expect(reduced).toContain('.ai-turn-rail__mark--busy::before')
    expect(reduced).toContain('.ai-turn-rail__preview')
    expect(reduced).toContain('animation: none')
    expect(reduced).toContain('transition: none')
  })
})
