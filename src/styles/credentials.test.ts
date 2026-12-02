import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 凭据管理 ·「资源概览」卡片的比例条。
 *
 * 用户来回试过三版：细条 + 数量在标题行右侧（第一版，最后定为这版）、粗条 + 颜色淡一档、
 * 数量压在条上并与标题同一行。现在锁住的就是**留下那一版**的形状；jsdom 不加载样式表，
 * 这些量只能这么钉。
 */
const css = readFileSync(resolve(process.cwd(), 'src/features/settings/settings.css'), 'utf8')

function block(selector: string): string {
  const i = css.indexOf(`\n${selector}`)
  expect(i, `找不到规则：${selector}`).toBeGreaterThan(-1)
  return css.slice(i + 1, css.indexOf('}', i) + 1)
}

describe('资源概览 · 比例条（第一版的排法）', () => {
  it('条是细的那一档（6px，与「套餐与用量」那条一致）', () => {
    expect(block('.cred-res__bar {')).toContain('height: 6px')
  })

  it('一行两件东西：上面"标题 ... 数量"，下面一条条', () => {
    expect(block('.cred-res__row {')).toContain('flex-direction: column')
    expect(block('.cred-res__head {')).toContain('justify-content: space-between')
    // 数量是普通流里的文字（不是绝对定位压在条上）
    expect(block('.cred-res__counts {')).not.toContain('position: absolute')
  })

  it('报表蓝、看板浅蓝（chart-1 / chart-2）', () => {
    expect(block('.cred-res__dot--reports,\n.cred-res__seg--reports {')).toContain(
      'background: var(--chart-1)',
    )
    expect(block('.cred-res__dot--dashboards,\n.cred-res__seg--dashboards {')).toContain(
      'background: var(--chart-2)',
    )
  })
})
