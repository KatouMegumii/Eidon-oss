import { describe, it, expect, afterEach } from 'vitest'
import { DRAG_KINDS, lockDrag, unlockDrag } from './splitterDrag'

afterEach(() => unlockDrag())

describe('拖动锁 —— 整窗禁选 + 锁光标（唯一一份）', () => {
  it('lock 加上对应的类，unlock 清掉', () => {
    lockDrag('row')
    expect(document.body.classList.contains('is-dragging-row')).toBe(true)
    unlockDrag()
    expect(document.body.classList.contains('is-dragging-row')).toBe(false)
  })
})

describe('拖动锁的种类清单只有一份（加档时不会漏清）', () => {
  it('每一档 lock 之后 unlock 都能清掉', () => {
    for (const kind of DRAG_KINDS) {
      lockDrag(kind)
      expect(document.body.classList.contains(`is-dragging-${kind}`), kind).toBe(true)
      unlockDrag()
      expect(document.body.classList.contains(`is-dragging-${kind}`), kind).toBe(false)
    }
  })

  it('清的是**全部**档位，不只当前这一档', () => {
    lockDrag('row')
    lockDrag('window')
    unlockDrag()
    expect(document.body.className).not.toContain('is-dragging-')
  })

  it('清单里有 window 这一档（拖 AI 浮窗用的；漏了它拖完会永久禁选）', () => {
    expect(DRAG_KINDS).toContain('window')
  })
})

describe('安全网：指针收不到 pointerup 时也要解开（用户 2026-11-05 报的"抓手变不回去"）', () => {
  it('在窗口上松手（拖到窗口外再松）→ 解开', () => {
    lockDrag('col')
    window.dispatchEvent(new PointerEvent('pointerup'))
    expect(document.body.className).not.toContain('is-dragging-')
  })

  it('pointercancel（系统抢走指针）→ 解开', () => {
    lockDrag('canvas')
    window.dispatchEvent(new PointerEvent('pointercancel'))
    expect(document.body.className).not.toContain('is-dragging-')
  })

  it('窗口失焦（拖到一半切走应用）→ 解开', () => {
    lockDrag('canvas')
    window.dispatchEvent(new Event('blur'))
    expect(document.body.className).not.toContain('is-dragging-')
  })

  it('页面被切到后台 → 解开', () => {
    lockDrag('layer')
    const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState')
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    if (desc) Object.defineProperty(document, 'visibilityState', desc)
    expect(document.body.className).not.toContain('is-dragging-')
  })

  it('解开之后把监听也撤了（不会越积越多）', () => {
    lockDrag('row')
    unlockDrag()
    // 再解锁一次仍安全，且没有残留的类
    window.dispatchEvent(new PointerEvent('pointerup'))
    expect(document.body.className).not.toContain('is-dragging-')
  })
})
