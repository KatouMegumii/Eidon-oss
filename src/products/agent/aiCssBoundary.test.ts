import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * AI CSS 的产品边界（2026-10-23 Release 1.2）。
 *
 * 背景：`ai-chat.css` 有 4053 行（其中 234 个 `.ai-*` 顶层选择器），原来由
 * `styles/index.css` **全站加载**，首屏背着一整页对话样式。它里面的 `.ai-*` 只被
 * `products/agent` 使用（画布的 `ai-change` 是画布自己的样式，不在这个文件里），
 * 所以改成**路由级加载**是安全的。
 *
 * 这条守卫钉三件事：
 * 1. 只有 `ConversationPage` 能 import `ai-chat.css`，`styles/index.css` 不许再引入；
 * 2. `AgentWindow` 根节点带 manifest 的 `data-product`（产品身份，不依赖类名）；
 * 3. AI CSS 不许再出现共享原语的**顶层**选择器（`.sel__*` / `.btn` / `.modal` …），
 *    否则它一旦在聊天页加载就会盖到别的页面。
 */

const ROOT = process.cwd()
const read = (file: string) => readFileSync(resolve(ROOT, file), 'utf8')

function walk(dir: string): string[] {
  return readdirSync(resolve(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = join(dir, entry.name)
    if (entry.isDirectory()) return walk(rel)
    return entry.isFile() ? [rel] : []
  })
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

describe('AI CSS · 只随对话路由加载', () => {
  it('不再全站加载；只由 ConversationPage 引入', () => {
    expect(read('src/styles/index.css')).not.toContain('ai-chat.css')

    const importers = walk('src')
      .filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes('.test.'))
      .filter((f) => stripComments(read(f)).includes("'./ai-chat.css'"))
    expect(importers.sort()).toEqual(['src/products/agent/ConversationPage.tsx'])
  })

  it('router 的 AgentEntry 走 entry 子路径，不静态拉 index', () => {
    const router = read('src/app/router.tsx')
    expect(router).toContain("from '../products/agent/entry'")
    expect(router).not.toContain("from '../products/agent/index'")
    // 页面本身仍然必须走 dynamic import
    expect(router).toContain("import('../products/agent/index')")
  })

  it('AgentWindow 根节点挂 manifest 的 data-product', () => {
    const text = read('src/products/agent/AgentWindow.tsx')
    const start = text.indexOf('<section')
    const root = text.slice(start, text.indexOf('>', start))
    expect(root).toContain('data-product={agentProduct.dataProduct}')
  })

  it('AI CSS 不含共享原语的顶层选择器（加载后不会盖到别的页面）', () => {
    const css = stripComments(read('src/products/agent/ai-chat.css'))
    expect(css).not.toMatch(/^\.(?:sel__|pop|btn|iconbtn|modal|field-row|switch|badge|splitbar)\b/m)
  })
})
