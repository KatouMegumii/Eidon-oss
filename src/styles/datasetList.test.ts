import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 数据集列表页：列表**不套卡片**（用户："把里面嵌套的圆角矩形去掉吧，就跟之前去掉
 * 导入页面的一样"）。
 *
 * 为什么用 CSS 断言：jsdom 不加载样式表，"外面有没有那一圈描边＋圆角"在组件测试里看不见。
 * 同时锁住"去掉的只是外框，不是内容的内边距"——行/表头的内边距与分隔线必须还在。
 */
const css = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')

/** 取一条规则的整块；只认**行首**的选择器（否则 `.dataset-table__row {` 会命中带前缀的那条分组规则）。 */
function block(selector: string): string {
  const i = css.indexOf(`\n${selector}`)
  expect(i, `找不到规则：${selector}`).toBeGreaterThan(-1)
  const rule = css.slice(i + 1, css.indexOf('}', i) + 1)
  return rule
}

describe('数据集列表页 · 不套卡片', () => {
  it('列表容器没有描边、没有圆角', () => {
    const rule = block('.dataset-table {')
    expect(rule).not.toContain('border:')
    expect(rule).not.toContain('border-radius')
  })

  it('去掉的只是外框：行与表头的内边距、表头的下边线都还在', () => {
    expect(block('.dataset-table__header,\n.dataset-table__row {')).toContain(
      'padding: var(--sp-2) var(--sp-4)',
    )
    expect(block('.dataset-table__header {')).toContain(
      'border-bottom: 1px solid var(--separator-default)',
    )
    // 行那条规则：底色 + 一条发丝线（去掉外框之后靠它分隔）
    expect(css).toContain(
      '.dataset-table__row {\n  background: var(--bg-surface);\n  border-bottom: 1px solid var(--separator-subtle);',
    )
  })
})
