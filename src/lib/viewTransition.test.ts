import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  crossFadePage,
  isViewTransitionRunning,
  skipViewTransition,
  viewTransitionsSupported,
} from './viewTransition'
import { beginLayoutAnim, endLayoutAnim, resetLayoutAnim } from './layoutAnim'

function installStart(
  fn: (update: () => void) => { finished: Promise<void>; skipTransition?: () => void },
) {
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    writable: true,
    value: fn,
  })
}

beforeEach(() => resetLayoutAnim())

afterEach(() => {
  Reflect.deleteProperty(document, 'startViewTransition')
})

const layout = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')

/** 取一条规则的整块（只认行首选择器，注释去掉）。 */
function cssBlock(selector: string): string {
  const i = layout.indexOf(`\n${selector}`)
  expect(i, `找不到规则：${selector}`).toBeGreaterThan(-1)
  return layout.slice(i + 1, layout.indexOf('}', i) + 1).replace(/\/\*[\s\S]*?\*\//g, '')
}

describe('页面切换的交叉淡入（`lib/viewTransition`）', () => {
  it('不支持 View Transitions：直接更新，不当成"正在过渡"', () => {
    expect(viewTransitionsSupported()).toBe(false)
    const update = vi.fn()
    crossFadePage(update)
    expect(update).toHaveBeenCalledTimes(1)
    expect(isViewTransitionRunning()).toBe(false)
  })

  it('支持时：在 View Transition 里同步换 DOM，走完才放开"正在过渡"', async () => {
    expect(viewTransitionsSupported()).toBe(false)
    let finish!: () => void
    const finished = new Promise<void>((resolve) => (finish = resolve))
    const start = vi.fn((update: () => void) => {
      // 真浏览器是异步回调；这里同步调一下，断言 flushSync 里确实换了 DOM
      update()
      return { finished }
    })
    installStart(start)
    expect(viewTransitionsSupported()).toBe(true)

    const update = vi.fn()
    crossFadePage(update)

    expect(start).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledTimes(1)
    // 动画还没走完：舞台自己的淡入必须让位
    expect(isViewTransitionRunning()).toBe(true)

    finish()
    await finished
    await Promise.resolve()
    expect(isViewTransitionRunning()).toBe(false)
  })

  it('调用抛错也不能把更新吞掉', () => {
    installStart(() => {
      throw new Error('nope')
    })
    const update = vi.fn()
    crossFadePage(update)
    expect(update).toHaveBeenCalledTimes(1)
    expect(isViewTransitionRunning()).toBe(false)
  })

  /**
   * 用户 2026-11-16 实测："点页面展开 / 收起对话，展开到一半停住、再一下跳到位"。
   * 根因：换页的 View Transition 与外壳宽度动画同时起跑 —— 根快照是一张静态图，
   * 会把整屏冻在捕获那一帧，宽度动画在快照底下跑。宽度动画期间必须直接更新。
   */
  it('外壳宽度动画进行中：不启动 View Transition（否则整屏会冻在捕获那一帧）', () => {
    const start = vi.fn((update: () => void) => {
      update()
      return { finished: Promise.resolve() }
    })
    installStart(start)
    beginLayoutAnim()
    try {
      const update = vi.fn()
      crossFadePage(update)
      expect(start, '宽度动画这一程不许拍快照').not.toHaveBeenCalled()
      expect(update, '页面照常换，只是不过渡').toHaveBeenCalledTimes(1)
    } finally {
      endLayoutAnim()
    }
  })

  it('已在跑的那一趟可以中途撤掉（宽度动画要开始时）', async () => {
    let finish!: () => void
    const finished = new Promise<void>((resolve) => (finish = resolve))
    const skip = vi.fn(() => finish())
    installStart((update) => {
      update()
      return { finished, skipTransition: skip }
    })

    crossFadePage(() => {})
    expect(isViewTransitionRunning()).toBe(true)
    skipViewTransition()
    expect(skip).toHaveBeenCalledTimes(1)
    await finished
    await Promise.resolve()
    expect(isViewTransitionRunning()).toBe(false)
  })
})

/* 用户 2026-11-16："切换的时候，为什么画布以外的地方变白啊？画布反而不变白" ——
   根快照被 `display:none` 藏掉了。View Transition 进行中浏览器只画那套伪元素树
   （活动的 DOM 那一趟不画），藏掉根快照 = 画布以外整片空白，而画布自己有
   `canvas-stage` 那一组快照，所以它反而还在。根快照必须画。 */
describe('View Transition 的快照规则（`styles/layout.css`）', () => {
  it('根快照照画、但不做动画（旧帧立刻换新帧，外壳不重播淡入）', () => {
    const oldRoot = cssBlock('::view-transition-old(root) {')
    const newRoot = cssBlock('::view-transition-new(root) {')
    expect(oldRoot).not.toContain('display: none')
    expect(newRoot).not.toContain('display: none')
    expect(oldRoot).toContain('animation: none')
    expect(oldRoot).toContain('opacity: 0')
    expect(newRoot).toContain('animation: none')
    expect(newRoot).toContain('opacity: 1')
  })

  it('只有画布舞台那一组交叉淡入（160ms，与全仓同一条缓动）', () => {
    const stage = cssBlock('::view-transition-old(canvas-stage),')
    expect(stage).toContain('::view-transition-new(canvas-stage)')
    expect(stage).toContain('animation-duration: var(--dur-160)')
    expect(stage).toContain('cubic-bezier(0.25, 0.1, 0.25, 1)')
  })
})
