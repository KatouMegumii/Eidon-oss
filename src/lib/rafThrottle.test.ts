import { describe, it, expect, vi } from 'vitest'
import { rafThrottle } from './rafThrottle'

/** 等一帧（jsdom 的 rAF 就是一个约 16ms 的定时器）。 */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()))
}

describe('rafThrottle', () => {
  it('同一帧里调多次只执行一次，且用的是最后一次的参数', async () => {
    const fn = vi.fn()
    const throttled = rafThrottle(fn)

    throttled(100)
    throttled(200)
    throttled(300)
    expect(fn).not.toHaveBeenCalled() // 还没到下一帧

    await nextFrame()
    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledWith(300)
  })

  it('跨帧各执行一次，不会漏掉后面的调用', async () => {
    const fn = vi.fn()
    const throttled = rafThrottle(fn)

    throttled(1)
    await nextFrame()
    throttled(2)
    await nextFrame()
    expect(fn.mock.calls).toEqual([[1], [2]])
  })

  it('cancel 之后不再执行（卸载后不该再动 DOM）', async () => {
    const fn = vi.fn()
    const throttled = rafThrottle(fn)

    throttled()
    throttled.cancel()
    await nextFrame()
    expect(fn).not.toHaveBeenCalled()
  })
})
