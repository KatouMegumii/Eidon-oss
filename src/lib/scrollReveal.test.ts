import { describe, expect, it, vi, afterEach } from 'vitest'
import { installScrollReveal } from './scrollReveal'

/**
 * 「滚轮一滚，滚动条就显出来」（用户："最后我要实现的目标是我滚轮一滚，就会出现滚动条，
 * 不需要单独选中"）。
 *
 * 这里测的是**行为**那一半：滚了就给那个元素挂 `is-scrolling`（CSS 只管把拇指显出来，
 * 见 `tokens.css`），停一会儿自己摘掉。真实浏览器里"拇指真的变色"由渲染探针量
 * （`scrollReveal` 那一段读的是浏览器算出来的颜色）。
 */
describe('滚动即显滚动条', () => {
  afterEach(() => vi.useRealTimers())

  it('滚谁给谁挂 is-scrolling，停下来之后自己摘掉', () => {
    vi.useFakeTimers()
    const stop = installScrollReveal()
    const box = document.createElement('div')
    document.body.appendChild(box)

    box.dispatchEvent(new Event('scroll'))
    expect(box.classList.contains('is-scrolling')).toBe(true)

    // 还在滚：计时重新开始（连滚不该在中间闪一下）
    vi.advanceTimersByTime(800)
    box.dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(800)
    expect(box.classList.contains('is-scrolling')).toBe(true)

    vi.advanceTimersByTime(1200)
    expect(box.classList.contains('is-scrolling')).toBe(false)

    box.remove()
    stop()
  })

  it('各滚各的：只影响正在滚的那个容器（卡片里的字段列表不会把别的也点亮）', () => {
    vi.useFakeTimers()
    const stop = installScrollReveal()
    const a = document.createElement('div')
    const b = document.createElement('div')
    document.body.append(a, b)

    a.dispatchEvent(new Event('scroll'))
    expect(a.classList.contains('is-scrolling')).toBe(true)
    expect(b.classList.contains('is-scrolling')).toBe(false)

    vi.advanceTimersByTime(1200)
    a.remove()
    b.remove()
    stop()
  })

  it('document 自己滚（整页）：落到 documentElement 上', () => {
    vi.useFakeTimers()
    const stop = installScrollReveal()
    document.dispatchEvent(new Event('scroll'))
    expect(document.documentElement.classList.contains('is-scrolling')).toBe(true)
    vi.advanceTimersByTime(1200)
    expect(document.documentElement.classList.contains('is-scrolling')).toBe(false)
    stop()
  })

  it('摘掉监听之后不再挂类（卸载干净）', () => {
    vi.useFakeTimers()
    const stop = installScrollReveal()
    stop()
    const box = document.createElement('div')
    document.body.appendChild(box)
    box.dispatchEvent(new Event('scroll'))
    expect(box.classList.contains('is-scrolling')).toBe(false)
    box.remove()
  })
})

describe('滚轮直接点亮光标底下那个可滚容器', () => {
  afterEach(() => vi.useRealTimers())

  it('wheel 落在可滚容器里 → 它（而不是别的）被点亮；滚不动的祖先不管', () => {
    vi.useFakeTimers()
    const stop = installScrollReveal()
    const outer = document.createElement('div')
    const inner = document.createElement('div')
    // jsdom 不排版：手动把"可滚"这件事伪出来（`scrollHeight/clientHeight` 是只读的）
    Object.defineProperty(inner, 'scrollHeight', { value: 400, configurable: true })
    Object.defineProperty(inner, 'clientHeight', { value: 100, configurable: true })
    inner.style.overflowY = 'auto'
    outer.appendChild(inner)
    document.body.appendChild(outer)

    inner.dispatchEvent(new Event('wheel', { bubbles: true }))
    expect(inner.classList.contains('is-scrolling')).toBe(true)
    expect(outer.classList.contains('is-scrolling')).toBe(false)

    vi.advanceTimersByTime(1200)
    expect(inner.classList.contains('is-scrolling')).toBe(false)
    outer.remove()
    stop()
  })
})
