import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 会话统计条（照 DSH，用户 2026-10-20）的形态不变量。
 *
 * 这里钉的是"改一行就静默跑偏"的几件事：
 *   · 它是输入卡下面的一条小字行（12px，不是正文 14px）；
 *   · 三枚读数各是一枚按钮，hover / 展开只垫浅底；
 *   · **圆环已用部分是蓝色** —— 用户点名改的那一处（DSH 是深灰）；
 *   · 卡片是 Level-2 浮层（有阴影），上下文卡片窄一档。
 */
const css = readFileSync(resolve(process.cwd(), 'src/products/agent/ai-chat.css'), 'utf8')

function block(selector: string): string {
  const i = css.indexOf(`\n${selector}`)
  expect(i, `找不到规则：${selector}`).toBeGreaterThan(-1)
  return css.slice(i + 1, css.indexOf('}', i) + 1)
}

describe('会话统计条（照 DSH）', () => {
  it('贴在输入卡下面：整行小字、最大宽度跟正文一致', () => {
    const bar = block('.ai-stats {')
    expect(bar).toContain('display: flex')
    expect(bar).toContain('gap: 12px')
    expect(bar).toContain('max-width: var(--agent-content-width)')
    expect(bar).toContain('font-size: var(--text-callout)')
    // 三枚读数整体居中（照 DSH；用户 2026-10-20 指出之前环是靠右的）
    expect(bar).toContain('justify-content: center')
    expect(block('.ai-stats__context {')).not.toContain('margin-left: auto')
  })

  it('读数之间的分隔点只留 flex gap（两侧各 6px），不叠额外 margin', () => {
    expect(block('.ai-stats__sep {')).toContain('margin: 0')
    expect(block('.ai-stats__trigger {')).toContain('gap: 6px')
  })

  it('读数按钮：1px 8px 内边距 / 6px 间距 / 6px 圆角，hover 只垫浅底', () => {
    const trigger = block('.ai-stats__trigger {')
    expect(trigger).toContain('padding: 1px 8px')
    expect(trigger).toContain('gap: 6px')
    expect(trigger).toContain('border-radius: var(--r-md)')
    expect(trigger).toContain('color: var(--text-tertiary)')
    // 它有展开态（=`[aria-expanded]`）→ hover 灰底，蓝字留给展开
    expect(block('.ai-stats__trigger:hover {')).toContain('background: var(--bg-neutral-fill)')
  })

  // 悬浮说明朝上长：2026-11-04 起不再是 `::after` 的 CSS，改由 `data-tooltip-side="top"` 交给共享说明层，
  // 见 `SessionStatsBar.test.tsx`「悬浮说明朝上长」

  it('圆环已用部分是**蓝色**（用户点名改的那一处）', () => {
    const fill = block('.ai-stats__ring-fill {')
    expect(fill).toContain('stroke: var(--accent-primary)')
    expect(fill).not.toContain('--text-tertiary')
    expect(block('.ai-stats__ring-track {')).toContain('stroke: var(--separator-default)')
  })

  it('小卡片是 Level-2 浮层：阴影 + 8px 圆角 + 最大 440px；上下文卡片 264px', () => {
    const panel = block('.ai-stats__panel {')
    expect(panel).toContain('box-shadow: var(--shadow-md)')
    expect(panel).toContain('border-radius: var(--r-lg)')
    expect(panel).toContain('min-width: min(300px, calc(100vw - 24px))')
    expect(panel).toContain('max-width: min(440px, calc(100vw - 24px))')
    // 定位与层级归原语（`Popover`）：面板自己不定位，层落在 `--z-float`
    // （高于对话正文、低于菜单 / 模态；用户 2026-11-06）。
    expect(panel).not.toContain('position: absolute')
    expect(block('.ai-stats__panel-layer {')).toContain('z-index: var(--z-float)')
    const context = block('.ai-stats__panel--context {')
    expect(context).toContain('width: min(264px, calc(100vw - 24px))')
    expect(context).toContain('padding: 12px')
    // 明细两列：标签 76px 起、数值右对齐
    expect(block('.ai-stats__details {')).toContain(
      'grid-template-columns: minmax(76px, auto) minmax(0, 1fr)',
    )
    expect(block('.ai-stats__details dd {')).toContain('text-align: right')
  })

  it('占用条 4px 高；没有分项时是一整条中性色', () => {
    expect(block('.ai-stats__ctx-bar {')).toContain('height: 4px')
    expect(block('.ai-stats__ctx-segment {')).toContain('background: var(--text-tertiary)')
  })

  it('有分项时是三色段 + 8px 色块图例（系统中性 / 工具紫 / 对话蓝）', () => {
    expect(block('.ai-stats__ctx-segment--system {')).toContain('background: var(--text-tertiary)')
    expect(block('.ai-stats__ctx-segment--tools {')).toContain('background: var(--status-purple)')
    expect(block('.ai-stats__ctx-segment--messages {')).toContain(
      'background: var(--accent-primary)',
    )
    expect(block('.ai-stats__swatch {')).toContain('width: 8px')
    expect(block('.ai-stats__ctx-row {')).toContain('justify-content: space-between')
  })

  it('reduced-motion 下不播入场动画', () => {
    const reduced = css.split('prefers-reduced-motion').slice(1).join('\n')
    expect(reduced).toContain('.ai-stats__panel')
    expect(reduced).toContain('animation: none')
  })
})
