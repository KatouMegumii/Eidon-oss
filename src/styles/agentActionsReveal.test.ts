import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 收尾动作行的显隐（用户 2026-11-06，这一排改了四轮）。
 *
 * 历史消息的动作行（轮末那排 / 用户消息的时间那排）只在**指针停在这一条上**时画出来，
 * 最新一条常驻。这条守卫钉的是**别再回去用 CSS 藏** —— 前四轮全栽在那个方向：
 *
 * ① 显形不许押在伪类 / media feature 上：`@media (hover: …)` 在应用内 WebView 里不成立
 *    （套在里面的"常态隐藏"整条失效）；`:hover` / `:focus-within` 会被"鼠标点过按钮"留下的
 *    焦点钉住，历史轮显形之后再也不收。
 * ② 藏起来也不许靠 `opacity` / `visibility`：这两档只是"让这一层不绘制"，而 WebView 对这次
 *    绘制失效的记账不可靠 —— 屏幕上留下的是**旧栅格**（用户原话："跟缓存留在画面上了一样"，
 *    再压到某枚按钮上，只有那一小块被重绘才"消失"）。
 *
 * 现在的口径：**不显示 = 不渲染**（`MessageRow` 的 `useRowReveal`），外框只留一只定高的空
 * 盒子；所以样式表里不该再出现这两个 `data-*`，也不该再出现这两排的 `opacity: 0` /
 * `visibility: hidden`。DOM 那一半在 `src/products/agent/AgentWindow.transcript.test.tsx`
 * （"不显示时一枚按钮都不进 DOM"），jsdom 不加载样式表、也造不出重绘。
 */
const css = readFileSync(resolve(process.cwd(), 'src/products/agent/ai-chat.css'), 'utf8')

/** 去掉注释（注释里会引用这两个 `data-*`，不该算进断言）。 */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''))
}

/** 取一条规则块（从 prelude 起到第一个 `}`）。 */
function block(src: string, prelude: string): string {
  const at = src.indexOf(prelude)
  expect(at, `找不到规则：${prelude}`).toBeGreaterThan(-1)
  return src.slice(at, src.indexOf('}', at) + 1)
}

describe('收尾动作行的显隐（用户 2026-11-06）', () => {
  const src = stripComments(css)

  it('样式表不再参与显隐：没有 data-actions-reveal / data-meta-shown 的规则，也没有 hover 媒体查询', () => {
    expect(src).not.toContain('data-actions-reveal')
    expect(src).not.toContain('data-meta-shown')
    expect(src).not.toMatch(/@media\s*\(\s*hover\s*:/)
  })

  it('这两排里不许再出现"只让它不绘制"的藏法（opacity / visibility 都踩过）', () => {
    for (const prelude of ['.ai-msg__actions {', '.ai-msg__meta {']) {
      const rules = block(src, prelude)
      expect(rules, prelude).not.toContain('opacity: 0')
      expect(rules, prelude).not.toContain('visibility: hidden')
    }
  })

  it('空盒子把高度留住：动作行 28px / 用户消息那排 24px —— 显形 / 收起都不跳', () => {
    expect(block(src, '.ai-msg__actions {')).toContain('height: var(--control-h-md)')
    expect(block(src, '.ai-msg__meta {')).toContain('min-height: var(--control-h-sm)')
  })
})
