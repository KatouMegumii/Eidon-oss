import { describe, it, expect, beforeEach } from 'vitest'
import { attachDragGhost } from './dragGhost'

/**
 * 拖动虚影（唯一一份，2026-11-06 收编）。
 *
 * 钉两件事：① 克隆体挂在 body 下的 `.drag-ghost__layer` 里，指针一动就跟着走；
 * ② `scopeClass` 给的**作用域壳在外面** —— 画布的样式整份限定在 `.dash` 之下、连 token 都在
 * `.dash` 上，虚影挂 body 之后不带这一层就落在作用域外（图标回默认尺寸、行也不是 flex，
 * 用户 2026-11-09 的"残影糊成一团"就是这个）。
 */

const ghostLayer = () => document.querySelector('[data-drag-ghost-layer]')

function row(): HTMLElement {
  const el = document.createElement('div')
  el.className = 'layer-row'
  el.textContent = '文本4'
  document.body.appendChild(el)
  return el
}

beforeEach(() => {
  document.body.innerHTML = ''
})

describe('lib/dragGhost', () => {
  it('克隆体跟着指针走；松手就收掉（层留着，下次复用）', () => {
    const source = row()
    const ghost = attachDragGhost(source, 10, 20)
    const clone = document.body.querySelector<HTMLElement>('.drag-ghost')!

    expect(clone).not.toBeNull()
    expect(clone.textContent).toBe('文本4')
    expect(clone.style.left).toBe('10px')
    expect(clone.style.top).toBe('20px')

    ghost.move(40, 50)
    expect(clone.style.left).toBe('40px')
    expect(clone.style.top).toBe('50px')

    ghost.remove()
    expect(document.body.querySelector('.drag-ghost')).toBeNull()
    // 层本身复用（不反复挂节点）
    expect(ghostLayer()).not.toBeNull()
  })

  it('scope：一层一个类名，从外到内套在克隆体**外面**（选择器要的是祖先）', () => {
    const source = row()
    const ghost = attachDragGhost(source, 0, 0, { scope: 'dash left--pane' })
    const clone = document.body.querySelector<HTMLElement>('.drag-ghost')!

    // 克隆体自己不带作用域类（带了也不算祖先，等于没带）
    expect(clone.classList.contains('dash')).toBe(false)
    expect(clone.parentElement?.className).toBe('left--pane')
    expect(clone.parentElement?.parentElement?.className).toBe('dash')
    expect(ghostLayer()?.contains(clone.parentElement?.parentElement ?? null)).toBe(true)

    ghost.remove()
    // 最外层一起收（别在 body 上留空壳，那会让别处的作用域判定出岔子）
    expect(document.body.querySelector('.drag-ghost__layer > .dash')).toBeNull()
    expect(document.body.querySelector('.drag-ghost')).toBeNull()
  })

  it('不给 scope：与原来一模一样（侧栏 / 数据集那两处）', () => {
    const ghost = attachDragGhost(row(), 0, 0)
    const clone = document.body.querySelector<HTMLElement>('.drag-ghost')!
    expect(clone.parentElement?.getAttribute('data-drag-ghost-layer')).toBe('')
    ghost.remove()
  })
})
